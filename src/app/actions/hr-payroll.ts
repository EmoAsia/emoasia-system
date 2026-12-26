"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn, voidTxns } from "@/lib/data/fin-txn";
import { fundOptionsOf } from "@/lib/data/funds";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { financeEnabled } from "@/lib/features";
import { canEditPay, canManageHR, canPayPayroll } from "@/lib/hr/access";
import { accountingSaturday, paySchedule } from "@/lib/hr/calendar";
import { notifyHr } from "@/lib/hr/notify";
import { AUTO_KEYS, MANUAL_KEYS, baseOf, editsOf, isCommission, settlePayslip, type AutoKey, type ManualKey, type Payslip } from "@/lib/hr/payroll";
import { payrollTeam } from "@/lib/hr/payroll-daily";
import { buildPayroll, createDraft, lockPayrollBuild, payrollDiff, payrollSales, refreshDraft, savePayslipRow } from "@/lib/hr/payroll-data";
import { hrData, hrUpdate, loadPayslips, lockPayroll, payslipLines } from "@/lib/hr/repo";
import { statutoryAt } from "@/lib/hr/statutory";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

const done = () => revalidatePath("/hr", "layout");
const only = { error: "Chỉ Quản trị / Quản lý" };
const onlyPay = { error: "Chỉ Kế toán / Quản lý" };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const slipHref = (id: string) => `/hr/payslips/${id}`;
const vndText = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Tạo bảng lương tháng: công theo ngày vào làm / nghỉ việc, đơn nghỉ, hoa hồng đã chốt, thưởng KPI, thuế, bảo hiểm */
export async function createPayroll(month: string): Promise<FormState & { id?: string }> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const today = todayISO();
  if (!MONTH.test(month)) return { error: "Tháng không hợp lệ" };
  if (month > today.slice(0, 7)) return { error: "Chưa tới tháng này" };
  await hrData(); // local: nạp hồ sơ mẫu trước khi mở transaction
  const s = await sql();
  const sales = await payrollSales(today);
  const r = await s.tx((q) => createDraft(q, month, sales, today));
  if (!r) return { error: "Đã có bảng lương tháng này" };
  await audit(me.id, "hr_payroll", r.id, "create", { month, employees: r.people });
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
  const today = todayISO(), sales = await payrollSales(today);
  const changes = await s.tx((q) => refreshDraft(q, pr, sales, today, me.name));
  if (!changes) return { error: "Bảng lương đã chốt — mở lại để tính lại" };
  await audit(me.id, "hr_payroll", pr.id, "recalc", { month: pr.month, changes });
  done();
  return { ok: true };
}

/**
 * Điều chỉnh hoa hồng từng tour của một phiếu nháp: số mới + lý do. Ô trống hoặc bằng số app tính = bỏ điều chỉnh. Tính lại giữ số đã điều chỉnh;
 * chốt rồi thì kỳ sau chỉ bù trừ phần tour đổi thêm, không trả lại phần đã điều chỉnh.
 */
