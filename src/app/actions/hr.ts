"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { periodLockError } from "@/lib/data/finance-guard";
import { allBookingViews, audit, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { SALARY_PAY_KEY } from "@/lib/domain/accounting";
import { settlementEnabled } from "@/lib/features";
import { sql } from "@/lib/data/sql";
import { kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { todayISO } from "@/lib/domain/dates";
import { canApproveLeave, canManageHR } from "@/lib/hr/access";
import {
  DEPARTMENTS, LEAVE_TYPES, UNPAID_TYPES, computePayslip, leaveBalance, leaveDaysInMonth, normDays, workingDays,
} from "@/lib/hr/domain";
import { hrData, hrInsert, hrUpdate } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const num = z.coerce.number().min(0);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

const done = () => revalidatePath("/hr", "layout");

/* ---------------- Nghỉ phép ---------------- */

const LeaveSchema = z
  .object({
    employeeId: opt,
    type: z.enum(LEAVE_TYPES),
    startDate: date,
    endDate: date,
    startHalf: z.string().optional(),
    endHalf: z.string().optional(),
    days: z.coerce.number().optional(),
    reason: z.string().trim().min(2, "Nhập lý do"),
    handover: opt,
  })
  .refine((v) => v.endDate >= v.startDate, { message: "Ngày kết thúc phải sau ngày bắt đầu", path: ["endDate"] });

export async function requestLeave(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  const parsed = LeaveSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees, leaves, adjustments } = await hrData();
  // Quản lý HR có thể tạo đơn hộ nhân viên (vd. nghỉ ốm báo qua điện thoại)
  const emp = v.employeeId && canManageHR(me) ? employees.find((e) => e.id === v.employeeId) : employees.find((e) => e.userId === me.id && e.active);
  if (!emp) return { error: "Bạn chưa có hồ sơ nhân viên — nhờ Quản lý tạo hồ sơ trước" };
  const days = v.days && v.days > 0 ? Math.round(v.days * 2) / 2 : workingDays(v.startDate, v.endDate, !!v.startHalf, !!v.endHalf);
  if (days <= 0) return { fieldErrors: { endDate: "Khoảng ngày không có ngày làm việc" } };
  const overlap = leaves.some((l) => l.employeeId === emp.id && ["PENDING", "APPROVED"].includes(l.status) && l.startDate <= v.endDate && l.endDate >= v.startDate);
  if (overlap) return { fieldErrors: { startDate: "Trùng với đơn nghỉ khác" } };
  if (v.type === "ANNUAL") {
    const b = leaveBalance(emp, leaves, adjustments, v.startDate);
    if (days > b.yearEnd - b.pending) return { fieldErrors: { days: `Vượt số phép năm còn lại (${b.yearEnd - b.pending} ngày) — chọn "Không lương" cho phần dư` } };
  }
  const managerCreates = canManageHR(me) && emp.userId !== me.id;
  const id = await hrInsert((await sql()).query, "hr_leave", {
    employeeId: emp.id, type: v.type, startDate: v.startDate, endDate: v.endDate, startHalf: !!v.startHalf, endHalf: !!v.endHalf,
    days, reason: v.reason, handover: v.handover, createdById: me.id,
    ...(managerCreates ? { status: "APPROVED", approverId: me.id, decidedAt: new Date().toISOString() } : {}),
  });
  await audit(me.id, "hr_leave", id, "create", { days, type: v.type });
  done();
  return { ok: true };
}

export async function decideLeave(leaveId: string, approve: boolean, note?: string) {
  const me = await requireUser();
  const { employees, leaves } = await hrData();
  const l = leaves.find((x) => x.id === leaveId);
  const emp = l && employees.find((e) => e.id === l.employeeId);
  if (!l || !emp) return { error: "Không tìm thấy đơn" };
  if (!canApproveLeave(me, emp)) return { error: "Bạn không có quyền duyệt đơn này" };
  if (l.status !== "PENDING") return { error: "Đơn đã được xử lý" };
  await hrUpdate((await sql()).query, "hr_leave", l.id, {
    status: approve ? "APPROVED" : "REJECTED", approverId: me.id, decidedAt: new Date().toISOString(), decisionNote: note?.trim() || undefined,
  });
  await audit(me.id, "hr_leave", l.id, approve ? "approve" : "reject", { note });
  done();
  return { ok: true };
}

/** Nhân viên huỷ đơn của mình (chưa nghỉ); Quản lý huỷ được mọi đơn */
export async function cancelLeave(leaveId: string) {
  const me = await requireUser();
  const { employees, leaves } = await hrData();
  const l = leaves.find((x) => x.id === leaveId);
  const emp = l && employees.find((e) => e.id === l.employeeId);
  if (!l || !emp) return { error: "Không tìm thấy đơn" };
  const own = emp.userId === me.id;
  if (!canManageHR(me) && !(own && (l.status === "PENDING" || l.startDate > todayISO()))) return { error: "Không thể huỷ đơn này" };
  if (l.status === "CANCELLED" || l.status === "REJECTED") return { error: "Đơn đã đóng" };
  await hrUpdate((await sql()).query, "hr_leave", l.id, { status: "CANCELLED" });
  await audit(me.id, "hr_leave", l.id, "cancel");
  done();
  return { ok: true };
}

const AdjustSchema = z.object({
  employeeId: z.string().uuid(),
  year: z.coerce.number().int().min(2020).max(2100),
  days: z.coerce.number().refine((v) => v !== 0, "Nhập số ngày (âm để trừ)"),
  note: z.string().trim().min(2, "Ghi lý do (vd. phép tồn năm trước)"),
});

export async function addLeaveAdjustment(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const parsed = AdjustSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const id = await hrInsert((await sql()).query, "hr_leave_adjustment", parsed.data);
  await audit(me.id, "hr_leave_adjustment", id, "create", parsed.data);
  done();
  return { ok: true };
}

/* ---------------- Hồ sơ nhân viên ---------------- */

const EmployeeSchema = z.object({
  userId: opt,
  fullName: z.string().trim().min(2, "Nhập họ tên"),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Email không hợp lệ")]).transform((v) => v || undefined),
  department: z.enum(DEPARTMENTS),
  title: opt,
  grade: opt,
  startDate: z.union([z.literal(""), date]).transform((v) => v || undefined),
  probationEnd: z.union([z.literal(""), date]).transform((v) => v || undefined),
  baseSalary: num,
  salaryRate: z.coerce.number().min(0).max(100),
  insuranceBase: z.union([z.literal(""), num]).transform((v) => (v === "" ? undefined : Number(v))),
  dependents: z.coerce.number().int().min(0),
  annualLeaveDays: num,
  bankAccount: opt,
  note: opt,
  kpiEligible: z.string().optional(),
  active: z.string().optional(),
});

export async function saveEmployee(employeeId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý được sửa hồ sơ" };
  const parsed = EmployeeSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees } = await hrData();
  if (v.userId && employees.some((e) => e.userId === v.userId && e.id !== employeeId)) return { fieldErrors: { userId: "Tài khoản này đã gắn với hồ sơ khác" } };
  const data = { ...v, kpiEligible: !!v.kpiEligible, active: !!v.active };
  const q = (await sql()).query;
  if (employeeId) {
    // null để xoá giá trị cũ khi bỏ trống
    const clear = Object.fromEntries(
      (["userId", "email", "title", "grade", "startDate", "probationEnd", "insuranceBase", "bankAccount", "note"] as const).map((k) => [k, data[k] ?? null]),
    );
    await hrUpdate(q, "hr_employee", employeeId, { ...data, ...clear });
    await audit(me.id, "hr_employee", employeeId, "update", { department: data.department, active: data.active });
  } else {
    const id = await hrInsert(q, "hr_employee", data);
    await audit(me.id, "hr_employee", id, "create", { fullName: data.fullName });
  }
  done();
  return { ok: true };
}

