import { fmtDate } from "@/lib/domain/dates";
import { isEmployed, leaveBalance, type Employee, type Leave, type LeaveAdjustment, type LeaveStatus } from "@/lib/hr/domain";
import type { LeavePerson } from "./hr-client";

export const LEAVE_TONE: Record<LeaveStatus, "amber" | "green" | "red" | "gray"> = { PENDING: "amber", APPROVED: "green", REJECTED: "red", CANCELLED: "gray" };

/** Số ngày kiểu Việt: 1,5 */
export const dayNum = (n: number) => String(n).replace(".", ",");

/** "08/12/2026 (chiều) → 09/12/2026" */
export function leavePeriod(l: Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">) {
  const s = `${fmtDate(l.startDate)}${l.startHalf ? " (chiều)" : ""}`;
  if (l.endDate === l.startDate) return l.endHalf && !l.startHalf ? `${s} (sáng)` : s;
  return `${s} → ${fmtDate(l.endDate)}${l.endHalf ? " (sáng)" : ""}`;
}

/** Phép năm còn xin được (đã trừ đơn chờ duyệt) — ô gợi ý trong form xin nghỉ */
export function leavePerson(e: Employee, h: { leaves: Leave[]; adjustments: LeaveAdjustment[]; holidaySet: ReadonlySet<string> }, today: string): LeavePerson {
  const b = leaveBalance(e, h.leaves, h.adjustments, today, h.holidaySet);
  return { id: e.id, userId: e.userId, fullName: e.fullName, left: b.yearEnd - b.pending };
}

/** Người thay được khi nghỉ: nhân viên đang làm có tài khoản */
export const standIns = (employees: Employee[], today: string) => employees.flatMap((e) => (e.userId && isEmployed(e, today) ? [{ userId: e.userId, fullName: e.fullName }] : []));
