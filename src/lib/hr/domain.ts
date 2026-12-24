/**
 * Nhân sự: nghỉ phép, số dư phép năm, phiếu lương (theo mẫu Payslip của EmoAsia).
 * Hàm thuần — không đọc DB — để test được.
 */
export type ISODate = string;

export const DEPARTMENTS = ["SALES", "MARKETING", "OPERATIONS", "ACCOUNTING", "MANAGEMENT", "OTHER"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const DEPARTMENT_LABEL: Record<Department, string> = {
  SALES: "Sales", MARKETING: "Marketing", OPERATIONS: "Điều hành", ACCOUNTING: "Kế toán", MANAGEMENT: "Quản lý", OTHER: "Khác",
};

export const LEAVE_TYPES = ["ANNUAL", "SICK", "UNPAID", "OTHER"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = {
  ANNUAL: "Phép năm", SICK: "Nghỉ ốm", UNPAID: "Không lương", OTHER: "Việc riêng có lương",
};
/** Loại nghỉ bị trừ lương công ty (nghỉ ốm do BHXH chi trả nên công ty không trả lương ngày đó) */
export const UNPAID_TYPES: LeaveType[] = ["UNPAID", "SICK"];

export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = { PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Từ chối", CANCELLED: "Đã huỷ" };

export interface Employee {
  id: string;
  userId?: string;
  fullName: string;
  email?: string;
  department: Department;
  title?: string;
  grade?: string;
  startDate?: ISODate;
  probationEnd?: ISODate;
  baseSalary: number;
  salaryRate: number;
  insuranceBase?: number;
  dependents: number;
  annualLeaveDays: number;
  /** Được thưởng KPI doanh thu (theo booking mình là sales chính) */
  kpiEligible: boolean;
  bankAccount?: string;
  note?: string;
  active: boolean;
}

export interface Leave {
  id: string;
  employeeId: string;
  type: LeaveType;
  startDate: ISODate;
  endDate: ISODate;
  startHalf: boolean;
  endHalf: boolean;
  days: number;
  reason?: string;
  handover?: string;
  status: LeaveStatus;
  approverId?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}

export interface LeaveAdjustment {
  id: string;
  employeeId: string;
  year: number;
  days: number;
  note?: string;
}

const utc = (d: ISODate) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nextDay = (d: ISODate) => iso(new Date(utc(d).getTime() + 86_400_000));
/** Ngày làm việc: thứ Hai → thứ Bảy (công định mức ~25–26 ngày/tháng) */
export const isWorkday = (d: ISODate) => utc(d).getUTCDay() !== 0;

/** Số ngày công nghỉ trong khoảng (bỏ Chủ nhật), trừ nửa ngày đầu / cuối nếu có */
export function workingDays(start: ISODate, end: ISODate, startHalf = false, endHalf = false): number {
  if (end < start) return 0;
  let n = 0;
  for (let d = start; d <= end; d = nextDay(d)) if (isWorkday(d)) n++;
  if (start === end) return n > 0 && (startHalf || endHalf) ? 0.5 : n; // 1 ngày: tick ô nào cũng là nửa ngày
  if (startHalf && isWorkday(start)) n -= 0.5;
  if (endHalf && isWorkday(end)) n -= 0.5;
  return Math.max(0, n);
}

/** Công định mức của tháng: số ngày thứ Hai → thứ Bảy */
export function normDays(month: string): number {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let d = 1; d <= last; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 0) n++;
  return n;
}

type LeaveRange = Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">;
type LeaveSpan = LeaveRange & Pick<Leave, "days">;

/** Số ngày của đơn tính từ đầu đơn đến hết ngày `d` */
function leaveDaysUpTo(l: LeaveSpan, d: ISODate): number {
  if (d < l.startDate) return 0;
  if (d >= l.endDate) return l.days;
  const full = workingDays(l.startDate, l.endDate, l.startHalf, l.endHalf);
  // Số ngày đã nhập tay trên đơn có thể khác cách tính (vd. ngày lễ) → chia theo tỉ lệ
  return full > 0 ? Math.round(((l.days * workingDays(l.startDate, d, l.startHalf)) / full) * 2) / 2 : 0;
}

/** Phần ngày nghỉ rơi vào [first, last]. Tính bằng hiệu hai số cộng dồn để tổng các tháng luôn đúng bằng số ngày trên đơn */
const leaveDaysBetween = (l: LeaveSpan, first: ISODate, last: ISODate) => leaveDaysUpTo(l, last) - leaveDaysUpTo(l, iso(new Date(utc(first).getTime() - 86_400_000)));

/** Phần ngày nghỉ của 1 đơn rơi vào 1 tháng (đơn kéo qua 2 tháng thì chia theo ngày công) */
export function leaveDaysInMonth(l: LeaveSpan, month: string): number {
  const [y, m] = month.split("-").map(Number);
  return leaveDaysBetween(l, `${month}-01`, iso(new Date(Date.UTC(y, m, 0))));
}

/** Phần ngày nghỉ rơi vào 1 năm (đơn vắt qua năm mới: mỗi năm trừ phép của năm đó) */
export const leaveDaysInYear = (l: LeaveSpan, year: number) => leaveDaysBetween(l, `${year}-01-01`, `${year}-12-31`);

/** Hai đơn trùng giờ nghỉ, xét theo buổi: nghỉ sáng và nghỉ chiều cùng ngày không trùng */
export function leavesOverlap(a: LeaveRange, b: LeaveRange): boolean {
  const from = (l: LeaveRange) => `${l.startDate}${l.startHalf ? "C" : "A"}`; // A = sáng, C = chiều
  const to = (l: LeaveRange) => `${l.endDate}${l.endHalf && !(l.startHalf && l.startDate === l.endDate) ? "A" : "C"}`;
  return from(a) <= to(b) && from(b) <= to(a);
}

/** Tài khoản chọn được ở hồ sơ: đang hoạt động + tài khoản đã khoá nhưng đang gắn hồ sơ (thiếu thì lưu hồ sơ sẽ gỡ mất liên kết) */
export const accountOptions = <U extends { id: string; active: boolean }>(users: U[], employees: Pick<Employee, "userId">[]) =>
  users.filter((u) => u.active || employees.some((e) => e.userId === u.id));

/**
 * Số dư phép năm tại ngày `asOf`: phép được hưởng cộng dồn theo tháng (12 ngày/năm → 1 ngày/tháng làm việc),
 * + điều chỉnh (phép tồn năm trước…), − phép năm đã duyệt trong năm.
 */
export function leaveBalance(e: Pick<Employee, "id" | "startDate" | "annualLeaveDays">, leaves: Leave[], adjustments: LeaveAdjustment[], asOf: ISODate) {
  const year = Number(asOf.slice(0, 4));
  const from = e.startDate && e.startDate > `${year}-01-01` ? e.startDate : `${year}-01-01`;
  const monthsWorked = from > asOf ? 0 : (Number(asOf.slice(5, 7)) - Number(from.slice(5, 7)) + 1) - (Number(from.slice(8, 10)) > 15 ? 1 : 0);
  const accrued = Math.max(0, Math.round(((e.annualLeaveDays * monthsWorked) / 12) * 2) / 2);
  const fullYearMonths = from > `${year}-12-31` ? 0 : 12 - (Number(from.slice(5, 7)) - 1) - (Number(from.slice(8, 10)) > 15 ? 1 : 0);
  const entitlement = Math.max(0, Math.round(((e.annualLeaveDays * Math.max(0, fullYearMonths)) / 12) * 2) / 2);
  const adjust = adjustments.filter((a) => a.employeeId === e.id && a.year === year).reduce((t, a) => t + a.days, 0);
  const used = leaves.filter((l) => l.employeeId === e.id && l.type === "ANNUAL" && l.status === "APPROVED").reduce((t, l) => t + leaveDaysInYear(l, year), 0);
  const pending = leaves.filter((l) => l.employeeId === e.id && l.type === "ANNUAL" && l.status === "PENDING").reduce((t, l) => t + leaveDaysInYear(l, year), 0);
  return { year, accrued, entitlement, adjust, used, pending, available: accrued + adjust - used, yearEnd: entitlement + adjust - used };
}

export const INSURANCE_RATE = 10.5; // % người lao động đóng (BHXH 8 + BHYT 1.5 + BHTN 1)
/** % công ty đóng trên lương đóng BH: BHXH 17,5 (gồm TNLĐ-BNN 0,5) + BHYT 3 + BHTN 1. Chưa gồm kinh phí công đoàn 2%. */
export const EMPLOYER_INSURANCE_RATE = 21.5;

export interface PayslipInput {
  baseSalary: number;
  salaryRate: number;
  normDays: number;
  unpaidDays: number;
  insuranceBase?: number | null;
  allowance?: number;
  kpiBonus?: number;
  commission?: number;
  socialReview?: number;
  yearEndBonus?: number;
  otherTaxable?: number;
  otherNontaxable?: number;
  pit?: number;
}

/** Tính phiếu lương: Lương thực tế = Lương cơ bản × Mức hưởng × (công định mức − ngày nghỉ trừ lương) / công định mức */
export function computePayslip(i: PayslipInput) {
  const actualDays = Math.max(0, i.normDays - i.unpaidDays);
  const actualPay = i.normDays > 0 ? Math.round((i.baseSalary * (i.salaryRate / 100) * actualDays) / i.normDays) : 0;
  const n = (v?: number) => Math.round(v ?? 0);
  const gross = actualPay + n(i.allowance) + n(i.kpiBonus) + n(i.commission) + n(i.socialReview) + n(i.yearEndBonus) + n(i.otherTaxable) + n(i.otherNontaxable);
  const insurance = i.insuranceBase ? Math.round((i.insuranceBase * INSURANCE_RATE) / 100) : 0;
  // Phần công ty đóng: chi phí công ty, không trừ vào lương
  const employerInsurance = i.insuranceBase ? Math.round((i.insuranceBase * EMPLOYER_INSURANCE_RATE) / 100) : 0;
  const totalDeductions = insurance + n(i.pit);
  return { actualDays, actualPay, gross, insurance, employerInsurance, totalDeductions, net: gross - totalDeductions };
}