/* ---------------- Bảng lương ---------------- */

/** Tạo bảng lương tháng: lấy sẵn ngày nghỉ trừ lương, phép năm, hoa hồng & thưởng KPI (sales) */
export async function createPayroll(month: string) {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Tháng không hợp lệ" };
  const { employees, leaves, adjustments, payrolls } = await hrData();
  if (payrolls.some((p) => p.month === month)) return { error: "Đã có bảng lương tháng này" };
  const norm = normDays(month);
  const today = todayISO();
  const d = await db();
  const views = (await allBookingViews(today)).filter((v) => v.commission.month === month && v.commission.state !== "NONE");
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const lastDay = monthEnd < today ? monthEnd : today > `${month}-01` ? today : monthEnd;
  const active = employees.filter((e) => e.active && (!e.startDate || e.startDate <= monthEnd));

  const s = await sql();
  const id = await s.tx(async (q) => {
    const pid = await hrInsert(q, "hr_payroll", { month, normDays: norm, status: "DRAFT" });
    for (const e of active) {
      const mine = leaves.filter((l) => l.employeeId === e.id && l.status === "APPROVED");
      const unpaid = mine.filter((l) => UNPAID_TYPES.includes(l.type)).reduce((t, l) => t + leaveDaysInMonth(l, month), 0);
      const alUsed = mine.filter((l) => l.type === "ANNUAL").reduce((t, l) => t + leaveDaysInMonth(l, month), 0);
      const bal = leaveBalance(e, leaves, adjustments, lastDay);
      let commission = 0;
      let kpiBonus = 0;
      if (e.userId) {
        commission = Math.round(
          views.filter((v) => v.booking.salesId === e.userId).reduce((t, v) => t + v.commission.main.amount, 0) +
            views.filter((v) => v.booking.supportSalesId === e.userId).reduce((t, v) => t + (v.commission.support?.amount ?? 0), 0),
        );
        // Thưởng KPI: doanh thu booking chốt trong tháng (mình là sales chính), trả vào lương chính tháng đó
        if (e.kpiEligible) kpiBonus = kpiTier(kpiRevenue(d.bookings, e.userId, month), d.kpiTiers).bonus;
      }
      const calc = computePayslip({ baseSalary: e.baseSalary, salaryRate: e.salaryRate, normDays: norm, unpaidDays: unpaid, insuranceBase: e.insuranceBase, commission, kpiBonus });
      await hrInsert(q, "hr_payslip", {
        payrollId: pid, employeeId: e.id, fullName: e.fullName, department: e.department, title: e.title, grade: e.grade,
        baseSalary: e.baseSalary, salaryRate: e.salaryRate, normDays: norm, annualLeaveUsed: alUsed, annualLeaveBalance: bal.available,
        unpaidDays: unpaid, commission, kpiBonus, dependents: e.dependents, pit: 0, ...calc,
      });
    }
    return pid;
  });
  await audit(me.id, "hr_payroll", id, "create", { month, employees: active.length });
  done();
  return { ok: true, id };
}

