import "server-only";
import { cache } from "react";
import { fromRow, snake } from "../data/rows";
import { sql, type Query } from "../data/sql";
import type { Employee, Leave, LeaveAdjustment } from "./domain";

export interface Payroll {
  id: string;
  month: string;
  normDays: number;
  status: "DRAFT" | "FINAL" | "PAID";
  note?: string;
  finalizedAt?: string;
  paidAt?: string;
}

export interface Payslip {
  id: string;
  payrollId: string;
  employeeId: string;
  fullName: string;
  department: string;
  title?: string;
  grade?: string;
  baseSalary: number;
  salaryRate: number;
  normDays: number;
  actualDays: number;
  annualLeaveUsed: number;
  annualLeaveBalance: number;
  unpaidDays: number;
  actualPay: number;
  allowance: number;
  kpiBonus: number;
  commission: number;
  socialReview: number;
  yearEndBonus: number;
  otherTaxable: number;
  otherNontaxable: number;
  gross: number;
  insurance: number;
  /** BH phần công ty đóng (chốt khi tạo bảng lương) */
  employerInsurance: number;
  pit: number;
  dependents: number;
  totalDeductions: number;
  net: number;
  note?: string;
}

export type HrTable = "hr_employee" | "hr_leave" | "hr_leave_adjustment" | "hr_payroll" | "hr_payslip";

/** INSERT / UPDATE riêng cho bảng HR (không phụ thuộc danh sách bảng chung) */
export async function hrInsert(q: Query, table: HrTable, obj: Record<string, unknown>): Promise<string> {
  const e = Object.entries(obj).filter(([, v]) => v !== undefined);
  const cols = e.map(([k]) => `"${snake(k)}"`).join(", ");
  const ph = e.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await q<{ id: string }>(`INSERT INTO app.${table} (${cols}) VALUES (${ph}) RETURNING id`, e.map(([, v]) => v));
  return rows[0].id;
}

export async function hrUpdate(q: Query, table: HrTable, id: string, patch: Record<string, unknown>) {
  const e = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (!e.length) return;
  const sets = e.map(([k], i) => `"${snake(k)}" = $${i + 2}`).join(", ");
  await q(`UPDATE app.${table} SET ${sets} WHERE id = $1`, [id, ...e.map(([, v]) => v)]);
}

const ISO = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;

const LEAVE_COLS = `id, employee_id, type, start_date, end_date, start_half, end_half, days, reason, handover, status, approver_id, decision_note, ${ISO("decided_at")}, ${ISO("created_at")}`;

/** Khoá hồ sơ nhân viên rồi đọc lại đơn nghỉ + điều chỉnh phép — gọi trong transaction trước khi ghi đơn mới (hai đơn gửi cùng lúc) */
export async function lockLeaves(q: Query, employeeId: string) {
  await q("SELECT id FROM app.hr_employee WHERE id = $1 FOR UPDATE", [employeeId]);
  const leaves = (await q(`SELECT ${LEAVE_COLS} FROM app.hr_leave WHERE employee_id = $1`, [employeeId])).map((x) => fromRow<Leave>(x));
  const adjustments = (await q("SELECT * FROM app.hr_leave_adjustment WHERE employee_id = $1", [employeeId])).map((x) => fromRow<LeaveAdjustment>(x));
  return { leaves, adjustments };
}

/** Khoá bảng lương trong transaction, trả trạng thái thật lúc ghi (trang đang mở có thể đã cũ) */
export async function lockPayroll(q: Query, payrollId: string): Promise<Payroll["status"] | undefined> {
  return (await q<{ status: Payroll["status"] }>("SELECT status FROM app.hr_payroll WHERE id = $1 FOR UPDATE", [payrollId]))[0]?.status;
}

type SeedState = { hrSeeded?: Promise<unknown> };

/** Dữ liệu HR — đọc riêng, chỉ khi vào trang HR */
export const hrData = cache(async () => {
  const s = await sql();
  if (process.env.DEMO_SEED === "1" || !process.env.DATABASE_URL) {
    const g = globalThis as unknown as SeedState;
    if (!g.hrSeeded) g.hrSeeded = import("./seed").then((m) => m.seedHr(s));
    await g.hrSeeded;
  }
  const [employees, leaves, adjustments, payrolls, payslips] = await Promise.all([
    s.query("SELECT * FROM app.hr_employee ORDER BY department, full_name").then((r) => r.map((x) => fromRow<Employee>(x))),
    s
      .query(
        `SELECT ${LEAVE_COLS} FROM app.hr_leave ORDER BY start_date DESC`,
      )
      .then((r) => r.map((x) => fromRow<Leave>(x))),
    s.query("SELECT * FROM app.hr_leave_adjustment ORDER BY year").then((r) => r.map((x) => fromRow<LeaveAdjustment>(x))),
    s.query(`SELECT id, month, norm_days, status, note, ${ISO("finalized_at")}, ${ISO("paid_at")} FROM app.hr_payroll ORDER BY month DESC`).then((r) => r.map((x) => fromRow<Payroll>(x))),
    s.query("SELECT * FROM app.hr_payslip").then((r) => r.map((x) => fromRow<Payslip>(x))),
  ]);
  return { employees, leaves, adjustments, payrolls, payslips };
});

/** Chi phí lương theo tháng × bộ phận (chỉ số tổng — cho báo cáo kết quả kinh doanh, không đọc phiếu lương từng người) */
export const payrollCostByMonth = cache(async (): Promise<{ month: string; status: Payroll["status"]; byDepartment: { department: string; gross: number; employerInsurance: number }[] }[]> => {
  const s = await sql();
  if (process.env.DEMO_SEED === "1" || !process.env.DATABASE_URL) {
    const g = globalThis as unknown as SeedState;
    if (!g.hrSeeded) g.hrSeeded = import("./seed").then((m) => m.seedHr(s));
    await g.hrSeeded;
  }
  const rows = await s.query<{ month: string; status: Payroll["status"]; department: string | null; gross: string | number | null; employer_insurance: string | number | null }>(
    `SELECT p.month, p.status, s.department, sum(s.gross) AS gross, sum(s.employer_insurance) AS employer_insurance
     FROM app.hr_payroll p LEFT JOIN app.hr_payslip s ON s.payroll_id = p.id
     GROUP BY p.month, p.status, s.department ORDER BY p.month`,
  );
  const out = new Map<string, { month: string; status: Payroll["status"]; byDepartment: { department: string; gross: number; employerInsurance: number }[] }>();
  for (const r of rows) {
    const cur = out.get(r.month) ?? { month: r.month, status: r.status, byDepartment: [] };
    if (r.department) cur.byDepartment.push({ department: r.department, gross: Number(r.gross ?? 0), employerInsurance: Number(r.employer_insurance ?? 0) });
    out.set(r.month, cur);
  }
  return [...out.values()];
});
