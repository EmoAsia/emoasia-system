import "server-only";
import { allBookingViews, db } from "../data/repo";
import type { Query } from "../data/sql";
import { kpiRevenue, kpiTier } from "../domain/commission";
import { fromRow } from "../data/rows";
import { salaryAt } from "./domain";
import { MANUAL_KEYS, buildPayslip, diffPayslip, editsOf, settlePayslip, type CommissionInput, type NewLine, type Payslip, type PayslipDiff, type PayslipRow } from "./payroll";
import { hrInsert, hrUpdate, loadAdjustments, loadEmployees, loadHolidays, loadLeaves, loadPayrolls, loadPayslips, loadSalaries, loadStatutory } from "./repo";
import { statutoryAt } from "./statutory";

/** Hoa hồng + thưởng KPI hiện tại, đọc từ dữ liệu booking — gọi TRƯỚC khi mở transaction (trong tx không được gọi db()) */
export async function payrollSales(today: string, q: Query) {
  const d = await db();
  const commissions: CommissionInput[] = (await allBookingViews(today)).map((v) => ({
    bookingId: v.booking.id, month: v.commission.month, state: v.commission.state,
    main: { userId: v.commission.main.userId, amount: v.commission.main.amount },
    support: v.commission.support && { userId: v.commission.support.userId, amount: v.commission.support.amount },
  }));
  const approvals = await q<{ user_id: string; month: string }>("SELECT user_id, month FROM app.kpi_approval");
  const kpi = new Map(approvals.map((a) => [`${a.user_id}|${a.month}`, kpiTier(kpiRevenue(d.bookings, a.user_id, a.month), d.kpiTiers).bonus]));
  return { commissions, kpi };
}
export type PayrollSales = Awaited<ReturnType<typeof payrollSales>>;

export interface BuiltSlip { employeeId: string; row: PayslipRow; lines: NewLine[] }

/** Tính mọi phiếu của tháng; `old` = phiếu nháp đang có, giữ ô nhập tay và ô đã sửa */
export async function buildPayroll(q: Query, month: string, sales: PayrollSales, old: Payslip[] = []): Promise<BuiltSlip[]> {
  const employees = await loadEmployees(q), salaries = await loadSalaries(q), leaves = await loadLeaves(q), adjustments = await loadAdjustments(q);
  const holidays = new Set((await loadHolidays(q)).map((h) => h.date)), statutory = statutoryAt(await loadStatutory(q), month);
  const others = (await loadPayrolls(q)).filter((p) => p.month !== month);
  const monthOf = new Map(others.map((p) => [p.id, p.month]));
  const otherSlips = (await loadPayslips(q, "WHERE payroll_id = ANY($1::uuid[])", [others.map((p) => p.id)])).map((s) => ({ ...s, month: monthOf.get(s.payrollId)! }));
  const paid = (await q(
    `SELECT l.employee_id, l.kind, l.booking_id, l.leave_id, l.month, l.days, l.amount FROM app.hr_payslip_line l
       JOIN app.hr_payslip s ON s.id = l.payslip_id JOIN app.hr_payroll p ON p.id = s.payroll_id WHERE p.month <> $1`, [month],
  )).map((r) => fromRow<NewLine & { employeeId: string }>(r));
  const startMonth = [month, ...others.map((p) => p.month)].sort()[0];
  const out: BuiltSlip[] = [];
  for (const e of employees) {
    const built = buildPayslip(e, salaryAt(salaries, e.id, month), { month, startMonth, statutory, holidays, leaves, adjustments, ...sales, paid, otherSlips });
    const was = old.find((s) => s.employeeId === e.id);
    if (!built) continue;
    out.push({ employeeId: e.id, lines: built.lines, row: { ...settlePayslip(built.base, was ? Object.fromEntries(MANUAL_KEYS.map((k) => [k, was[k]])) : {}, was ? editsOf(was) : {}, statutory), note: was?.note } });
  }
  return out;
}

const toCols = (row: Partial<PayslipRow>) => ({ ...row, title: row.title ?? null, grade: row.grade ?? null, note: row.note ?? null, insuranceBase: row.insuranceBase ?? null, auto: JSON.stringify(row.auto) });

export const savePayslipRow = (q: Query, id: string, row: PayslipRow) => hrUpdate(q, "hr_payslip", id, toCols(row));

/** Ghi các phiếu đã tính vào bảng lương nháp (thêm / cập nhật / bỏ phiếu không còn), kèm dòng thành phần */
export async function writePayroll(q: Query, payrollId: string, slips: BuiltSlip[], old: Payslip[] = []) {
  const keep = new Set(slips.map((s) => s.employeeId));
  const gone = old.filter((s) => !keep.has(s.employeeId)).map((s) => s.id);
  if (gone.length) await q("DELETE FROM app.hr_payslip WHERE id = ANY($1::uuid[])", [gone]);
  await q("DELETE FROM app.hr_payslip_line WHERE payslip_id IN (SELECT id FROM app.hr_payslip WHERE payroll_id = $1)", [payrollId]);
  for (const s of slips) {
    let id = old.find((o) => o.employeeId === s.employeeId)?.id;
    if (id) await savePayslipRow(q, id, s.row);
    else id = await hrInsert(q, "hr_payslip", { payrollId, employeeId: s.employeeId, ...toCols(s.row) });
    for (const l of s.lines) await hrInsert(q, "hr_payslip_line", { payslipId: id, employeeId: s.employeeId, ...l });
  }
}

/** Khoá việc lập lương: hai bảng lương (kể cả khác tháng) không tính cùng lúc, nên một khoản không vào hai bảng */
export const lockPayrollBuild = (q: Query) => q("LOCK TABLE app.hr_payslip_line IN SHARE ROW EXCLUSIVE MODE");

/** So bảng nháp đang lưu với số liệu hiện tại */
export function payrollDiff(old: Payslip[], slips: BuiltSlip[]): PayslipDiff[] {
  const ids = [...new Set([...old.map((s) => s.employeeId), ...slips.map((s) => s.employeeId)])];
  return ids.map((id) => diffPayslip(old.find((s) => s.employeeId === id), slips.find((s) => s.employeeId === id)?.row)).filter((x): x is PayslipDiff => !!x);
}
