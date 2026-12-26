import { isSale } from "./booking-state";
import { inTourReport, isClosed, monthTours, tourMonth, tourProfit } from "./finance/reports";
import type { BookingFinance } from "./finance";
import { isJunk } from "./lost";
import { shiftMonth } from "./period";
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
  source?: string;
  bookingId?: string;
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

const quotedReq = (r: RequestLike, sent: ReadonlySet<string>) => r.status === "QUOTED" || r.status === "WON" || !!r.quoteSentAt || sent.has(r.id);

/**
 * Phễu của các request nhận trong tháng: đã liên hệ (khác Mới) → đã báo giá (có ngày gửi / bản đã gửi; "Đang follow up" chưa đủ)
 * → chốt / không chốt. Tỷ lệ chốt = chốt / nhận (trừ trùng, spam), cùng một nhóm request.
 */
export function requestFunnel(requests: RequestLike[], month: string, quotedIds: ReadonlySet<string> = new Set()): Funnel {
  const reqs = requests.filter((r) => r.receivedAt.startsWith(month));
  const junk = reqs.filter(isJunk).length;
  const won = reqs.filter(isWon).length;
  const lost = reqs.filter((r) => r.status === "LOST").length;
  const cancelled = reqs.filter((r) => r.status === "WON").length - won;
  return {
    received: reqs.length,
    contacted: reqs.filter((r) => r.status !== "NEW" && !isJunk(r)).length,
    quoted: reqs.filter((r) => quotedReq(r, quotedIds)).length,
    won,
    lost,
    cancelled,
    open: reqs.length - won - lost - cancelled,
    junk,
    winRate: winRate(won, reqs.length - junk),
  };
}

export interface SourceRow {
  /** "" = request không ghi nguồn */
  source: string;
  received: number;
  junk: number;
  quoted: number;
  won: number;
  winRate: number | null;
  /** Giá bán các booking chốt từ những request này (VND) */
  revenue: number;
}

/** Request nhận trong tháng theo nguồn, nhiều trước; cộng các dòng bằng phễu của tháng. `priceOf`: giá bán của booking (booking huỷ không có) */
export function sourceRows(requests: RequestLike[], month: string, quotedIds: ReadonlySet<string> = new Set(), priceOf: ReadonlyMap<string, number> = new Map()): SourceRow[] {
  const by = new Map<string, SourceRow>();
  for (const r of requests) {
    if (!r.receivedAt.startsWith(month)) continue;
    const source = r.source?.trim() ?? "";
    const row = by.get(source) ?? { source, received: 0, junk: 0, quoted: 0, won: 0, winRate: null, revenue: 0 };
    row.received++;
    if (isJunk(r)) row.junk++;
    if (quotedReq(r, quotedIds)) row.quoted++;
    if (isWon(r)) { row.won++; row.revenue += priceOf.get(r.bookingId ?? "") ?? 0; }
    by.set(source, row);
  }
  return [...by.values()].map((r) => ({ ...r, winRate: winRate(r.won, r.received - r.junk) })).sort((a, b) => b.received - a.received || b.won - a.won);
}

export interface MonthRow {
  month: string;
  tours: number;
  pax: number;
  revenue: number;
  /** Trong đó chưa gửi điều hành: chưa có chi phí nên chưa vào Lãi tour */
  unsent: { n: number; revenue: number };
  /** Lãi của các tour đã vào Lãi tour; null khi chưa có tour nào */
  profit: number | null;
  receivable: number;
}

/**
 * Doanh thu theo tháng về, từ 5 tháng trước tới 6 tháng tới: đã có bao nhiêu trong tay cho các tháng sau.
 * Tour đã gửi điều hành lấy đúng số ở Lãi tour; booking chưa gửi cộng giá bán vào doanh thu và ghi riêng ở `unsent`.
 */
export function monthRows(views: ViewLike[], today: ISODate, back = 5, ahead = 6): MonthRow[] {
  const rows = new Map<string, MonthRow>();
  for (let i = -back; i <= ahead; i++) {
    const month = shiftMonth(today.slice(0, 7), i);
    rows.set(month, { month, tours: 0, pax: 0, revenue: 0, unsent: { n: 0, revenue: 0 }, profit: null, receivable: 0 });
  }
  for (const { booking: b, finance: f } of views) {
    const r = rows.get(tourMonth(b));
    if (!r) continue;
    const listed = inTourReport(b, f, today), off = b.status === "CANCELLED";
    if (!listed && off) continue;
    const t = listed ? tourProfit(b, f) : undefined;
    r.tours++;
    r.revenue += t ? t.revenue : f.price;
    if (t) r.profit = (r.profit ?? 0) + t.profit;
    else { r.unsent.n++; r.unsent.revenue += f.price; }
    if (!off) { r.pax += b.adults + b.children; r.receivable += f.receivable; }
  }
  return [...rows.values()];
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
