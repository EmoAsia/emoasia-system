import { diffDays, fmtDate } from "./dates";
import type { ISODate, RequestStatus } from "./types";

/** Phần request cần cho danh sách Requests: việc tiếp + nhóm theo hạn */
export interface RequestDueInput {
  status: RequestStatus;
  receivedAt: ISODate;
  /** "" = chưa hẹn */
  nextFollowUpAt: ISODate | "";
  followUps: number;
  /** "NONE" | "DRAFT" | "SENT" | … (QuoteState) */
  quoteState: string;
}

export const isOpenRequest = (r: { status: RequestStatus }) => r.status !== "WON" && r.status !== "LOST";

/**
 * Request chốt được = đã chốt và booking không huỷ. Trong DB request vẫn giữ WON khi booking huỷ (để khôi phục booking vẫn đúng),
 * nên số liệu chốt phải qua `markCancelled` (gắn cờ theo booking) + `isWon`, không so thẳng status.
 */
export interface WonInput { status: string; bookingCancelled?: boolean }
export const isWon = (r: WonInput) => r.status === "WON" && !r.bookingCancelled;
export function markCancelled<R extends { bookingId?: string }>(requests: R[], bookings: { id: string; status: string }[]): (R & { bookingCancelled?: boolean })[] {
  const off = new Set(bookings.filter((b) => b.status === "CANCELLED").map((b) => b.id));
  return requests.map((r) => (r.bookingId && off.has(r.bookingId) ? { ...r, bookingCancelled: true } : r));
}

export type NextActionTone = "red" | "amber";
export interface NextAction {
  label: string;
  due: string;
  tone?: NextActionTone;
}

const dm = (d: string) => fmtDate(d).slice(0, 5);

/** Việc tiếp của request còn mở: việc gì + hạn (đỏ quá hạn, vàng hôm nay / chưa hẹn) */
export function nextAction(r: RequestDueInput, today: ISODate): NextAction | null {
  if (!isOpenRequest(r)) return null;
  const label =
    r.status === "NEW" ? "Liên hệ"
    : r.status === "CONTACTED" ? (r.quoteState === "NONE" ? "Soạn báo giá" : r.quoteState === "DRAFT" ? "Gửi báo giá" : "Follow-up")
    : `Follow-up lần ${r.followUps + 1}`;
  if (r.nextFollowUpAt) {
    const n = diffDays(r.nextFollowUpAt, today);
    if (n > 0) return { label, due: `quá ${n} ngày`, tone: "red" };
    if (n === 0) return { label, due: "hôm nay", tone: "amber" };
    return { label, due: dm(r.nextFollowUpAt) };
  }
  if (r.status === "NEW") {
    const n = diffDays(r.receivedAt, today);
    return n > 0 ? { label, due: `nhận ${n} ngày trước`, tone: "red" } : { label, due: "nhận hôm nay", tone: "amber" };
  }
  return { label, due: "chưa hẹn", tone: "amber" };
}

/** Nhóm dòng theo hạn việc tiếp (chỉ request còn mở) — theo thứ tự hiện */
export const DUE_GROUPS = ["OVERDUE", "TODAY", "UNSCHEDULED", "UPCOMING"] as const;
export type DueGroup = (typeof DUE_GROUPS)[number];
export const DUE_GROUP_LABEL: Record<DueGroup, string> = {
  OVERDUE: "Quá hạn",
  TODAY: "Hôm nay",
  UNSCHEDULED: "Chưa hẹn",
  UPCOMING: "Sắp tới",
};

/** Request mới chưa liên hệ tính theo ngày nhận: nhận trước hôm nay = quá hạn */
export function dueGroup(r: RequestDueInput, today: ISODate): DueGroup | null {
  if (!isOpenRequest(r)) return null;
  if (r.nextFollowUpAt) return r.nextFollowUpAt < today ? "OVERDUE" : r.nextFollowUpAt === today ? "TODAY" : "UPCOMING";
  if (r.status === "NEW") return r.receivedAt < today ? "OVERDUE" : "TODAY";
  return "UNSCHEDULED";
}

/** Cột của view Board ở Requests = trạng thái request; Không chốt không có cột (xem ở List › Mất) */
export const REQUEST_BOARD_COLUMNS = ["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP", "WON"] as const satisfies readonly RequestStatus[];
export type RequestBoardColumn = (typeof REQUEST_BOARD_COLUMNS)[number];
