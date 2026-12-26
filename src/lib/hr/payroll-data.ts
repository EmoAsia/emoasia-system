import "server-only";
import { allBookingViews, db } from "../data/repo";
import type { Query } from "../data/sql";
import { kpiBonuses } from "../domain/commission";
import { fromRow } from "../data/rows";
import { normDays } from "./calendar";
import { salaryAt } from "./domain";
import {
  MANUAL_KEYS, buildPayslip, diffPayslip, editsOf, payrollChanges, settlePayslip, type CommissionAdjust, type CommissionInput, type NewLine, type Payroll, type PayrollChange, type PayrollRun, type Payslip, type PayslipDiff,
  type PayslipLine, type PayslipRow,
} from "./payroll";
import { hrInsert, hrUpdate, list, loadAdjustments, loadCalendar, loadEmployees, loadHolidayWork, loadLeaves, loadPayrolls, loadPayslips, loadSalaries, lockPayroll } from "./repo";
import { fillSaturdays } from "./schedule-data";
import { statutoryAt } from "./statutory";

/** Hoa hồng + thưởng KPI hiện tại, đọc từ dữ liệu booking — gọi TRƯỚC khi mở transaction (trong tx không được gọi db()) */
export async function payrollSales(today: string) {
  const d = await db();
  const commissions: CommissionInput[] = (await allBookingViews(today)).map((v) => ({
    bookingId: v.booking.id, bookingNo: v.booking.bookingNo, customerName: v.booking.customerName, endDate: v.booking.endDate, month: v.commission.month, state: v.commission.state, settled: v.commission.settled,
    main: { userId: v.commission.main.userId, amount: v.commission.main.amount },
    support: v.commission.support && { userId: v.commission.support.userId, amount: v.commission.support.amount },
  }));
  return { commissions, kpi: kpiBonuses(d.bookings, d.kpiTiers) };
}
export type PayrollSales = Awaited<ReturnType<typeof payrollSales>>;

/** Tháng lập bảng lương đầu tiên trong app; bảng cũ chưa có dòng thành phần (auto trống) coi như đã trả ngoài app */
export async function startMonthOf(q: Query, month: string): Promise<string> {
  const [r] = await q<{ m: string | null }>("SELECT min(p.month) AS m FROM app.hr_payroll p JOIN app.hr_payslip s ON s.payroll_id = p.id WHERE s.auto -> 'commission' IS NOT NULL");
  return r?.m && r.m < month ? r.m : month;
}

export interface BuiltSlip { employeeId: string; row: PayslipRow; lines: NewLine[] }

/** Tính mọi phiếu của tháng; `old` = phiếu nháp đang có, giữ ô nhập tay và ô đã sửa */
export async function buildPayroll(q: Query, month: string, sales: PayrollSales, old: Payslip[] = []): Promise<BuiltSlip[]> {
  const employees = await loadEmployees(q), salaries = await loadSalaries(q), leaves = await loadLeaves(q), adjustments = await loadAdjustments(q);
  const cal = await loadCalendar(q), holidayWork = await loadHolidayWork(q), statutory = statutoryAt(month);
  const others = (await loadPayrolls(q)).filter((p) => p.month !== month);
  const monthOf = new Map(others.map((p) => [p.id, p.month]));
  const otherSlips = (await loadPayslips(q, "WHERE payroll_id = ANY($1::uuid[])", [others.map((p) => p.id)])).map((s) => ({ ...s, month: monthOf.get(s.payrollId)! }));
  const paid = (await q(
    `SELECT l.employee_id, l.kind, l.booking_id, l.leave_id, l.month, l.days, l.amount, l.auto_amount FROM app.hr_payslip_line l
       JOIN app.hr_payslip s ON s.id = l.payslip_id JOIN app.hr_payroll p ON p.id = s.payroll_id WHERE p.month <> $1`, [month],
  )).map((r) => fromRow<NewLine & { employeeId: string }>(r));
  const adjusts = await loadAdjusts(q, month), startMonth = await startMonthOf(q, month);
  const out: BuiltSlip[] = [];
  for (const e of employees) {
    const built = buildPayslip(e, salaryAt(salaries, e.id, month), { month, startMonth, cal, holidayWork, leaves, adjustments, adjusts, ...sales, paid, otherSlips });
    const was = old.find((s) => s.employeeId === e.id);
    if (!built) continue;
    out.push({ employeeId: e.id, lines: built.lines, row: { ...settlePayslip(built.base, was ? Object.fromEntries(MANUAL_KEYS.map((k) => [k, was[k]])) : {}, was ? editsOf(was) : {}, statutory), note: was?.note } });
  }
  return out;
}

