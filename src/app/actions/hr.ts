"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { allBookingViews, audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { todayISO } from "@/lib/domain/dates";
import { canApproveLeave, canManageHR } from "@/lib/hr/access";
import {
  DEPARTMENTS, LEAVE_TYPES, UNPAID_TYPES, computePayslip, leaveBalance, leaveDaysInMonth, leaveDaysInYear, leavesOverlap, normDays, workingDays,
} from "@/lib/hr/domain";
import { hrData, hrInsert, hrUpdate, lockLeaves, lockPayroll } from "@/lib/hr/repo";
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
  const { employees } = await hrData();
  // Quản lý HR có thể tạo đơn hộ nhân viên (vd. nghỉ ốm báo qua điện thoại)
  const emp = v.employeeId && canManageHR(me) ? employees.find((e) => e.id === v.employeeId) : employees.find((e) => e.userId === me.id && e.active);
  if (!emp) return { error: "Bạn chưa có hồ sơ nhân viên — nhờ Quản lý tạo hồ sơ trước" };
  const auto = workingDays(v.startDate, v.endDate, !!v.startHalf, !!v.endHalf);
  if (auto <= 0) return { fieldErrors: { endDate: "Khoảng ngày không có ngày làm việc" } };
  // Sửa tay chỉ để bớt ngày lễ — không nhiều hơn số ngày làm việc trong khoảng (gõ nhầm 15 thay vì 1,5)
  const days = v.days && v.days > 0 ? Math.round(v.days * 2) / 2 : auto;
  if (days <= 0) return { fieldErrors: { days: "Tối thiểu 0,5 ngày" } };
  if (days > auto) return { fieldErrors: { days: `Khoảng ngày này chỉ có ${auto} ngày làm việc` } };
  const range = { startDate: v.startDate, endDate: v.endDate, startHalf: !!v.startHalf, endHalf: !!v.endHalf, days };
  const managerCreates = canManageHR(me) && emp.userId !== me.id;
  // Khoá hồ sơ + đọc lại đơn trong transaction: bấm gửi 2 lần / 2 đơn cùng lúc không tạo trùng, không vượt phép
  const r = await (await sql()).tx(async (q): Promise<{ id: string } | FormState> => {
    const { leaves, adjustments } = await lockLeaves(q, emp.id);
    if (leaves.some((l) => ["PENDING", "APPROVED"].includes(l.status) && leavesOverlap(l, range))) return { fieldErrors: { startDate: "Trùng với đơn nghỉ khác" } };
    if (v.type === "ANNUAL") {
      const from = Number(v.startDate.slice(0, 4));
      const to = Number(v.endDate.slice(0, 4));
      for (let y = from; y <= to; y++) {
        const b = leaveBalance(emp, leaves, adjustments, `${y}-12-31`);
        const left = b.yearEnd - b.pending;
        if (leaveDaysInYear(range, y) > left) return { fieldErrors: { days: `Vượt số phép năm${from < to ? ` ${y}` : ""} còn lại (${left} ngày) — chọn "Không lương" cho phần dư` } };
      }
    }
    const id = await hrInsert(q, "hr_leave", {
      ...range, employeeId: emp.id, type: v.type, reason: v.reason, handover: v.handover, createdById: me.id,
      ...(managerCreates ? { status: "APPROVED", approverId: me.id, decidedAt: new Date().toISOString() } : {}),
    });
    return { id };
  });
  if (!("id" in r)) return r;
  await audit(me.id, "hr_leave", r.id, "create", { days, type: v.type });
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
  // Chỉ ghi khi đơn vẫn đang chờ: người khác vừa duyệt / nhân viên vừa huỷ thì không đè lên
  const hit = await (await sql()).query(
    "UPDATE app.hr_leave SET status = $2, approver_id = $3, decided_at = $4, decision_note = $5 WHERE id = $1 AND status = 'PENDING' RETURNING id",
    [l.id, approve ? "APPROVED" : "REJECTED", me.id, new Date().toISOString(), note?.trim() || null],
  );
  if (!hit.length) return { error: "Đơn đã được xử lý" };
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
  // Đơn đã duyệt: nhân viên chỉ huỷ được khi chưa tới ngày nghỉ
  const anyOpen = canManageHR(me) || l.startDate > todayISO();
  if (!canManageHR(me) && !(own && (l.status === "PENDING" || anyOpen))) return { error: "Không thể huỷ đơn này" };
  if (l.status === "CANCELLED" || l.status === "REJECTED") return { error: "Đơn đã đóng" };
  const hit = await (await sql()).query("UPDATE app.hr_leave SET status = 'CANCELLED' WHERE id = $1 AND status = ANY($2::text[]) RETURNING id", [
    l.id, anyOpen ? ["PENDING", "APPROVED"] : ["PENDING"],
  ]);
  if (!hit.length) return { error: "Đơn vừa được xử lý — tải lại trang" };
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
    // Hai người cùng bấm tạo: người sau không có dòng nào trả về
    const [pr] = await q<{ id: string }>("INSERT INTO app.hr_payroll (month, norm_days, status) VALUES ($1, $2, 'DRAFT') ON CONFLICT (month) DO NOTHING RETURNING id", [month, norm]);
    if (!pr) return null;
    const pid = pr.id;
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
        if (e.kpiEligible) kpiBonus = Math.round(kpiTier(kpiRevenue(d.bookings, e.userId, month), d.kpiTiers).bonus);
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
  if (!id) return { error: "Đã có bảng lương tháng này" };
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
  commission: z.coerce.number(), // âm khi tour lỗ (theo trang Hoa hồng & KPI)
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
  const saved = await (await sql()).tx(async (q) => {
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") return false;
    await hrUpdate(q, "hr_payslip", p.id, { ...v, note: v.note ?? null, ...calc, insurance: p.insurance, employerInsurance: p.employerInsurance, totalDeductions: p.insurance + Math.round(v.pit), net: calc.gross - p.insurance - Math.round(v.pit) });
    return true;
  });
  if (!saved) return { error: "Bảng lương đã chốt — mở lại để sửa" };
  await audit(me.id, "hr_payslip", p.id, "update", { net: calc.gross - p.insurance - Math.round(v.pit) });
  done();
  return { ok: true };
}