const PayslipSchema = z.object({
  unpaidDays: num,
  annualLeaveUsed: num,
  annualLeaveBalance: z.coerce.number(),
  allowance: num,
  kpiBonus: num,
  commission: num,
  socialReview: num,
  yearEndBonus: num,
  otherTaxable: z.coerce.number(),
  otherNontaxable: z.coerce.number(),
  pit: num,
  note: opt,
});

export async function savePayslip(payslipId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const parsed = PayslipSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const { payslips, payrolls } = await hrData();
  const p = payslips.find((x) => x.id === payslipId);
  const pr = p && payrolls.find((x) => x.id === p.payrollId);
  if (!p || !pr) return { error: "Không tìm thấy phiếu lương" };
  if (pr.status !== "DRAFT") return { error: "Bảng lương đã chốt — mở lại để sửa" };
  const v = parsed.data;
  if (v.unpaidDays > p.normDays) return { fieldErrors: { unpaidDays: "Lớn hơn công định mức" } };
  // Bảo hiểm (cả phần công ty đóng) giữ nguyên số đã chốt khi tạo bảng lương; chỉ tính lại công + thu nhập
  const calc = computePayslip({ baseSalary: p.baseSalary, salaryRate: p.salaryRate, normDays: p.normDays, ...v });
  await hrUpdate((await sql()).query, "hr_payslip", p.id, { ...v, note: v.note ?? null, ...calc, insurance: p.insurance, employerInsurance: p.employerInsurance, totalDeductions: p.insurance + Math.round(v.pit), net: calc.gross - p.insurance - Math.round(v.pit) });
  await audit(me.id, "hr_payslip", p.id, "update", { net: calc.gross - p.insurance - Math.round(v.pit) });
  done();
  return { ok: true };
}