/** Hoa hồng đã điều chỉnh theo tour trên bảng lương tháng này */
export const loadAdjusts = (q: Query, month: string) =>
  list<CommissionAdjust>(q, "SELECT a.employee_id, a.booking_id, a.kind, a.amount, a.reason FROM app.hr_commission_adjust a JOIN app.hr_payroll p ON p.id = a.payroll_id WHERE p.month = $1", [month]);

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
export function payrollDiff(old: Payslip[], slips: BuiltSlip[]): (PayslipDiff & { employeeId: string })[] {
  const ids = [...new Set([...old.map((s) => s.employeeId), ...slips.map((s) => s.employeeId)])];
  return ids.flatMap((id) => { const x = diffPayslip(old.find((s) => s.employeeId === id), slips.find((s) => s.employeeId === id)?.row); return x ? [{ ...x, employeeId: id }] : []; });
}

type SavedLine = Pick<PayslipLine, "employeeId" | "kind" | "bookingId" | "amount" | "autoAmount" | "reason">;
/** Số đổi nếu tính lại bây giờ, hoa hồng tách theo tour */
export function payrollPending(old: Payslip[], slips: BuiltSlip[], lines: SavedLine[], sales: PayrollSales): PayrollChange[] {
  const names = new Map([...old.map((s) => [s.employeeId, s.fullName] as const), ...slips.map((s) => [s.employeeId, s.row.fullName] as const)]);
  return payrollChanges(payrollDiff(old, slips), lines, slips.flatMap((s) => s.lines.map((l) => ({ ...l, employeeId: s.employeeId }))), new Map(sales.commissions.map((c) => [c.bookingId, c])), (id) => names.get(id) ?? "?");
}

/** Lập bảng lương nháp của tháng. Gọi trong transaction; tháng đã có bảng (người khác vừa lập) → null */
export async function createDraft(q: Query, month: string, sales: PayrollSales, today: string): Promise<{ id: string; people: number } | null> {
  await lockPayrollBuild(q);
  await fillSaturdays(q, month, today);
  const [pr] = await q<{ id: string }>("INSERT INTO app.hr_payroll (month, norm_days, status, calculated_at) VALUES ($1, $2, 'DRAFT', now()) ON CONFLICT (month) DO NOTHING RETURNING id", [month, normDays(await loadCalendar(q), month)]);
  if (!pr) return null;
  const slips = await buildPayroll(q, month, sales);
  await writePayroll(q, pr.id, slips);
  return { id: pr.id, people: slips.length };
}

/** Giữ bấy nhiêu lần tính lại gần nhất có số đổi */
const KEEP_RUNS = 30;

/** Tính lại bảng nháp, giữ khoản nhập tay, ô đã sửa, hoa hồng đã điều chỉnh; ghi lại số đổi để người rà soát xem. Đã chốt → null. `by` trống = app tự chạy ban đêm */
export async function refreshDraft(q: Query, pr: Pick<Payroll, "id" | "month">, sales: PayrollSales, today: string, by?: string): Promise<PayrollChange[] | null> {
  await lockPayrollBuild(q);
  if ((await lockPayroll(q, pr.id)) !== "DRAFT") return null;
  await fillSaturdays(q, pr.month, today);
  const old = await loadPayslips(q, "WHERE payroll_id = $1", [pr.id]);
  const lines = await list<SavedLine>(q, "SELECT employee_id, kind, booking_id, amount, auto_amount, reason FROM app.hr_payslip_line WHERE payslip_id = ANY($1::uuid[])", [old.map((s) => s.id)]);
  const [{ changes }] = await q<{ changes: PayrollRun[] }>("SELECT changes FROM app.hr_payroll WHERE id = $1", [pr.id]);
  const slips = await buildPayroll(q, pr.month, sales, old);
  const items = payrollPending(old, slips, lines, sales), now = new Date().toISOString();
  await writePayroll(q, pr.id, slips, old);
  await hrUpdate(q, "hr_payroll", pr.id, {
    normDays: normDays(await loadCalendar(q), pr.month), calculatedAt: now, ...(items.length ? { changes: JSON.stringify([{ at: now, by, items }, ...changes].slice(0, KEEP_RUNS)) } : {}),
  });
  return items;
}
