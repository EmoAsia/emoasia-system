import { CHANNELS, type Channel } from "./channel";
import { isSale } from "./booking-state";
import type { BookingCommission } from "./commission";
import type { BookingFinance } from "./finance";
import { shiftMonth } from "./period";
import type { Booking, ISODate } from "./types";

/** Bộ số doanh thu · lợi nhuận · hoa hồng của trang Tổng quan (thay dashboard Apps Script cũ) — hàm thuần */

export const FIGURE_DATES = { endDate: "Ngày về", startDate: "Ngày đến", closedAt: "Ngày chốt" } as const;
export type FigureDate = keyof typeof FIGURE_DATES;

/** Kỳ đang xem: năm (hoặc mọi năm) + tháng "1".."12" / quý "q1".."q4" / "" = cả năm */
export interface FigureSpan {
  year: string;
  part: string;
  label: string;
  /** Các tháng "YYYY-MM"; undefined = mọi thời gian */
  months?: string[];
}

/** Đọc kỳ từ địa chỉ; chưa chọn năm thì là tháng này */
export function figureSpan(year: unknown, part: unknown, today: ISODate): FigureSpan {
  if (year === "all") return { year, part: "", label: "Tất cả" };
  const chosen = typeof year === "string" && /^20\d{2}$/.test(year);
  const y = chosen ? (year as string) : today.slice(0, 4), t = chosen ? part : String(Number(today.slice(5, 7)));
  const months = (from: number, n: number) => Array.from({ length: n }, (_, i) => `${y}-${String(from + i).padStart(2, "0")}`);
  if (typeof t === "string" && /^q[1-4]$/.test(t)) return { year: y, part: t, label: `Quý ${t[1]}/${y}`, months: months(Number(t[1]) * 3 - 2, 3) };
  if (typeof t === "string" && /^([1-9]|1[0-2])$/.test(t)) return { year: y, part: t, label: `Tháng ${t.padStart(2, "0")}/${y}`, months: months(Number(t), 1) };
  return { year: y, part: "", label: `Năm ${y}`, months: months(1, 12) };
}

export interface FigureView {
  booking: Booking;
  finance: Pick<BookingFinance, "price" | "profit" | "cost" | "extraCost" | "supplierPaid" | "supplierDue" | "receivable">;
  commission: BookingCommission;
}

export interface FigureOptions {
  salesIds?: readonly string[];
  /** % lợi nhuận tạm tính cho tour chưa đi và booking chưa có chi phí */
  marginPct?: number | null;
  /** Ngày để xếp booking vào kỳ, mặc định ngày về */
  by?: FigureDate;
}

const monthOf = (b: Booking, by: FigureDate) => b[by].slice(0, 7);
const notGone = (b: Booking, today: ISODate) => b.startDate > today;

/** Lợi nhuận, hoa hồng, tiền còn phải chi của 1 booking; `profit` null = chưa có chi phí và không có % ước tính */
function project({ booking: b, finance: f, commission: c }: FigureView, marginPct: number | null | undefined, today: ISODate) {
  const upcoming = notGone(b, today), estimated = marginPct != null && (!!c.noCost || upcoming);
  if (estimated) {
    const profit = (f.price * marginPct!) / 100;
    return { estimated, profit, commission: profit * (c.main.rate + (c.support?.rate ?? 0)), due: Math.max(0, f.price - profit - (f.extraCost ?? 0) - f.supplierPaid) };
  }
  if (c.noCost) return { estimated, profit: null, commission: 0, due: 0 };
  // Tour chưa đi: chi phí trên phiếu trừ tiền đã trả, kể cả chưa gửi điều hành. Đã đi: đúng số còn nợ NCC
  const due = upcoming ? Math.max(0, f.cost - (f.extraCost ?? 0) - f.supplierPaid) : f.supplierDue;
  return { estimated, profit: f.profit, commission: c.main.amount + (c.support?.amount ?? 0), due };
}

const sold = (views: readonly FigureView[], salesIds: readonly string[] | undefined) =>
  views.filter(({ booking: b }) => isSale(b) && (!salesIds?.length || salesIds.includes(b.salesId)));

export interface TourFigures {
  bookings: number;
  pax: number;
  /** Tổng giá bán (VND) */
  revenue: number;
  /** Chưa khởi hành */
  upcoming: number;
  /** Booking tính lợi nhuận theo % ước tính */
  estimated: number;
  /** Booking chưa có chi phí, đứng ngoài lợi nhuận */
  noCost: number;
  gross: number;
  /** % lợi nhuận gộp trên doanh thu của các booking có lợi nhuận; null khi chưa có booking nào */
  marginPct: number | null;
  commission: number;
  net: number;
  /** Mẫu số trung bình tháng: số tháng của kỳ; cả năm / tất cả thì đếm tháng có booking */
  months: number;
}

