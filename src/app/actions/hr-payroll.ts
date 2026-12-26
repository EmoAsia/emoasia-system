"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn, voidTxns } from "@/lib/data/fin-txn";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { fmtMonth, todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { financeEnabled } from "@/lib/features";
import { canEditPay, canManageHR } from "@/lib/hr/access";
import { normDays } from "@/lib/hr/domain";
import { notifyHr } from "@/lib/hr/notify";
import { AUTO_KEYS, MANUAL_KEYS, baseOf, editsOf, settlePayslip, type AutoKey, type ManualKey, type Payslip } from "@/lib/hr/payroll";
import { buildPayroll, lockPayrollBuild, payrollDiff, payrollSales, savePayslipRow, writePayroll } from "@/lib/hr/payroll-data";
import { hrData, hrUpdate, loadPayslips, loadStatutory, lockPayroll } from "@/lib/hr/repo";
import { statutoryAt } from "@/lib/hr/statutory";
import { canManageBusinessSettings, isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

const done = () => revalidatePath("/hr", "layout");
const only = { error: "Chỉ Quản trị / Quản lý" };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const vndText = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Tạo bảng lương tháng: công theo ngày vào làm / nghỉ việc, đơn nghỉ, hoa hồng đã chốt, KPI đã xác nhận, thuế, bảo hiểm */
export async function createPayroll(month: string): Promise<FormState & { id?: string }> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const today = todayISO();
  if (!MONTH.test(month)) return { error: "Tháng không hợp lệ" };
  if (month > today.slice(0, 7)) return { error: "Chưa tới tháng này" };
  await hrData(); // local: nạp hồ sơ mẫu trước khi mở transaction
  const s = await sql();
  const sales = await payrollSales(today, s.query);
  const r = await s.tx(async (q) => {
    await lockPayrollBuild(q);
    // Hai người cùng bấm tạo: người sau không có dòng nào trả về
    const [pr] = await q<{ id: string }>("INSERT INTO app.hr_payroll (month, norm_days, status) VALUES ($1, $2, 'DRAFT') ON CONFLICT (month) DO NOTHING RETURNING id", [month, normDays(month)]);
    if (!pr) return null;
    const slips = await buildPayroll(q, month, sales);
    await writePayroll(q, pr.id, slips);
    return { id: pr.id, n: slips.length };
  });
  if (!r) return { error: "Đã có bảng lương tháng này" };
  await audit(me.id, "hr_payroll", r.id, "create", { month, employees: r.n });
  done();
  return { ok: true, id: r.id };
}

/** Tính lại bảng nháp theo hồ sơ, đơn nghỉ, hoa hồng, KPI hiện tại; giữ khoản nhập tay và ô đã sửa */
export async function recalcPayroll(payrollId: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const pr = (await hrData()).payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const s = await sql();
  const sales = await payrollSales(todayISO(), s.query);
  const diff = await s.tx(async (q) => {
    await lockPayrollBuild(q);
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") return null;
    const old = await loadPayslips(q, "WHERE payroll_id = $1", [pr.id]);
    const slips = await buildPayroll(q, pr.month, sales, old);
    await writePayroll(q, pr.id, slips, old);
    return payrollDiff(old, slips);
  });
  if (!diff) return { error: "Bảng lương đã chốt — mở lại để tính lại" };
  await audit(me.id, "hr_payroll", pr.id, "recalc", { month: pr.month, changes: diff });
  done();
  return { ok: true };
}

const NON_NEGATIVE = new Set<string>(["unpaidDays", "allowance", "kpiBonus", "leavePayout", "socialReview", "yearEndBonus", "insurance", "pit"]);

/**
 * Sửa phiếu nháp: chỉ xét ô có trong form (sửa thẳng 1 ô trên bảng hoặc cả hộp thoại).
 * Ô tự tính để trống = về số tự tính; khác số tự tính = giữ số đã sửa khi Tính lại.
 */
