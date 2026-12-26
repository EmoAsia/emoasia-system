import { isWon } from "./request-list";
import type { RequestStatus } from "./types";

/** Số liệu tháng cho trang Tổng quan — hàm thuần để so với tháng trước */

interface BookingLike {
  status: string;
  closedAt: string;
}
interface ViewLike {
  booking: BookingLike;
  finance: { price: number; profit: number };
  commission: { month: string };
}
interface RequestLike {
  id: string;
  status: RequestStatus;
  receivedAt: string;
  /** Đã chốt nhưng booking huỷ (`markCancelled`) */
  bookingCancelled?: boolean;
}

export interface MonthFigures {
  closedCount: number;
  revenueClosed: number;
  endingCount: number;
  revenueEnding: number;
  profitEnding: number;
}

/** Doanh thu chốt (theo ngày chốt) và doanh thu / lợi nhuận tour kết thúc (theo tháng hoa hồng) */
export function monthFigures(views: ViewLike[], month: string): MonthFigures {
  const active = views.filter((v) => v.booking.status !== "CANCELLED");
  const closed = active.filter((v) => v.booking.closedAt.startsWith(month));
  const ending = active.filter((v) => v.commission.month === month);
  return {
    closedCount: closed.length,
    revenueClosed: closed.reduce((t, v) => t + v.finance.price, 0),
    endingCount: ending.length,
    revenueEnding: ending.reduce((t, v) => t + v.finance.price, 0),
    profitEnding: ending.reduce((t, v) => t + v.finance.profit, 0),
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
}

/**
 * Phễu của các request nhận trong tháng: đã liên hệ (khác Mới) → đã báo giá (trạng thái sau báo giá
 * hoặc có báo giá đã gửi) → chốt / mất. Tỷ lệ chốt = chốt / nhận, cùng một nhóm request.
 */
export function requestFunnel(requests: RequestLike[], month: string, quotedIds: Set<string> = new Set()): Funnel {
  const reqs = requests.filter((r) => r.receivedAt.startsWith(month));
  const quoted = (r: RequestLike) => ["QUOTED", "FOLLOW_UP", "WON"].includes(r.status) || quotedIds.has(r.id);
  const won = reqs.filter(isWon).length;
  const lost = reqs.filter((r) => r.status === "LOST").length;
  const cancelled = reqs.filter((r) => r.status === "WON").length - won;
  return {
    received: reqs.length,
    contacted: reqs.filter((r) => r.status !== "NEW").length,
    quoted: reqs.filter(quoted).length,
    won,
    lost,
    cancelled,
    open: reqs.length - won - lost - cancelled,
  };
}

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