/** Trạng thái được chuyển từ đâu: Nháp ↔ Đã chốt ↔ Đã trả, không nhảy cóc (như các nút trên trang) */
const PAYROLL_FROM = { DRAFT: ["FINAL"], FINAL: ["DRAFT", "PAID"], PAID: ["FINAL"] } as const;

export async function setPayrollStatus(payrollId: string, status: "DRAFT" | "FINAL" | "PAID") {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý" };
  const { payrolls } = await hrData();
  const pr = payrolls.find((x) => x.id === payrollId);
  if (!pr) return { error: "Không tìm thấy" };
  const now = new Date().toISOString();
  const moved = await (await sql()).tx(async (q) => {
    const cur = await lockPayroll(q, pr.id);
    if (!cur || !(PAYROLL_FROM[status] as readonly string[] | undefined)?.includes(cur)) return false;
    await hrUpdate(q, "hr_payroll", pr.id, {
      status,
      // Chỉ ghi ngày chốt khi chốt từ nháp; bỏ đánh dấu đã trả giữ ngày chốt cũ
      finalizedAt: status === "DRAFT" ? null : cur === "DRAFT" ? now : undefined,
      paidAt: status === "PAID" ? now : null,
    });
    return true;
  });
  if (!moved) return { error: "Bảng lương vừa đổi trạng thái — tải lại trang" };
  await audit(me.id, "hr_payroll", pr.id, status.toLowerCase(), { month: pr.month });
  done();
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
  const deleted = await s.tx(async (q) => {
    if ((await lockPayroll(q, pr.id)) !== "DRAFT") return false;
    await q("DELETE FROM app.hr_payslip WHERE payroll_id = $1", [pr.id]);
    await q("DELETE FROM app.hr_payroll WHERE id = $1", [pr.id]);
    return true;
  });
  if (!deleted) return { error: "Chỉ xoá được bảng lương nháp" };
  await audit(me.id, "hr_payroll", pr.id, "delete", { month: pr.month });
  done();
  return { ok: true };
}
