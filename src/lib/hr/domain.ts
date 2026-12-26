/**
 * Nhân sự: nghỉ phép, số dư phép năm, phiếu lương (theo mẫu Payslip của EmoAsia).
 * Hàm thuần — không đọc DB — để test được.
 */
import type { TaxMethod } from "./statutory";

export type ISODate = string;

export const DEPARTMENTS = ["SALES", "MARKETING", "OPERATIONS", "ACCOUNTING", "MANAGEMENT", "OTHER"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const DEPARTMENT_LABEL: Record<Department, string> = {
  SALES: "Sales", MARKETING: "Marketing", OPERATIONS: "Điều hành", ACCOUNTING: "Kế toán", MANAGEMENT: "Quản lý", OTHER: "Khác",
};

export const LEAVE_TYPES = ["ANNUAL", "UNPAID", "SICK", "MATERNITY", "WEDDING", "CHILD_WEDDING", "FUNERAL", "OTHER"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = {
  ANNUAL: "Phép năm", UNPAID: "Không lương", SICK: "Nghỉ ốm", MATERNITY: "Thai sản",
  WEDDING: "Kết hôn", CHILD_WEDDING: "Con kết hôn", FUNERAL: "Tang gia", OTHER: "Việc riêng khác",
};
/** Loại nghỉ công ty không trả lương ngày đó (ốm, thai sản do BHXH chi trả) */
export const UNPAID_TYPES: LeaveType[] = ["UNPAID", "SICK", "MATERNITY"];
/** Việc riêng hưởng nguyên lương — số ngày theo Điều 115 Bộ luật Lao động; "Việc riêng khác" do người duyệt quyết */
export const PERSONAL_TYPES: LeaveType[] = ["WEDDING", "CHILD_WEDDING", "FUNERAL", "OTHER"];
export const LEAVE_LIMIT: Partial<Record<LeaveType, number>> = { WEDDING: 3, CHILD_WEDDING: 1, FUNERAL: 3 };
/** Nhãn đầy đủ khi đứng một mình trong bảng: "Kết hôn (có lương)" */
export const leaveTypeText = (t: LeaveType) => (PERSONAL_TYPES.includes(t) ? `${LEAVE_TYPE_LABEL[t]} (có lương)` : LEAVE_TYPE_LABEL[t]);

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
  /** Ngày làm việc cuối cùng */
  endDate?: ISODate;
  /** Mức hưởng khi thử việc (%) — tới hết ngày probationEnd; sau đó hưởng đủ */
  probationRate: number;
  taxMethod: TaxMethod;
  dependents: number;
  annualLeaveDays: number;
  /** Được thưởng KPI doanh thu (theo booking mình là sales chính) */
  kpiEligible: boolean;
  bankName?: string;
  bankAccount?: string;
  bankHolder?: string;
  note?: string;
}

/** Mức lương áp dụng từ một tháng (bảng `hr_salary`) — cũng là lịch sử lương */
export interface SalaryLevel {
  id: string;
  employeeId: string;
  fromMonth: string;
  baseSalary: number;
  insuranceBase?: number;
  /** Phụ cấp cố định / tháng, trong đó phần không chịu thuế */
  allowance: number;
  allowanceNontax: number;
  note?: string;
  createdById?: string;
  createdAt?: string;
}

/** Mức lương của 1 nhân viên áp dụng cho tháng: mức mới nhất không sau tháng đó; chưa tới mức đầu tiên thì lấy mức đầu tiên */
export function salaryAt(levels: SalaryLevel[], employeeId: string, month: string): SalaryLevel | undefined {
  const mine = levels.filter((l) => l.employeeId === employeeId).sort((a, b) => a.fromMonth.localeCompare(b.fromMonth));
  return mine.filter((l) => l.fromMonth <= month).at(-1) ?? mine[0];
}

/** Còn làm việc tới hết ngày `d` */
export const isEmployed = (e: Pick<Employee, "endDate">, d: ISODate) => !e.endDate || e.endDate >= d;
export const inProbation = (e: Pick<Employee, "probationEnd">, d: ISODate) => !!e.probationEnd && e.probationEnd >= d;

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
  /** Người thay trong lúc nghỉ (tài khoản) */
  handoverToId?: string;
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
  /** CARRY = phép tồn năm trước chuyển sang */
  kind: "MANUAL" | "CARRY";
  createdById?: string;
  createdAt?: string;
}

