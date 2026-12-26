import { opsGroup } from "./booking-list";
import { isSale } from "./booking-state";
import { isJunk } from "./lost";
import { winRate } from "./overview";
import { inPeriod, prevPeriod } from "./period";
import { isWon } from "./request-list";

/**
 * Số cho trang chủ (dashboard theo vai trò). Hàm thuần — trang tự lọc quyền trước khi đưa dữ liệu vào.
 * Doanh thu / booking của một sales chỉ tính theo **sales chính** (booking.salesId), không tính sales hỗ trợ.
 */

interface BookingLike {
  id: string;
  status: string;
  holdUntil?: string;
  salesId: string;
  opsOwnerId?: string;
  opsStatus?: string;
  closedAt: string;
  startDate: string;
  endDate: string;
  cutOffDate?: string;
}
export interface DashView {
  booking: BookingLike;
  finance: { price: number; receivable: number; overdue: number; paid: number; pendingServices: number; ended?: boolean };
}
interface RequestLike {
  salesId?: string;
  status: string;
  receivedAt: string;
  lostCode?: string;
  bookingCancelled?: boolean;
}

/** Tour đang chạy với điều hành: gồm cả booking giữ chỗ (đang giữ phòng / tàu thật) */
const live = (v: DashView) => v.booking.status !== "CANCELLED";

export interface SalesFigures {
  revenue: number;
  /** Doanh thu chốt của kỳ trước để so (`prevPeriod`) */
  prev: { revenue: number; label: string } | null;
  closed: number;
  received: number;
  won: number;
  /** % chốt của request nhận trong tháng (bỏ trùng / spam); null khi chưa nhận request nào */
  winRate: number | null;
  receivable: number;
  receivableCount: number;
}

/** Số tháng của một nhóm booking + request (một sales, hoặc cả công ty khi không lọc) */
export function salesFigures(views: DashView[], requests: RequestLike[], month: string, today: string): SalesFigures {
  const prev = prevPeriod(month, today);
  const act = views.filter((v) => isSale(v.booking));
  const closed = act.filter((v) => v.booking.closedAt.startsWith(month));
  const recv = requests.filter((r) => r.receivedAt.startsWith(month));
  const won = recv.filter(isWon).length;
  const owing = act.filter((v) => v.finance.receivable > 0);
  return {
    revenue: closed.reduce((t, v) => t + v.finance.price, 0),
    prev: prev && { revenue: act.filter((v) => inPeriod(v.booking.closedAt, prev.range)).reduce((t, v) => t + v.finance.price, 0), label: prev.label },
    closed: closed.length,
    received: recv.length,
    won,
    winRate: winRate(won, recv.filter((r) => !isJunk(r)).length),
    receivable: owing.reduce((t, v) => t + v.finance.receivable, 0),
    receivableCount: owing.length,
  };
}

/** Số của riêng một sales — chỉ booking / request người đó là sales chính; "" = request chưa chia sales */
export function mySalesFigures(views: DashView[], requests: RequestLike[], salesId: string, month: string, today: string): SalesFigures {
  return salesFigures(
    views.filter((v) => (v.booking.salesId ?? "") === salesId),
    requests.filter((r) => (r.salesId ?? "") === salesId),
    month,
    today,
  );
}

export interface SalesRow extends SalesFigures {
  /** "" = request chưa chia sales */
  salesId: string;
}

/**
 * Bảng theo từng sales (quản lý), doanh thu tháng giảm dần, chưa chia sales xuống cuối. Lấy người từ chính dữ liệu
 * (kể cả người đã nghỉ / rời team) nên cộng các dòng luôn bằng số cả công ty.
 */
export function bySales(views: DashView[], requests: RequestLike[], month: string, today: string): SalesRow[] {
  return [...new Set([...views.map((v) => v.booking.salesId ?? ""), ...requests.map((r) => r.salesId ?? "")])]
    .map((id) => ({ salesId: id, ...mySalesFigures(views, requests, id, month, today) }))
    .filter((r) => r.revenue > 0 || r.received > 0 || r.receivable > 0 || r.closed > 0)
    .sort((a, b) => Number(!a.salesId) - Number(!b.salesId) || b.revenue - a.revenue || b.received - a.received);
}

export interface OpsFigures {
  /** Đến trong `days` ngày tới (kể cả hôm nay) */
  departing: number;
  /** Dịch vụ chưa xác nhận của các chuyến đó (đã gửi điều hành) */
  departingPending: number;
  running: number;
  /** Quá cut-off mà còn dịch vụ chưa xác nhận */
  cutoffLate: number;
  /** Đã về, chưa Hoàn tất tour */
  toComplete: number;
  /** Đã gửi điều hành mà chưa ai phụ trách */
  unassigned: number;
  /** Đến trong 14 ngày mà sales chưa gửi điều hành */
  notSentSoon: number;
}

export function opsFigures(views: DashView[], today: string, days = 7): OpsFigures {
  const count = (test: (b: BookingLike) => boolean) => views.filter((v) => test(v.booking)).length;
  const dep = views.filter((v) => opsGroup.soon(v.booking, today, days));
  return {
    departing: dep.length,
    departingPending: dep.reduce((t, v) => t + (v.booking.opsStatus === "IN_PROGRESS" ? v.finance.pendingServices : 0), 0),
    running: count((b) => opsGroup.running(b, today)),
    cutoffLate: views.filter((v) => opsGroup.cutoffLate(v.booking, v.finance.pendingServices, today)).length,
    toComplete: count((b) => opsGroup.unclosed(b, today)),
    unassigned: count((b) => opsGroup.unassigned(b, today)),
    notSentSoon: count((b) => opsGroup.notSentSoon(b, today)),
  };
}

/** Khách nợ quá hạn: số booking + số tiền */
export function overdueDues(views: DashView[]): { count: number; amount: number } {
  const late = views.filter((v) => isSale(v.booking) && v.finance.overdue > 0);
  return { count: late.length, amount: late.reduce((t, v) => t + v.finance.overdue, 0) };
}
