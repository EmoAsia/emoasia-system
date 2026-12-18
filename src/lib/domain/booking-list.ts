import { diffDays } from "./dates";
import type { BookingStatus, ISODate } from "./types";

/** Nhóm dòng danh sách Bookings theo thời gian đi — theo thứ tự hiện */
export const TIME_GROUPS = ["ONGOING", "WEEK", "MONTH", "LATER", "ENDED", "CANCELLED"] as const;
export type TimeGroup = (typeof TIME_GROUPS)[number];
export const TIME_GROUP_LABEL: Record<TimeGroup, string> = {
  ONGOING: "Đang đi",
  WEEK: "7 ngày tới",
  MONTH: "30 ngày tới",
  LATER: "Sau đó",
  ENDED: "Đã kết thúc",
  CANCELLED: "Huỷ",
};

export function timeGroup(r: { status: BookingStatus; startDate: ISODate; endDate: ISODate }, today: ISODate): TimeGroup {
  if (r.status === "CANCELLED") return "CANCELLED";
  if (r.endDate < today) return "ENDED";
  if (r.startDate <= today) return "ONGOING";
  const until = diffDays(today, r.startDate);
  return until <= 7 ? "WEEK" : until <= 30 ? "MONTH" : "LATER";
}