export interface Holiday { date: ISODate; name: string }
/** Ngày lễ công ty nghỉ (bỏ qua khi tính ngày nghỉ như Chủ nhật; công định mức vẫn tính vì hưởng lương) */
export type Holidays = ReadonlySet<ISODate>;
const NO_HOLIDAY: Holidays = new Set();

const utc = (d: ISODate) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nextDay = (d: ISODate) => iso(new Date(utc(d).getTime() + 86_400_000));
const lastDayOf = (month: string) => iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)));
/** Ngày công: thứ Hai → thứ Bảy (công định mức ~25–27 ngày/tháng) */
export const isWorkday = (d: ISODate) => utc(d).getUTCDay() !== 0;

/** Số ngày công (T2–T7, gồm cả ngày lễ vì hưởng lương) trong khoảng */
export function paidDays(start: ISODate, end: ISODate): number {
  let n = 0;
  for (let d = start; d <= end; d = nextDay(d)) if (isWorkday(d)) n++;
  return n;
}

/** Số ngày phải xin nghỉ trong khoảng (bỏ Chủ nhật, ngày lễ), trừ nửa ngày đầu / cuối nếu có */
export function workingDays(start: ISODate, end: ISODate, startHalf = false, endHalf = false, holidays: Holidays = NO_HOLIDAY): number {
  if (end < start) return 0;
  const off = (d: ISODate) => !isWorkday(d) || holidays.has(d);
  let n = 0;
  for (let d = start; d <= end; d = nextDay(d)) if (!off(d)) n++;
  if (start === end) return n > 0 && (startHalf || endHalf) ? 0.5 : n; // 1 ngày: tick ô nào cũng là nửa ngày
  if (startHalf && !off(start)) n -= 0.5;
  if (endHalf && !off(end)) n -= 0.5;
  return Math.max(0, n);
}

/** Ngày lễ rơi vào ngày làm việc trong khoảng */
export const holidaysIn = (start: ISODate, end: ISODate, holidays: Holidays) => [...holidays].filter((d) => d >= start && d <= end && isWorkday(d)).length;

/** Công định mức của tháng: số ngày thứ Hai → thứ Bảy */
export const normDays = (month: string): number => paidDays(`${month}-01`, lastDayOf(month));

type LeaveRange = Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">;
type LeaveSpan = LeaveRange & Pick<Leave, "days">;

/** Số ngày của đơn tính từ đầu đơn đến hết ngày `d` */
function leaveDaysUpTo(l: LeaveSpan, d: ISODate, holidays: Holidays): number {
  if (d < l.startDate) return 0;
  if (d >= l.endDate) return l.days;
  const full = workingDays(l.startDate, l.endDate, l.startHalf, l.endHalf, holidays);
  // Số ngày lưu trên đơn có thể khác cách tính (đơn cũ sửa tay ngày lễ) → chia theo tỉ lệ
  return full > 0 ? Math.round(((l.days * workingDays(l.startDate, d, l.startHalf, false, holidays)) / full) * 2) / 2 : 0;
}

/** Phần ngày nghỉ rơi vào [first, last]. Tính bằng hiệu hai số cộng dồn để tổng các tháng luôn đúng bằng số ngày trên đơn */
export const leaveDaysBetween = (l: LeaveSpan, first: ISODate, last: ISODate, holidays: Holidays = NO_HOLIDAY) =>
  last < first ? 0 : leaveDaysUpTo(l, last, holidays) - leaveDaysUpTo(l, iso(new Date(utc(first).getTime() - 86_400_000)), holidays);