export async function setPayrollStatus(payrollId: string, status: "DRAFT" | "FINAL" | "PAID") {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const { payrolls } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const d = await db();
  const fin = settlementEnabled(d.settings);
  // Bật kế toán: "Đã trả lương" phải chọn ngày + quỹ chi (payPayroll) để sinh phiếu chi
  if (status === "PAID" && fin) return { error: "Chọn ngày trả và quỹ chi" };
  // Bỏ đánh dấu đã trả → xoá phiếu chi lương đã sinh trong sổ quỹ
  const entry = status !== "PAID" ? d.finEntries.find((e) => e.payrollId === pr.id) : undefined;
  if (entry) {
    const lock = periodLockError(d, entry.date);
    if (lock) return { error: `${lock} — không xoá được phiếu chi lương` };
  }
  const now = new Date().toISOString();
  await (await sql()).tx(async (q) => {
    if (entry) await q("DELETE FROM app.fin_entry WHERE id = $1", [entry.id]);
    await hrUpdate(q, "hr_payroll", pr.id, {
      status,
      finalizedAt: status === "DRAFT" ? null : status === "FINAL" ? now : pr.finalizedAt ?? now,
      paidAt: status === "PAID" ? now : null,
    });
  });
  await audit(me.id, "hr_payroll", pr.id, status.toLowerCase(), { month: pr.month, ...(entry ? { deletedFinEntry: entry.id, amount: entry.amount } : {}) });
  done();
  return { ok: true };
}

/**
 * "Đã trả lương" khi bật kế toán: đánh dấu bảng lương đã trả + sinh 1 phiếu chi trong sổ quỹ
 * (tổng thực lĩnh, danh mục "Trả lương nhân viên" — không vào lãi lỗ vì chi phí lương đã tính từ bảng lương).
 * Bảo hiểm phần trừ lương và thuế TNCN nộp sau, ghi ở sổ quỹ theo danh mục riêng.
 */
export async function payPayroll(payrollId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const p = z.object({ date, accountId: z.string().uuid("Chọn quỹ chi") }).safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const { payrolls, payslips } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  if (pr.status !== "FINAL") return { error: "Chỉ bảng lương đã chốt mới đánh dấu đã trả" };
  const d = await db();
  if (!settlementEnabled(d.settings)) return { error: "Chưa bật Kế toán" };
  const account = d.finAccounts.find((a) => a.id === p.data.accountId && a.active);
  if (!account) return { fieldErrors: { accountId: "Chọn quỹ chi" } };
  const cat = d.finCategories.find((c) => c.systemKey === SALARY_PAY_KEY);
  if (!cat) return { error: "Thiếu danh mục \"Trả lương nhân viên\" — kiểm tra Kế toán › Quỹ & danh mục thu chi" };
  const lock = periodLockError(d, p.data.date);
  if (lock) return { error: lock };
  if (d.finEntries.some((e) => e.payrollId === pr.id)) return { error: "Bảng lương đã có phiếu chi" };
  const slips = payslips.filter((x) => x.payrollId === pr.id);
  const net = Math.round(slips.reduce((t, x) => t + x.net, 0));
  if (net <= 0) return { error: "Tổng thực lĩnh bằng 0" };
  const label = pr.month.split("-").reverse().join("/");
  await (await sql()).tx(async (q) => {
    await insertRow(q, "fin_entry", {
      accountId: account.id, date: p.data.date, kind: "OTHER_OUT", amount: -net, categoryId: cat.id, payrollId: pr.id,
      note: `Trả lương tháng ${label}`, counterparty: `${slips.length} nhân viên`, createdById: me.id,
    });
    await hrUpdate(q, "hr_payroll", pr.id, { status: "PAID", finalizedAt: pr.finalizedAt ?? new Date().toISOString(), paidAt: new Date().toISOString() });
  });
  await audit(me.id, "hr_payroll", pr.id, "paid", { month: pr.month, amount: net, accountId: account.id, date: p.data.date });
  done();
  revalidatePath("/finance", "layout");
  return { ok: true };
}

/** Xoá bảng lương nháp (để tạo lại với số liệu mới) */
export async function deletePayroll(payrollId: string) {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const { payrolls } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  if (pr.status !== "DRAFT") return { error: "Chỉ xoá được bảng lương nháp" };
  const s = await sql();
  await s.tx(async (q) => {
    await q("DELETE FROM app.hr_payslip WHERE payroll_id = $1", [pr.id]);
    await q("DELETE FROM app.hr_payroll WHERE id = $1", [pr.id]);
  });
  await audit(me.id, "hr_payroll", pr.id, "delete", { month: pr.month });
  done();
  return { ok: true };
}