export async function adjustCommissions(payslipId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { employees, payslips, payrolls } = await hrData();
  const seen = payslips.find((x) => x.id === payslipId);
  const pr = seen && payrolls.find((x) => x.id === seen.payrollId);
  if (!seen || !pr) return { error: "Không tìm thấy phiếu lương" };
  if (!canEditPay(me, employees.find((e) => e.id === seen.employeeId))) return { error: "Phiếu lương của chính bạn do Quản trị sửa" };
  const names = new Map((await payslipLines({ payslipId })).map((l) => [`${l.kind}|${l.bookingId}`, l.bookingNo]));
  const r = await (await sql()).tx(async (q): Promise<FormState | { log: { tour?: string; from: number; to: number; auto: number; reason?: string }[] }> => {
    await lockPayrollBuild(q); // cùng thứ tự khoá với Tính lại / Chốt
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") return { error: "Bảng lương đã chốt — mở lại để sửa" };
    const [p] = await loadPayslips(q, "WHERE id = $1", [payslipId]);
    if (!p) return { error: "Không tìm thấy phiếu lương" };
    const lines = (await q<{ id: string; kind: "COMMISSION"; booking_id: string; amount: number; auto_amount: number | null; reason: string | null }>(
      "SELECT id, kind, booking_id, amount, auto_amount, reason FROM app.hr_payslip_line WHERE payslip_id = $1", [payslipId])).filter((l) => isCommission(l.kind));
    const errors: Record<string, string> = {}, log: { tour?: string; from: number; to: number; auto: number; reason?: string }[] = [], writes: { l: (typeof lines)[number]; amount: number; auto: number; reason?: string }[] = [];
    for (const l of lines) {
      const key = `${l.kind}|${l.booking_id}`, raw = form.get(`amount:${key}`);
      if (raw === null) continue;
      const auto = Number(l.auto_amount ?? l.amount), text = String(raw).trim(), amount = text ? Number(stripThousands(text)) : auto;
      if (!Number.isFinite(amount) || Math.abs(amount) > 10_000_000_000) { errors[`amount:${key}`] = "Nhập số"; continue; }
      const reason = amount === auto ? undefined : String(form.get(`reason:${key}`) ?? "").trim().slice(0, 300);
      if (reason === "") { errors[`reason:${key}`] = "Nhập lý do"; continue; }
      if (amount === Number(l.amount) && (reason ?? null) === l.reason) continue;
      writes.push({ l, amount, auto, reason });
      log.push({ tour: names.get(key), from: Number(l.amount), to: amount, auto, reason });
    }
    if (Object.keys(errors).length) return { fieldErrors: errors };
    for (const { l, amount, auto, reason } of writes) {
      const at = [pr.id, p.employeeId, l.booking_id, l.kind];
      if (reason) await q(
        `INSERT INTO app.hr_commission_adjust (payroll_id, employee_id, booking_id, kind, amount, reason, created_by_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (payroll_id, employee_id, booking_id, kind) DO UPDATE SET amount = EXCLUDED.amount, reason = EXCLUDED.reason, created_by_id = EXCLUDED.created_by_id, created_at = now()`, [...at, amount, reason, me.id]);
      else await q("DELETE FROM app.hr_commission_adjust WHERE payroll_id = $1 AND employee_id = $2 AND booking_id = $3 AND kind = $4", at);
      await hrUpdate(q, "hr_payslip_line", l.id, { amount, autoAmount: reason ? auto : null, reason: reason ?? null });
    }
    if (writes.length) {
      const base = baseOf(p);
      base.auto.commission += writes.reduce((t, w) => t + w.amount - Number(w.l.amount), 0);
      await savePayslipRow(q, p.id, { ...settlePayslip(base, Object.fromEntries(MANUAL_KEYS.map((k) => [k, p[k]])), editsOf(p), statutoryAt(pr.month)), note: p.note });
    }
    return { log };
  });
  if (!("log" in r)) return r;
  if (r.log.length) await audit(me.id, "hr_payslip", payslipId, "adjust_commission", { month: pr.month, employee: seen.fullName, tours: r.log });
  done();
  return { ok: true };
}

const NON_NEGATIVE = new Set<string>(["unpaidDays", "allowance", "kpiBonus", "holidayPay", "leavePayout", "socialReview", "yearEndBonus", "insurance", "pit"]);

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
    const row = { ...settlePayslip(baseOf(p), manual, edits, statutoryAt(pr.month)), note: form.has("note") ? String(form.get("note")).trim().slice(0, 500) || undefined : p.note };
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
  const { payrolls, employees, cal } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr || (status !== "DRAFT" && status !== "FINAL")) return { error: "Không tìm thấy" };
  const s = await sql();
  const sales = status === "FINAL" ? await payrollSales(todayISO()) : undefined;
  const r = await txOrError(s, async (q) => {
    if (sales) await lockPayrollBuild(q);
    if ((await lockPayroll(q, pr.id)) !== (status === "FINAL" ? "DRAFT" : "FINAL")) throw new PayError("Bảng lương vừa đổi trạng thái — tải lại trang");
    const slips = await loadPayslips(q, "WHERE payroll_id = $1", [pr.id]);
    // Mở lại: phiếu không xem được nữa nên gỡ tin chưa đọc (chốt lại sẽ báo tin mới)
    if (!sales) await q("DELETE FROM app.notification WHERE read_at IS NULL AND (link = ANY($1::text[]) OR (link = $2 AND text LIKE 'Đã chốt lương%'))", [slips.map((p) => slipHref(p.id)), `/hr/payroll/${pr.id}`]);
    if (sales) {
      if (payrollDiff(slips, await buildPayroll(q, pr.month, sales, slips)).length) throw new PayError("Số liệu đã đổi từ lần tính trước — bấm Tính lại rồi chốt");
      for (const p of slips) await notifyHr(q, [employees.find((e) => e.id === p.employeeId)?.userId], me.id, `Đã có phiếu lương ${fmtMonth(pr.month)}`, slipHref(p.id));
      await notifyHr(q, (await payrollTeam(q)).accountants, me.id, `Đã chốt lương ${fmtMonth(pr.month)}, trả ngày ${fmtDate(paySchedule(cal, pr.month, accountingSaturday(cal, employees)).pay)}`, `/hr/payroll/${pr.id}`);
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
  if (!canPayPayroll(me)) return onlyPay;
  const parsed = PaySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: { date: "Chọn ngày" } };
  const v = parsed.data;
  if (v.date > todayISO()) return { fieldErrors: { date: "Chưa tới ngày này" } };
  const [{ payrolls }, d] = await Promise.all([hrData(), db()]);
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const book = financeEnabled(d.settings);
  if (book && !fundOptionsOf(d)?.some((a) => a.id === v.accountId && a.currency === "VND")) return { fieldErrors: { accountId: "Chọn quỹ VND" } };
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
  if (!canPayPayroll(me)) return onlyPay;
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
    await lockPayrollBuild(q); // cùng thứ tự khoá với Tính lại / Chốt: không khoá chéo nhau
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