export async function savePayslip(payslipId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { employees, payslips, payrolls } = await hrData();
  const seen = payslips.find((x) => x.id === payslipId);
  const pr = seen && payrolls.find((x) => x.id === seen.payrollId);
  if (!seen || !pr) return { error: "Không tìm thấy phiếu lương" };
  if (!canEditPay(me, employees.find((e) => e.id === seen.employeeId))) return { error: "Phiếu lương của chính bạn do Quản trị sửa" };
  const sent: Partial<Record<AutoKey | ManualKey, number | null>> = {};
  for (const k of [...AUTO_KEYS, ...MANUAL_KEYS]) {
    const raw = form.get(k);
    if (raw === null) continue;
    const text = String(raw).trim();
    if (!text) { sent[k] = null; continue; }
    const n = Number(stripThousands(text));
    if (!Number.isFinite(n) || (NON_NEGATIVE.has(k) && n < 0)) return { fieldErrors: { [k]: "Nhập số" } };
    if (k === "unpaidDays" ? !Number.isInteger(n * 2) : Math.abs(n) > 10_000_000_000) return { fieldErrors: { [k]: k === "unpaidDays" ? "Theo nửa ngày" : "Số quá lớn" } };
    sent[k] = n;
  }
  const r = await (await sql()).tx(async (q): Promise<{ from: Payslip; to: Payslip } | FormState> => {
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") return { error: "Bảng lương đã chốt — mở lại để sửa" };
    const [p] = await loadPayslips(q, "WHERE id = $1", [payslipId]);
    if (!p) return { error: "Không tìm thấy phiếu lương" };
    const edits = editsOf(p);
    for (const k of AUTO_KEYS) {
      const v = sent[k];
      if (v === undefined || v === p[k]) continue;
      if (v === null) delete edits[k];
      else edits[k] = v;
    }
    if ((edits.unpaidDays ?? 0) > p.normDays - p.notEmployedDays) return { fieldErrors: { unpaidDays: `Tối đa ${p.normDays - p.notEmployedDays} công` } };
    const manual = Object.fromEntries(MANUAL_KEYS.map((k) => [k, sent[k] === undefined ? p[k] : (sent[k] ?? 0)]));
    const row = { ...settlePayslip(baseOf(p), manual, edits, statutoryAt(await loadStatutory(q), pr.month)), note: form.has("note") ? String(form.get("note")).trim().slice(0, 500) || undefined : p.note };
    await savePayslipRow(q, p.id, row);
    return { from: p, to: { ...p, ...row } };
  });
  if (!("from" in r)) return r;
  const keys = [...AUTO_KEYS, ...MANUAL_KEYS, "net"] as const;
  const changed = keys.filter((k) => r.from[k] !== r.to[k]);
  const pick = (p: Payslip) => Object.fromEntries(changed.map((k) => [k, p[k]]));
  await audit(me.id, "hr_payslip", payslipId, "update", { month: pr.month, from: pick(r.from), to: pick(r.to) });
  done();
  return { ok: true };
}

/** Chốt (nhân viên xem được phiếu) / mở lại. Đã trả thì phải bỏ đã trả trước */
export async function setPayrollStatus(payrollId: string, status: "DRAFT" | "FINAL"): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { payrolls, employees } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr || (status !== "DRAFT" && status !== "FINAL")) return { error: "Không tìm thấy" };
  const s = await sql();
  const sales = status === "FINAL" ? await payrollSales(todayISO(), s.query) : undefined;
  const r = await txOrError(s, async (q) => {
    if (sales) await lockPayrollBuild(q);
    if ((await lockPayroll(q, pr.id)) !== (status === "FINAL" ? "DRAFT" : "FINAL")) throw new PayError("Bảng lương vừa đổi trạng thái — tải lại trang");
    if (sales) {
      const slips = await loadPayslips(q, "WHERE payroll_id = $1", [pr.id]);
      if (payrollDiff(slips, await buildPayroll(q, pr.month, sales, slips)).length) throw new PayError("Số liệu đã đổi từ lần tính trước — bấm Tính lại rồi chốt");
      for (const p of slips) await notifyHr(q, [employees.find((e) => e.id === p.employeeId)?.userId], me.id, `Đã có phiếu lương ${fmtMonth(pr.month)}`, `/hr/payslips/${p.id}`);
    }
    await hrUpdate(q, "hr_payroll", pr.id, { status, finalizedAt: status === "FINAL" ? new Date().toISOString() : null });
  });
  if ("error" in r) return r;
  await audit(me.id, "hr_payroll", pr.id, status.toLowerCase(), { month: pr.month });
  done();
  return { ok: true };
}

const PaySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"), accountId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined) });