/** Phần ngày nghỉ của 1 đơn rơi vào 1 tháng (đơn kéo qua 2 tháng thì chia theo ngày công) */
export const leaveDaysInMonth = (l: LeaveSpan, month: string, holidays?: Holidays) => leaveDaysBetween(l, `${month}-01`, lastDayOf(month), holidays);

/** Phần ngày nghỉ rơi vào 1 năm (đơn vắt qua năm mới: mỗi năm trừ phép của năm đó) */
export const leaveDaysInYear = (l: LeaveSpan, year: number, holidays?: Holidays) => leaveDaysBetween(l, `${year}-01-01`, `${year}-12-31`, holidays);

/** Hai đơn trùng giờ nghỉ, xét theo buổi: nghỉ sáng và nghỉ chiều cùng ngày không trùng */
export function leavesOverlap(a: LeaveRange, b: LeaveRange): boolean {
  const from = (l: LeaveRange) => `${l.startDate}${l.startHalf ? "C" : "A"}`; // A = sáng, C = chiều
  const to = (l: LeaveRange) => `${l.endDate}${l.endHalf && !(l.startHalf && l.startDate === l.endDate) ? "A" : "C"}`;
  return from(a) <= to(b) && from(b) <= to(a);
}

/** Phép thâm niên: cứ đủ 5 năm làm việc cộng 1 ngày / năm (Điều 114 Bộ luật Lao động) */
export function seniorityDays(startDate: ISODate | undefined, asOf: ISODate): number {
  if (!startDate || startDate > asOf) return 0;
  const years = Number(asOf.slice(0, 4)) - Number(startDate.slice(0, 4)) - (asOf.slice(5) < startDate.slice(5) ? 1 : 0);
  return Math.floor(years / 5);
}

/** Tài khoản chọn được ở hồ sơ: đang hoạt động + tài khoản đã khoá nhưng đang gắn hồ sơ (thiếu thì lưu hồ sơ sẽ gỡ mất liên kết) */
export const accountOptions = <U extends { id: string; active: boolean }>(users: U[], employees: Pick<Employee, "userId">[]) =>
  users.filter((u) => u.active || employees.some((e) => e.userId === u.id));

/**
 * Số dư phép năm tại ngày `asOf`: phép được hưởng cộng dồn theo tháng (12 ngày/năm → 1 ngày/tháng làm việc) + thâm niên
 * + điều chỉnh (phép tồn năm trước…) − phép năm đã duyệt trong năm. Đã nghỉ việc: ngừng cộng từ ngày nghỉ.
 */
export function leaveBalance(e: Pick<Employee, "id" | "startDate" | "endDate" | "annualLeaveDays">, leaves: Leave[], adjustments: LeaveAdjustment[], asOf: ISODate, holidays?: Holidays) {
  const year = Number(asOf.slice(0, 4));
  const from = e.startDate && e.startDate > `${year}-01-01` ? e.startDate : `${year}-01-01`;
  const half = (v: number) => Math.max(0, Math.round(v * 2) / 2);
  /** Phép được hưởng từ đầu năm (hoặc ngày vào làm) tới hết ngày `d` */
  const earned = (d: ISODate) => {
    const to = e.endDate && e.endDate < d ? e.endDate : d;
    if (from > to) return 0;
    const months = Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1 - (Number(from.slice(8, 10)) > 15 ? 1 : 0);
    return half((e.annualLeaveDays * Math.max(0, months)) / 12) + seniorityDays(e.startDate, to);
  };
  const accrued = earned(asOf);
  const entitlement = earned(`${year}-12-31`);
  const adjust = adjustments.filter((a) => a.employeeId === e.id && a.year === year).reduce((t, a) => t + a.days, 0);
  const sum = (st: LeaveStatus) => leaves.filter((l) => l.employeeId === e.id && l.type === "ANNUAL" && l.status === st).reduce((t, l) => t + leaveDaysInYear(l, year, holidays), 0);
  const used = sum("APPROVED");
  return { year, accrued, entitlement, adjust, used, pending: sum("PENDING"), available: accrued + adjust - used, yearEnd: entitlement + adjust - used };
}
