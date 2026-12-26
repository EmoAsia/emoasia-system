import "server-only";
import { cache } from "react";
import { fromRow, snake } from "../data/rows";
import { sql, type Query } from "../data/sql";
import { paidDates, satKey, type Holiday, type HolidayWork, type HrSettings, type WorkCalendar } from "./calendar";
import type { Employee, Leave, LeaveAdjustment, SalaryLevel } from "./domain";
import type { Payroll, Payslip, PayslipLine } from "./payroll";

export type { Payroll, Payslip } from "./payroll";

export type HrTable = "hr_employee" | "hr_salary" | "hr_leave" | "hr_leave_adjustment" | "hr_payroll" | "hr_payslip" | "hr_payslip_line" | "hr_commission_adjust" | "hr_holiday_work" | "holiday" | "hr_contract" | "hr_contract_template";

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

const LEAVE_COLS = `id, employee_id, type, start_date, end_date, start_half, end_half, days, group_id, reason, handover, handover_to_id, status, approver_id, decision_note, ${ISO("decided_at")}, ${ISO("created_at")}`;

export const list = async <T>(q: Query, text: string, params?: unknown[]) => (await q(text, params)).map((r) => fromRow<T>(r));

export const loadLeaves = (q: Query, employeeId?: string) => list<Leave>(q, `SELECT ${LEAVE_COLS} FROM app.hr_leave ${employeeId ? "WHERE employee_id = $1" : ""} ORDER BY start_date DESC, created_at DESC`, employeeId ? [employeeId] : []);
export const loadAdjustments = (q: Query, employeeId?: string) =>
  list<LeaveAdjustment>(q, `SELECT id, employee_id, year, days, note, created_by_id, ${ISO("created_at")} FROM app.hr_leave_adjustment WHERE kind = 'MANUAL' ${employeeId ? "AND employee_id = $1" : ""} ORDER BY year, created_at`, employeeId ? [employeeId] : []);
export const loadEmployees = (q: Query) =>
  list<Employee>(q, `SELECT id, user_id, full_name, email, department, title, grade, start_date, probation_end, end_date, probation_rate, tax_method, dependents, kpi_eligible, bank_name, (bank_account IS NOT NULL OR bank_account_enc IS NOT NULL) AS has_bank, bank_holder, manager_id, note
    FROM app.hr_employee ORDER BY department, full_name`);
export const loadSalaries = (q: Query) => list<SalaryLevel>(q, `SELECT id, employee_id, from_month, base_salary, insurance_base, allowance, allowance_nontax, allowance_note, note, created_by_id, ${ISO("created_at")} FROM app.hr_salary ORDER BY from_month DESC`);
export const loadHolidays = (q: Query) => list<Holiday>(q, "SELECT id, name, date_from, date_to, paid, surcharge FROM app.holiday ORDER BY date_from, name");
export const loadHolidayWork = (q: Query) => list<HolidayWork>(q, "SELECT id, employee_id, date, days, note FROM app.hr_holiday_work ORDER BY date");

export interface SaturdayRow { employeeId: string; month: string; dates: string[]; source: "SELF" | "MANAGER" | "AUTO" }
export const loadSaturdays = (q: Query) => list<SaturdayRow>(q, "SELECT employee_id, month, dates, source FROM app.hr_saturday");
export const loadHrSettings = async (q: Query): Promise<HrSettings> => (await q<{ hr: HrSettings | null }>("SELECT value -> 'hr' AS hr FROM app.setting WHERE id = 1"))[0]?.hr ?? {};

const calendarOf = (holidays: Holiday[], saturdays: SaturdayRow[], settings: HrSettings): WorkCalendar => ({ holidays: paidDates(holidays), settings, saturdays: Object.fromEntries(saturdays.map((s) => [satKey(s.employeeId, s.month), s.dates])) });
/** Ngày lễ + quy định + thứ 7 đã đăng ký. Trong transaction truyền `q` để thấy số vừa ghi */
export const loadCalendar = async (q: Query) => calendarOf(await loadHolidays(q), await loadSaturdays(q), await loadHrSettings(q));
export const loadPayrolls = (q: Query) => list<Payroll>(q, `SELECT id, month, norm_days, status, note, changes, ${ISO("finalized_at")}, ${ISO("paid_at")}, ${ISO("calculated_at")} FROM app.hr_payroll ORDER BY month DESC`);
export const loadPayslips = (q: Query, where = "", params: unknown[] = []) => list<Payslip>(q, `SELECT * FROM app.hr_payslip ${where}`, params);

/** Khoá hồ sơ nhân viên rồi đọc lại đơn nghỉ + điều chỉnh phép — gọi trong transaction trước khi ghi đơn mới (hai đơn gửi cùng lúc) */
export async function lockLeaves(q: Query, employeeId: string) {
  await q("SELECT id FROM app.hr_employee WHERE id = $1 FOR UPDATE", [employeeId]);
  return { leaves: await loadLeaves(q, employeeId), adjustments: await loadAdjustments(q, employeeId) };
}

