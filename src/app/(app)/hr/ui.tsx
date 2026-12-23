import { fmtDate } from "@/lib/domain/dates";
import type { Leave, LeaveStatus } from "@/lib/hr/domain";

export const LEAVE_TONE: Record<LeaveStatus, "amber" | "green" | "red" | "gray"> = { PENDING: "amber", APPROVED: "green", REJECTED: "red", CANCELLED: "gray" };

/** "08/12/2026 (chiều) → 09/12/2026" */
export function leavePeriod(l: Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">) {
  const s = `${fmtDate(l.startDate)}${l.startHalf ? " (chiều)" : ""}`;
  if (l.endDate === l.startDate) return l.endHalf && !l.startHalf ? `${s} (sáng)` : s;
  return `${s} → ${fmtDate(l.endDate)}${l.endHalf ? " (sáng)" : ""}`;
}
