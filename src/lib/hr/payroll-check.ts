/** Danh sách Cần xem của bảng lương nháp (hàm thuần): chỉ nhắc, không chặn chốt */
import { fmtMonth } from "../domain/dates";
import { inProbation, isEmployed, salaryAt, type Employee, type ISODate, type Leave, type SalaryLevel } from "./domain";
import { openTours, type CommissionInput, type Payslip, type PayslipDiff } from "./payroll";
import { statutoryAt } from "./statutory";

export interface PayrollWarning { text: string; href?: string }

const names = (xs: { fullName: string }[]) => `${xs.slice(0, 5).map((x) => x.fullName).join(", ")}${xs.length > 5 ? ` và ${xs.length - 5} người khác` : ""}`;

export function payrollWarnings(i: {
  month: string; startMonth: string; today: ISODate; slips: Payslip[]; diff: PayslipDiff[]; employees: Employee[]; salaries: SalaryLevel[]; leaves: Leave[]; commissions: CommissionInput[]; userName: (id: string) => string;
  /** Hoa hồng đã điều chỉnh mà lần tính này không dùng: tour đang mở lại, đổi sales */
  idleAdjusts?: string[];
}): PayrollWarning[] {
  const { month } = i;
  const first = `${month}-01`, last = `${month}-31`;
  const out: PayrollWarning[] = [];
  const add = (hit: unknown, text: string, href?: string) => { if (hit) out.push({ text, href }); };
  const emp = new Map(i.employees.map((e) => [e.id, e]));

  add(i.today.slice(0, 7) <= month, `Chưa hết tháng ${fmtMonth(month)}: ngày nghỉ, hoa hồng, KPI còn đổi, tính lại trước khi chốt`);
  add(i.diff.length, `Số liệu đã đổi từ lần tính trước: ${names(i.diff)}. Bấm Tính lại`);

  const waiting = i.leaves.filter((l) => l.status === "PENDING" && l.startDate <= last && l.endDate >= first);
  add(waiting.length, `Đơn nghỉ chờ duyệt: ${names([...new Set(waiting.map((l) => l.employeeId))].flatMap((id) => emp.get(id) ?? []))}`, `/hr/leaves?m=${month}`);

  const { open, unsettled } = openTours(i.commissions, i.startMonth, month);
  add(open.length, `${open.length} tour chưa Hoàn tất, hoa hồng dồn sang kỳ sau`, "#tours");
  add(unsettled.length, `${unsettled.length} tour chưa quyết toán, hoa hồng còn có thể đổi`, "#tours");
  add(i.idleAdjusts?.length, `Điều chỉnh hoa hồng chưa áp dụng, tour đang mở lại hoặc đã đổi sales: ${i.idleAdjusts?.join(", ")}`, "#tours");

  const accounts = new Set(i.employees.map((e) => e.userId));
  const missing = new Set(i.commissions.filter((c) => c.state === "FINAL" && c.month === month).flatMap((c) => [c.main, c.support].filter((p) => p && p.amount > 0 && !accounts.has(p.userId)).map((p) => p!.userId)));
  add(missing.size, `Có hoa hồng nhưng chưa có hồ sơ nhân viên: ${[...missing].map(i.userName).join(", ")}`, "/hr/employees");

  const working = i.employees.filter((e) => i.slips.some((s) => s.employeeId === e.id) && isEmployed(e, last));
  const level = (e: Employee) => salaryAt(i.salaries, e.id, month);
  const noInsurance = working.filter((e) => e.taxMethod === "PROGRESSIVE" && !inProbation(e, last) && !level(e)?.insuranceBase);
  add(noInsurance.length, `Hết thử việc, chưa có lương đóng bảo hiểm: ${names(noInsurance)}`, "/hr/employees");
  const floor = statutoryAt(month).regionMinWage;
  const low = working.filter((e) => { const b = level(e)?.insuranceBase; return !!b && b < floor; });
  add(low.length, `Lương đóng bảo hiểm dưới lương tối thiểu vùng ${floor.toLocaleString("vi-VN")}: ${names(low)}`, "/hr/employees");

  const minus = i.slips.filter((s) => s.net < 0);
  add(minus.length, `Thực lĩnh âm, không chuyển khoản và không tự trừ sang kỳ sau: ${names(minus)}`);
  const noBank = i.slips.filter((s) => s.net > 0 && !emp.get(s.employeeId)?.bankAccount);
  add(noBank.length, `Thiếu số tài khoản: ${names(noBank)}`, "/hr/employees");
  return out;
}
