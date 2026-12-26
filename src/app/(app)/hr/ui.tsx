import { fmtDate } from "@/lib/domain/dates";
import { canPickSaturdays, hasChoice, satKey, saturdayPlan, type WorkCalendar } from "@/lib/hr/calendar";
import { LEAVE_TYPES, LEAVE_TYPE_LABEL, isEmployed, leaveTypeText, type Employee, type Leave, type LeaveAdjustment, type LeaveStatus } from "@/lib/hr/domain";
import { bookOf } from "@/lib/hr/leave";
import type { SaturdayRow } from "@/lib/hr/repo";
import type { LeavePerson } from "./hr-client";
import type { SaturdayPerson } from "./saturday-table";

export const LEAVE_TONE: Record<LeaveStatus, "amber" | "green" | "red" | "gray"> = { PENDING: "amber", APPROVED: "green", REJECTED: "red", CANCELLED: "gray" };

/** Số ngày kiểu Việt: 1,5 */
export const dayNum = (n: number) => String(n).replace(".", ",");

/** "08/12/2026 (chiều) → 09/12/2026" */
export function leavePeriod(l: Pick<Leave, "startDate" | "endDate" | "startHalf" | "endHalf">) {
  const s = `${fmtDate(l.startDate)}${l.startHalf ? " (chiều)" : ""}`;
  if (l.endDate === l.startDate) return l.endHalf && !l.startHalf ? `${s} (sáng)` : s;
  return `${s} → ${fmtDate(l.endDate)}${l.endHalf ? " (sáng)" : ""}`;
}

export const leavePerson = (e: Employee, h: { leaves: Leave[]; adjustments: LeaveAdjustment[] }): LeavePerson => ({ id: e.id, userId: e.userId, fullName: e.fullName, book: bookOf(e, h.leaves, h.adjustments) });

/** Lịch chỉ gồm thứ 7 của một người — form của nhân viên không nhận lịch của người khác */
export const ownCalendar = (cal: WorkCalendar, employeeId: string): WorkCalendar => ({ ...cal, saturdays: Object.fromEntries(Object.entries(cal.saturdays).filter(([k]) => k.startsWith(satKey(employeeId, "")))) });

export interface WholeLeave extends Leave { ids: string[]; typeText: string }
/** Đơn tách phần không lương là nhiều dòng cùng `groupId`: gộp lại thành một đơn để xem, duyệt, huỷ. Phần đã huỷ riêng (lịch đổi) đứng riêng */
export function wholeLeaves(leaves: Leave[]): WholeLeave[] {
  const groups = new Map<string, Leave[]>();
  for (const l of leaves) { const k = l.groupId ? `${l.groupId}|${l.status}` : l.id; groups.set(k, [...(groups.get(k) ?? []), l]); }
  return [...groups.values()].map((g) => {
    const parts = [...g].sort((a, b) => a.startDate.localeCompare(b.startDate) || Number(a.startHalf) - Number(b.startHalf)), last = parts.at(-1)!;
    return {
      ...parts[0], endDate: last.endDate, endHalf: last.endHalf, days: parts.reduce((t, p) => t + p.days, 0), ids: parts.map((p) => p.id),
      typeText: parts.length > 1 ? LEAVE_TYPES.flatMap((t) => { const n = parts.filter((p) => p.type === t).reduce((s, p) => s + p.days, 0); return n ? [`${LEAVE_TYPE_LABEL[t]} ${dayNum(n)}`] : []; }).join(" + ") : leaveTypeText(parts[0].type),
    };
  });
}

/** Dòng của một người trong lưới thứ 7. `can`: SELF = tự đăng ký, NEXT = trưởng phòng (thứ 7 chưa tới), ALL = Quản lý; bảng lương đã chốt thì chỉ xem */
export function saturdayPerson(cal: WorkCalendar, e: Employee, month: string, h: { leaves: Leave[]; saturdays: SaturdayRow[]; today: string; closed: boolean }, can?: "SELF" | "NEXT" | "ALL"): SaturdayPerson {
  const p = saturdayPlan(cal, e, month), choice = hasChoice(p);
  const open = !choice || h.closed ? [] : can === "ALL" || (can === "SELF" && canPickSaturdays(cal.settings, month, h.today, !!p.picked)) ? p.dates : can === "NEXT" ? p.dates.filter((d) => d > h.today) : [];
  const away = h.leaves.filter((l) => l.employeeId === e.id && (l.status === "APPROVED" || l.status === "PENDING"));
  return {
    id: e.id, name: e.fullName, dates: p.dates, need: p.need, picked: p.picked ?? null, editable: open,
    auto: choice && h.saturdays.some((s) => s.employeeId === e.id && s.month === month && s.source === "AUTO"),
    leave: p.dates.filter((d) => away.some((l) => l.startDate <= d && l.endDate >= d)),
  };
}

/** Người thay được khi nghỉ: nhân viên đang làm có tài khoản */
export const standIns = (employees: Employee[], today: string) => employees.flatMap((e) => (e.userId && isEmployed(e, today) ? [{ userId: e.userId, fullName: e.fullName }] : []));
