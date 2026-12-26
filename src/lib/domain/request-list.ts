import { addDays, diffDays, fmtDate, followUpAfterQuote } from "./dates";
import type { LostCode } from "./lost";
import type { ISODate, RequestStatus } from "./types";

/** Phần request cần cho danh sách Requests: việc tiếp + nhóm theo hạn */
export interface RequestDueInput {
  status: RequestStatus;
  receivedAt: ISODate;
  /** "" = chưa hẹn */
  nextFollowUpAt: ISODate | "";
  followUps: number;
  /** "NONE" | "DRAFT" | "SENT" | … (QuoteState); "HIDDEN" = người xem không thấy báo giá (Marketing) / module báo giá tắt */
  quoteState: string;
  /** Đã báo giá cho khách (kể cả gửi ngoài app) — ngày ghi ở request */
  quoteSentAt?: ISODate | "";
  /** Đã có booking: đang giữ chỗ (kèm hạn), hoặc đã nhả — không mời tạo booking nữa */
  bookingId?: string;
  holdUntil?: ISODate | "";
}

export const isOpenRequest = (r: { status: RequestStatus }) => r.status !== "WON" && r.status !== "LOST";

/**
 * Request chốt được = đã chốt và booking không huỷ. Trong DB request vẫn giữ WON khi booking huỷ (để khôi phục booking vẫn đúng),
 * nên số liệu chốt phải qua `markCancelled` (gắn cờ theo booking) + `isWon`, không so thẳng status. Booking đang giữ chỗ thì request
 * chưa WON (vẫn đang mở, hẹn đúng hạn giữ — `stateHeld`), chốt booking mới thành WON (`closeHold`).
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

/** Đã báo giá: gửi trong app, hoặc sales ghi nhận gửi ngoài app (trạng thái / ngày gửi báo giá) */
export const isQuoted = (r: Pick<RequestDueInput, "status" | "quoteState" | "quoteSentAt">) =>
  r.status === "QUOTED" || r.status === "WON" || !!r.quoteSentAt || !["NONE", "DRAFT", "HIDDEN"].includes(r.quoteState);

/** Việc tiếp của request còn mở: việc gì + hạn (đỏ quá hạn, vàng hôm nay / chưa hẹn) */
export function nextAction(r: RequestDueInput, today: ISODate): NextAction | null {
  if (!isOpenRequest(r)) return null;
  const label =
    r.status === "NEW" ? "Liên hệ"
    : r.holdUntil && r.nextFollowUpAt >= r.holdUntil ? "Hết giữ chỗ"
    : r.quoteState === "ACCEPTED" && !r.bookingId ? "Tạo booking"
    : isQuoted(r) ? `Follow-up lần ${r.followUps + 1}`
    : r.quoteState === "HIDDEN" ? "Báo giá"
    : r.quoteState === "DRAFT" ? "Gửi báo giá" : "Soạn báo giá";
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

/**
 * Khoá xếp dòng trong nhóm Việc tiếp: hạn gần / trễ nhất trước (request mới tính theo ngày nhận), cùng hạn thì nhận trước đứng trước.
 */
export const dueOrder = (r: RequestDueInput) => `${r.nextFollowUpAt || r.receivedAt}|${r.receivedAt}`;

/** Liên hệ lần đầu xong mà chưa hẹn → nhắc lại hôm sau, không thì request rơi khỏi mọi danh sách nhắc việc */
export const FIRST_FOLLOW_UP_DAYS = 1;

/** Phần của request đổi theo trạng thái (đóng, mở lại, chuyển bước) — ghi trọn để nhật ký hoàn tác được */
export interface RequestState {
  status: RequestStatus;
  quoteSentAt: ISODate | null;
  nextFollowUpAt: ISODate | null;
  lostCode: LostCode | null;
  lostReason: string | null;
  lostAt: ISODate | null;
}

/** Trạng thái mới khi chuyển sang `to`: xoá / đặt lịch hẹn, ngày gửi báo giá, lý do không chốt cho khớp */
export function stateAfter(
  r: RequestState,
  to: RequestStatus,
  v: { nextFollowUpAt?: ISODate; lostCode?: LostCode; lostReason?: string },
  today: ISODate,
): RequestState {
  if (to === "LOST") return { ...r, status: to, nextFollowUpAt: null, lostCode: v.lostCode ?? "OTHER", lostReason: v.lostReason ?? null, lostAt: r.lostAt ?? today };
  const open = { ...r, status: to, lostCode: null, lostReason: null, lostAt: null };
  if (to === "WON") return { ...open, nextFollowUpAt: null };
  const next =
    v.nextFollowUpAt
    ?? (to === "QUOTED" && r.status !== "QUOTED" ? followUpAfterQuote(r.nextFollowUpAt, today)
      : r.nextFollowUpAt
        // Mở lại: làm ngay hôm nay · đã qua bước Mới mà chưa hẹn: hôm sau · Mới: theo ngày nhận, không cần hẹn
        ?? (to === "NEW" ? null : r.status === "LOST" ? today : addDays(today, FIRST_FOLLOW_UP_DAYS)));
  return { ...open, quoteSentAt: r.quoteSentAt ?? (to === "QUOTED" ? today : null), nextFollowUpAt: next };
}

/** Request vừa có booking giữ chỗ: vẫn là khách đang theo (request đã đóng thì mở lại), việc tiếp là hạn giữ; đã hẹn sớm hơn thì giữ hẹn đó */
export function stateHeld(r: RequestState, until: ISODate, today: ISODate): RequestState {
  const status = r.status === "NEW" || r.status === "LOST" || r.status === "WON" ? (r.quoteSentAt ? "FOLLOW_UP" : "CONTACTED") : r.status;
  const next = r.nextFollowUpAt && r.nextFollowUpAt >= today && r.nextFollowUpAt < until ? r.nextFollowUpAt : until;
  return { ...r, status, nextFollowUpAt: next, lostCode: null, lostReason: null, lostAt: null };
}

/** Đã báo giá cho khách theo trạng thái request (gồm báo giá gửi ngoài app) */
export const hasQuote = (r: { status: RequestStatus; quoteSentAt?: ISODate | null }) => !!r.quoteSentAt || r.status === "QUOTED" || r.status === "FOLLOW_UP";

/** Sau 1 lần follow-up: đã báo giá → Đang follow up, chưa → Đã liên hệ (không nhảy qua bước báo giá) */
export const stateAfterFollowUp = (r: RequestState, nextFollowUpAt: ISODate): RequestState => ({
  ...r,
  status: hasQuote(r) ? "FOLLOW_UP" : "CONTACTED",
  nextFollowUpAt,
});

/** Cột của view Board ở Requests = trạng thái request; Không chốt không có cột (xem ở List › Không chốt) */
export const REQUEST_BOARD_COLUMNS = ["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP", "WON"] as const satisfies readonly RequestStatus[];
export type RequestBoardColumn = (typeof REQUEST_BOARD_COLUMNS)[number];
