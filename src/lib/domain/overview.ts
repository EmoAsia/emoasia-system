import { isSale } from "./booking-state";
import { isClosed, monthTours } from "./finance/reports";
import type { BookingFinance } from "./finance";
import { isJunk } from "./lost";
import { isWon } from "./request-list";
import type { Booking, ISODate, RequestStatus } from "./types";

/** Số liệu tháng cho trang Tổng quan — hàm thuần để so với tháng trước */

interface ViewLike {
  booking: Booking;
  finance: BookingFinance;
}
interface RequestLike {
  id: string;
  status: RequestStatus;
  receivedAt: string;
  quoteSentAt?: string;
  lostCode?: string;
  /** Đã chốt nhưng booking huỷ (`markCancelled`) */
  bookingCancelled?: boolean;
}

export interface MonthFigures {
  closedCount: number;
  revenueClosed: number;
  endingCount: number;
  revenueEnding: number;
  profitEnding: number;
  /** Trong số tour kết thúc: chưa Hoàn tất tour, số còn tạm tính */
  estimated: number;
}

/** Doanh thu chốt (theo ngày chốt) và doanh thu / lãi các tour tính vào tháng — đúng số ở Lãi tour, gồm phí huỷ giữ lại */
export function monthFigures(views: ViewLike[], month: string, today: ISODate): MonthFigures {
  const closed = views.filter((v) => isSale(v.booking) && v.booking.closedAt.startsWith(month));
  const tours = monthTours(views, month, today);
  return {
    closedCount: closed.length,
    revenueClosed: closed.reduce((t, v) => t + v.finance.price, 0),
    endingCount: tours.length,
    revenueEnding: tours.reduce((t, x) => t + x.revenue, 0),
    profitEnding: tours.reduce((t, x) => t + x.profit, 0),
    estimated: tours.filter((x) => !isClosed(x.booking)).length,
  };
}

export interface Funnel {
  received: number;
  contacted: number;
  quoted: number;
  won: number;
  lost: number;
  /** Đã chốt rồi booking huỷ — không tính vào chốt */
  cancelled: number;
  open: number;
  /** Không chốt vì trùng / spam (nằm trong `lost`) — không phải cơ hội bán nên bỏ khỏi mẫu số các tỷ lệ */
  junk: number;
  /** % chốt trên request thật (nhận − trùng / spam); null khi chưa có */
  winRate: number | null;
}

/**
 * Phễu của các request nhận trong tháng: đã liên hệ (khác Mới) → đã báo giá (có ngày gửi / bản đã gửi; "Đang follow up" chưa đủ)
 * → chốt / không chốt. Tỷ lệ chốt = chốt / nhận (trừ trùng, spam), cùng một nhóm request.
 */
export function requestFunnel(requests: RequestLike[], month: string, quotedIds: Set<string> = new Set()): Funnel {
  const reqs = requests.filter((r) => r.receivedAt.startsWith(month));
  const quoted = (r: RequestLike) => r.status === "QUOTED" || r.status === "WON" || !!r.quoteSentAt || quotedIds.has(r.id);
  const junk = reqs.filter(isJunk).length;
  const won = reqs.filter(isWon).length;
  const lost = reqs.filter((r) => r.status === "LOST").length;
  const cancelled = reqs.filter((r) => r.status === "WON").length - won;
  return {
    received: reqs.length,
    contacted: reqs.filter((r) => r.status !== "NEW" && !isJunk(r)).length,
    quoted: reqs.filter(quoted).length,
    won,
    lost,
    cancelled,
    open: reqs.length - won - lost - cancelled,
    junk,
    winRate: winRate(won, reqs.length - junk),
  };
}

/** % chốt; null khi mẫu số = 0 */
export const winRate = (won: number, real: number): number | null => (real > 0 ? (won / real) * 100 : null);

/** % thay đổi so với kỳ trước; null khi kỳ trước = 0 */
export function changePct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/**
 * Người có trong bảng "theo sales": team Sales + ai đã rời team / đổi vai trò mà trong kỳ còn booking (chính, hỗ trợ) hoặc request —
 * bỏ họ ra thì dòng Tổng thiếu so với số cả công ty.
 */
export function salesRowUsers<U extends { id: string; teams?: string[] }>(
  users: U[],
  bookings: { salesId?: string; supportSalesId?: string }[],
  requests: { salesId?: string }[] = [],
): U[] {
  const ids = new Set([...bookings.flatMap((b) => [b.salesId, b.supportSalesId]), ...requests.map((r) => r.salesId)]);
  return users.filter((u) => (u.teams ?? []).includes("SALES") || ids.has(u.id));
}
