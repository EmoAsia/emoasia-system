import type { ISODate, RequestStatus } from "./types";

/** Tình trạng lịch follow-up của một request (bộ lọc ở Requests) */
export type FollowUpState = "OVERDUE" | "TODAY" | "SCHEDULED" | "UNSCHEDULED" | "NEW" | "CLOSED";

export const FOLLOW_UP_STATE_LABEL: Record<Exclude<FollowUpState, "NEW" | "CLOSED">, string> = {
  OVERDUE: "Quá hạn",
  TODAY: "Hôm nay",
  SCHEDULED: "Đã hẹn",
  UNSCHEDULED: "Chưa đặt lịch",
};

/**
 * Đã chốt / mất → CLOSED. Chưa có hẹn: request mới (chưa liên hệ, đã có việc "Lead mới" ở Hôm nay) → NEW,
 * còn lại → UNSCHEDULED (đã làm việc / báo giá mà không hẹn follow-up tiếp).
 */
export function followUpState(r: { status: RequestStatus; nextFollowUpAt?: ISODate | "" }, today: ISODate): FollowUpState {
  if (r.status === "WON" || r.status === "LOST") return "CLOSED";
  if (!r.nextFollowUpAt) return r.status === "NEW" ? "NEW" : "UNSCHEDULED";
  if (r.nextFollowUpAt < today) return "OVERDUE";
  return r.nextFollowUpAt === today ? "TODAY" : "SCHEDULED";
}

/** Nhóm số lần follow-up đã ghi */
export type FollowUpCountBucket = "0" | "1-2" | "3+";

export const FOLLOW_UP_COUNT_LABEL: Record<FollowUpCountBucket, string> = { "0": "Chưa FL lần nào", "1-2": "1–2 lần", "3+": "Từ 3 lần" };

export const followUpCountBucket = (n: number): FollowUpCountBucket => (n <= 0 ? "0" : n <= 2 ? "1-2" : "3+");