/** Đã trả lương: bật Tài chính thì ghi 1 khoản chi = tổng thực lĩnh vào quỹ đã chọn (không vào lãi lỗ — chi phí lương lấy từ bảng lương) */
export async function payPayroll(payrollId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = PaySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: { date: "Chọn ngày" } };
  const v = parsed.data;
  if (v.date > todayISO()) return { fieldErrors: { date: "Chưa tới ngày này" } };
  const [{ payrolls }, d] = await Promise.all([hrData(), db()]);
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const book = financeEnabled(d.settings);
  if (book && !d.finAccounts.some((a) => a.id === v.accountId && a.active && a.currency === "VND")) return { fieldErrors: { accountId: "Chọn quỹ VND" } };
  const s = await sql();
  const r = await txOrError(s, async (q) => {
    if ((await lockPayroll(q, pr.id)) !== "FINAL") throw new PayError("Bảng lương vừa đổi trạng thái — tải lại trang");
    const [sum] = await q<{ n: number }>("SELECT COALESCE(sum(net), 0) AS n FROM app.hr_payslip WHERE payroll_id = $1 AND net > 0", [pr.id]);
    const total = Number(sum.n);
    let txnId: string | undefined;
    if (book && total > 0) {
      const [cat] = await q<{ id: string }>("SELECT id FROM app.fin_category WHERE system_key = 'SALARY_PAY'");
      if (!cat) throw new PayError("Thiếu danh mục Trả lương nhân viên ở Quỹ & danh mục");
      txnId = await recordTxn(q, { kind: "EXPENSE", date: v.date, amount: total, accountId: v.accountId, categoryId: cat.id, payrollId: pr.id, recognizedMonth: pr.month, note: `Lương ${fmtMonth(pr.month)}`, createdById: me.id });
    }
    await hrUpdate(q, "hr_payroll", pr.id, { status: "PAID", paidAt: `${v.date}T05:00:00Z` });
    return { total, txnId };
  });
  if ("error" in r) return r;
  await audit(me.id, "hr_payroll", pr.id, "paid", { month: pr.month, date: v.date, total: r.value.total, txnId: r.value.txnId });
  revalidatePath("/", "layout");
  return { ok: true, notice: r.value.txnId ? `Đã ghi chi ${vndText(r.value.total)} ở Thu chi` : undefined };
}

/** Bỏ đã trả: về Đã chốt, huỷ khoản chi đã ghi */
export async function unpayPayroll(payrollId: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const pr = (await hrData()).payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const s = await sql();
  const r = await txOrError(s, async (q) => {
    if ((await lockPayroll(q, pr.id)) !== "PAID") throw new PayError("Bảng lương vừa đổi trạng thái — tải lại trang");
    const txns = await q<{ id: string }>("SELECT id FROM app.fin_txn WHERE payroll_id = $1 AND voided_at IS NULL", [pr.id]);
    await voidTxns(q, txns.map((t) => t.id), me.id, "Bỏ đã trả lương");
    await hrUpdate(q, "hr_payroll", pr.id, { status: "FINAL", paidAt: null });
    return txns.length;
  });
  if ("error" in r) return r;
  await audit(me.id, "hr_payroll", pr.id, "unpaid", { month: pr.month, voided: r.value });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Xoá bảng lương nháp (tạo nhầm tháng) */
export async function deletePayroll(payrollId: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const pr = (await hrData()).payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const s = await sql();
  const r = await txOrError(s, async (q) => {
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") throw new PayError("Chỉ xoá được bảng lương nháp");
    // Đã từng trả rồi bỏ: khoản chi đã huỷ vẫn trỏ tới bảng này, giữ lại làm dấu vết
    if ((await q("SELECT 1 FROM app.fin_txn WHERE payroll_id = $1 LIMIT 1", [pr.id])).length) throw new PayError("Bảng lương này từng ghi khoản chi — không xoá được, bấm Tính lại để cập nhật số");
    await q("DELETE FROM app.hr_payslip WHERE payroll_id = $1", [pr.id]);
    await q("DELETE FROM app.hr_payroll WHERE id = $1", [pr.id]);
  });
  if ("error" in r) return r;
  await audit(me.id, "hr_payroll", pr.id, "delete", { month: pr.month });
  done();
  return { ok: true };
}

/** Quản lý xác nhận đủ điều kiện thưởng KPI của 1 sales trong tháng (hoặc bỏ xác nhận); bảng lương chỉ trả khoản đã xác nhận */
export async function approveKpi(userId: string, month: string, on: boolean): Promise<FormState> {
  const me = await requireUser();
  if (!canManageBusinessSettings(me)) return only;
  if (!MONTH.test(month) || month > todayISO().slice(0, 7)) return { error: "Tháng không hợp lệ" };
  if (userId === me.id && !isAdmin(me)) return { error: "Thưởng của chính bạn do Quản trị xác nhận" };
  if (!(await db()).users.some((u) => u.id === userId)) return { error: "Không tìm thấy sales" };
  const q = (await sql()).query;
  if (on) await q("INSERT INTO app.kpi_approval (user_id, month, approved_by_id) VALUES ($1, $2, $3) ON CONFLICT (user_id, month) DO NOTHING", [userId, month, me.id]);
  else await q("DELETE FROM app.kpi_approval WHERE user_id = $1 AND month = $2", [userId, month]);
  await audit(me.id, "kpi_approval", userId, on ? "approve" : "unapprove", { month });
  revalidatePath("/reports/commission");
  done();
  return { ok: true };
}
