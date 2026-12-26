import { diffDays } from "./dates";
import { isJunk } from "./lost";
import { winRate } from "./overview";
import { shiftMonth } from "./period";
import { isWon } from "./request-list";
import { scheduleStatus, type PaymentDue } from "./schedule";

/**
 * Số cho trang chủ (dashboard theo vai trò). Hàm thuần — trang tự lọc quyền trước khi đưa dữ liệu vào.
 * Doanh thu / booking của một sales chỉ tính theo **sales chính** (booking.salesId), không tính sales hỗ trợ.
 */

interface BookingLike {
  id: string;
  status: string;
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
  finance: { price: number; receivable: number; paid: number; awaiting?: number; pendingServices: number; ended?: boolean };
}
interface RequestLike {
  salesId?: string;
  status: string;
  receivedAt: string;
  lostCode?: string;
  bookingCancelled?: boolean;
}

const live = (v: DashView) => v.booking.status !== "CANCELLED";

export interface SalesFigures {
  revenue: number;
  revenuePrev: number;
  closed: number;
  received: number;
  won: number;
  /** % chốt của request nhận trong tháng (bỏ trùng / spam); null khi chưa nhận request nào */
  winRate: number | null;
  receivable: number;
  receivableCount: number;
}

/** Số tháng của một nhóm booking + request (một sales, hoặc cả công ty khi không lọc) */
export function salesFigures(views: DashView[], requests: RequestLike[], month: string): SalesFigures {
  const prev = shiftMonth(month, -1);
  const act = views.filter(live);
  const closed = act.filter((v) => v.booking.closedAt.startsWith(month));
  const recv = requests.filter((r) => r.receivedAt.startsWith(month));
  const won = recv.filter(isWon).length;
  const owing = act.filter((v) => v.finance.receivable > 0);
  return {
    revenue: closed.reduce((t, v) => t + v.finance.price, 0),
    revenuePrev: act.filter((v) => v.booking.closedAt.startsWith(prev)).reduce((t, v) => t + v.finance.price, 0),
    closed: closed.length,
    received: recv.length,
    won,
    winRate: winRate(won, recv.filter((r) => !isJunk(r)).length),
    receivable: owing.reduce((t, v) => t + v.finance.receivable, 0),
    receivableCount: owing.length,
  };
}

/** Số của riêng một sales — chỉ booking / request người đó là sales chính */
export function mySalesFigures(views: DashView[], requests: RequestLike[], salesId: string, month: string): SalesFigures {
  return salesFigures(
    views.filter((v) => v.booking.salesId === salesId),
    requests.filter((r) => r.salesId === salesId),
    month,
  );
}

export interface SalesRow extends SalesFigures {
  salesId: string;
}

/** Bảng theo từng sales (quản lý) — sắp theo doanh thu tháng giảm dần */
export function bySales(views: DashView[], requests: RequestLike[], salesIds: string[], month: string): SalesRow[] {
  return salesIds
    .map((id) => ({ salesId: id, ...mySalesFigures(views, requests, id, month) }))
    .filter((r) => r.revenue > 0 || r.received > 0 || r.receivable > 0 || r.closed > 0)
    .sort((a, b) => b.revenue - a.revenue || b.received - a.received);
}

export interface OpsFigures {
  /** Khởi hành trong `days` ngày tới (kể cả hôm nay) */
  departing: number;
  /** Dịch vụ chưa xác nhận của các chuyến đó */
  departingPending: number;
  /** Đang đi */
  running: number;
  /** Quá cut-off mà còn dịch vụ chưa xác nhận */
  cutoffLate: number;
  /** Đã kết thúc (tới ngày về), chưa Hoàn tất tour — cùng cách tính "kết thúc" với phiếu điều tour */
  toComplete: number;
}

export function opsFigures(views: DashView[], today: string, days = 14): OpsFigures {
  const act = views.filter(live);
  const dep = act.filter((v) => v.booking.startDate >= today && diffDays(today, v.booking.startDate) <= days);
  return {
    departing: dep.length,
    departingPending: dep.reduce((t, v) => t + v.finance.pendingServices, 0),
    running: act.filter((v) => v.booking.startDate <= today && v.booking.endDate > today).length,
    cutoffLate: act.filter((v) => !!v.booking.cutOffDate && v.booking.cutOffDate < today && v.booking.endDate > today && v.finance.pendingServices > 0).length,
    toComplete: act.filter((v) => v.booking.endDate <= today && v.booking.opsStatus !== "COMPLETED").length,
  };
}

/** Đợt thu đã quá hạn: số booking + số tiền còn thiếu (trừ khoản sales đã báo, đang chờ Kế toán xác nhận) */
export function overdueDues(views: DashView[], dues: PaymentDue[], today: string): { count: number; amount: number } {
  const by = new Map<string, PaymentDue[]>();
  for (const d of dues) by.set(d.bookingId, [...(by.get(d.bookingId) ?? []), d]);
  let count = 0, amount = 0;
  for (const v of views.filter(live)) {
    const ds = by.get(v.booking.id);
    if (!ds || v.finance.receivable <= 0) continue;
    const late = scheduleStatus(ds, v.finance.paid + (v.finance.awaiting ?? 0), today).filter((x) => x.state === "OVERDUE");
    if (late.length === 0) continue;
    count++;
    amount += late.reduce((t, x) => t + x.remaining, 0);
  }
  return { count, amount };
}