/** Giá bán của mọi booking đã chốt trong kỳ, gồm tour chưa đi và chưa gửi điều hành; không tính huỷ, giữ chỗ */
export function tourFigures(
  views: readonly FigureView[],
  o: FigureOptions & { /** undefined = mọi thời gian */ months?: string[]; /** Chi phí công ty ước tính mỗi tháng (VND) */ monthlyCost?: number | null; deductCommission?: boolean },
  today: ISODate,
): TourFigures {
  const by = o.by ?? "endDate", seen = new Set<string>();
  const f: TourFigures = { bookings: 0, pax: 0, revenue: 0, upcoming: 0, estimated: 0, noCost: 0, gross: 0, marginPct: null, commission: 0, net: 0, months: 0 };
  let base = 0;
  for (const v of sold(views, o.salesIds)) {
    const b = v.booking;
    if (o.months && !o.months.includes(monthOf(b, by))) continue;
    seen.add(monthOf(b, by));
    const p = project(v, o.marginPct, today);
    f.bookings++;
    f.pax += b.adults + b.children;
    f.revenue += v.finance.price;
    if (notGone(b, today)) f.upcoming++;
    if (p.estimated) f.estimated++;
    if (p.profit === null) { f.noCost++; continue; }
    base += v.finance.price;
    f.gross += p.profit;
    f.commission += p.commission;
  }
  f.months = o.months && o.months.length < 12 ? o.months.length : seen.size;
  f.marginPct = base > 0 ? (f.gross / base) * 100 : null;
  f.net = f.gross - (o.monthlyCost ?? 0) * f.months - (o.deductCommission === false ? 0 : f.commission);
  return f;
}

export interface PeriodRow {
  period: string;
  tours: number;
  pax: number;
  revenue: number;
  estimated: number;
  noCost: number;
  /** null khi chưa có booking nào tính được lợi nhuận */
  profit: number | null;
  /** Khách còn phải trả */
  cashIn: number;
  /** Còn phải trả NCC, guide */
  cashOut: number;
}

/** 5 tháng trước tới 6 tháng tới */
export const rollingMonths = (today: ISODate) => Array.from({ length: 12 }, (_, i) => shiftMonth(today.slice(0, 7), i - 5));

/** Doanh thu, lợi nhuận và tiền còn vào / ra theo từng `periods` (toàn "YYYY-MM" hoặc toàn "YYYY"). Cùng cách tính với `tourFigures` */
export function periodRows(views: readonly FigureView[], today: ISODate, o: FigureOptions = {}, periods: string[] = rollingMonths(today)): PeriodRow[] {
  const rows = new Map<string, PeriodRow>(periods.map((period) => [period, { period, tours: 0, pax: 0, revenue: 0, estimated: 0, noCost: 0, profit: null, cashIn: 0, cashOut: 0 }]));
  for (const v of sold(views, o.salesIds)) {
    const r = rows.get(v.booking[o.by ?? "endDate"].slice(0, periods[0]?.length));
    if (!r) continue;
    const p = project(v, o.marginPct, today);
    r.tours++;
    r.pax += v.booking.adults + v.booking.children;
    r.revenue += v.finance.price;
    r.cashIn += v.finance.receivable;
    r.cashOut += p.due;
    if (p.estimated) r.estimated++;
    if (p.profit === null) r.noCost++;
    else r.profit = (r.profit ?? 0) + p.profit;
  }
  return [...rows.values()];
}

/** Chia booking theo kênh bán (B2C → B2B từng đại lý → B2B chưa ghi đối tác → OTA); cộng các nhóm bằng tổng */
export function channelGroups(views: readonly FigureView[], partners: ReadonlyMap<string, string>): { key: string; channel: Channel; label: string; views: FigureView[] }[] {
  const by = new Map<string, { key: string; channel: Channel; label: string; views: FigureView[] }>();
  for (const v of views) {
    const channel = v.booking.channel ?? "B2C", partner = v.booking.partnerId, key = partner ? `${channel}:${partner}` : channel;
    const g = by.get(key) ?? { key, channel, label: channel === "B2B" ? `B2B · ${partner ? partners.get(partner) ?? "đại lý đã xoá" : "chưa ghi đối tác"}` : channel, views: [] };
    g.views.push(v);
    by.set(key, g);
  }
  const rank = (g: { channel: Channel; key: string }) => CHANNELS.indexOf(g.channel) * 2 + (g.key === "B2B" ? 1 : 0);
  return [...by.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, "vi"));
}