/** Khoá bảng lương trong transaction, trả trạng thái thật lúc ghi (trang đang mở có thể đã cũ) */
export async function lockPayroll(q: Query, payrollId: string): Promise<Payroll["status"] | undefined> {
  return (await q<{ status: Payroll["status"] }>("SELECT status FROM app.hr_payroll WHERE id = $1 FOR UPDATE", [payrollId]))[0]?.status;
}

/** Local / demo: nạp hồ sơ mẫu ở lần đọc đầu tiên */
export async function hrSql() {
  const s = await sql();
  if (process.env.DEMO_SEED === "1" || !process.env.DATABASE_URL) {
    const g = globalThis as unknown as { hrSeeded?: Promise<unknown> };
    g.hrSeeded ??= import("./seed").then((m) => m.seedHr(s));
    await g.hrSeeded;
  }
  return s;
}

/** Dữ liệu HR — đọc riêng, chỉ khi vào trang HR */
export const hrData = cache(async () => {
  const { query: q } = await hrSql();
  const [employees, salaries, leaves, adjustments, payrolls, payslips, holidays, holidayWork, saturdays, settings] = await Promise.all([
    loadEmployees(q), loadSalaries(q), loadLeaves(q), loadAdjustments(q), loadPayrolls(q), loadPayslips(q), loadHolidays(q), loadHolidayWork(q), loadSaturdays(q), loadHrSettings(q),
  ]);
  return { employees, salaries, leaves, adjustments, payrolls, payslips, holidays, holidayWork, saturdays, cal: calendarOf(holidays, saturdays, settings) };
});

/** Dòng thành phần của bảng lương (kèm số booking, tên khách) — màn bảng lương / phiếu lương */
export type PayslipLineView = PayslipLine & { bookingNo?: string; customerName?: string; leaveType?: Leave["type"] };
export async function payslipLines(where: { payrollId: string } | { payslipId: string }): Promise<PayslipLineView[]> {
  const byPayroll = "payrollId" in where;
  return list<PayslipLineView>((await hrSql()).query,
    `SELECT l.payslip_id, l.employee_id, l.kind, l.booking_id, l.leave_id, l.month, l.days, l.amount, l.auto_amount, l.reason, b.booking_no, b.customer_name, v.type AS leave_type
       FROM app.hr_payslip_line l LEFT JOIN app.booking b ON b.id = l.booking_id LEFT JOIN app.hr_leave v ON v.id = l.leave_id
      WHERE ${byPayroll ? "l.payslip_id IN (SELECT id FROM app.hr_payslip WHERE payroll_id = $1)" : "l.payslip_id = $1"} ORDER BY l.kind, l.month, b.booking_no`,
    [byPayroll ? where.payrollId : where.payslipId]);
}

/** Hoa hồng đã vào phiếu lương đã chốt, theo booking × tài khoản nhận — trang Hoa hồng & KPI */
export interface PaidCommission { bookingId: string; userId: string; amount: number; month: string }
export const paidCommissions = async (): Promise<PaidCommission[]> => list<PaidCommission>((await hrSql()).query,
  `SELECT l.booking_id, e.user_id, sum(l.amount) AS amount, max(p.month) AS month FROM app.hr_payslip_line l
     JOIN app.hr_employee e ON e.id = l.employee_id JOIN app.hr_payslip s ON s.id = l.payslip_id JOIN app.hr_payroll p ON p.id = s.payroll_id
    WHERE l.booking_id IS NOT NULL AND e.user_id IS NOT NULL AND p.status <> 'DRAFT' GROUP BY l.booking_id, e.user_id`);

/** Số đơn nghỉ người này duyệt được — cho menu và Dashboard, đếm bằng SQL vì chạy ở mọi trang */
export const pendingLeaveCount = cache(async (userId: string, department: string | null): Promise<number> => {
  const [r] = await (await hrSql()).query<{ n: number }>(
    `SELECT count(DISTINCT COALESCE(l.group_id, l.id))::int AS n FROM app.hr_leave l JOIN app.hr_employee e ON e.id = l.employee_id
      WHERE l.status = 'PENDING' AND e.user_id IS DISTINCT FROM $1 AND ($2::text IS NULL OR e.department = $2)`, [userId, department]);
  return Number(r?.n ?? 0);
});

/** Chi phí lương theo tháng × bộ phận (chỉ số tổng — cho báo cáo kết quả kinh doanh, không đọc phiếu lương từng người) */
export const payrollCostByMonth = cache(async (): Promise<{ month: string; status: Payroll["status"]; byDepartment: { department: string; gross: number; employerInsurance: number }[] }[]> => {
  const rows = await (await hrSql()).query<{ month: string; status: Payroll["status"]; department: string | null; gross: string | number | null; employer_insurance: string | number | null }>(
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
