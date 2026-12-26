/** Nhân sự: hồ sơ, mức lương, đơn nghỉ. Lịch làm việc ở calendar.ts, phép năm ở leave.ts, bảng lương ở payroll.ts */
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
  /** Được thưởng KPI doanh thu (theo booking mình là sales chính) */
  kpiEligible: boolean;
  bankName?: string;
  /** Đã có số tài khoản. Số đọc riêng ở private.ts, không gửi kèm hồ sơ xuống màn hình */
  hasBank?: boolean;
  bankHolder?: string;
  /** Quản lý trực tiếp */
  managerId?: string;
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
  /** Phụ cấp gồm những gì (ghi vào hợp đồng) */
  allowanceNote?: string;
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
  /** Đơn xin quá số phép được tách phần không lương: các phần cùng `groupId`, duyệt / huỷ cùng lúc */
  groupId?: string;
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
  /** Phép của năm nào: phép năm cũ chuyển sang năm sau rồi hết hạn */
  year: number;
  days: number;
  note?: string;
  createdById?: string;
  createdAt?: string;
}

/** Khoảng nghỉ: `startHalf` = bắt đầu từ buổi chiều, `endHalf` = kết thúc buổi sáng */
export type LeaveRange = Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">;

/** Hai đơn trùng giờ nghỉ, xét theo buổi: nghỉ sáng và nghỉ chiều cùng ngày không trùng */
export function leavesOverlap(a: LeaveRange, b: LeaveRange): boolean {
  const from = (l: LeaveRange) => `${l.startDate}${l.startHalf ? "C" : "A"}`; // A = sáng, C = chiều
  const to = (l: LeaveRange) => `${l.endDate}${l.endHalf && !(l.startHalf && l.startDate === l.endDate) ? "A" : "C"}`;
  return from(a) <= to(b) && from(b) <= to(a);
}

/** Tài khoản chọn được ở hồ sơ: đang hoạt động + tài khoản đã khoá nhưng đang gắn hồ sơ (thiếu thì lưu hồ sơ sẽ gỡ mất liên kết) */
export const accountOptions = <U extends { id: string; active: boolean }>(users: U[], employees: Pick<Employee, "userId">[]) =>
  users.filter((u) => u.active || employees.some((e) => e.userId === u.id));
