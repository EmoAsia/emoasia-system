import { isSale } from "./booking-state";
import type { BookingCommission } from "./commission";
import type { BookingFinance } from "./finance";
import { inPeriod, monthRange, shiftMonth } from "./period";
import type { Booking, ISODate } from "./types";

/** Bộ số doanh thu · lợi nhuận · hoa hồng của trang Tổng quan (thay dashboard Apps Script cũ) — hàm thuần */

type Range = [string, string];
/** Ngày để xếp booking vào kỳ */
export const FIGURE_DATES = { endDate: "Ngày về", startDate: "Ngày đến", closedAt: "Ngày chốt" } as const;
export type FigureDate = keyof typeof FIGURE_DATES;
export const FIGURE_SPANS = { m: "Tháng", q: "Quý", y: "Năm", c: "Tuỳ chọn" } as const;
export type FigureSpan = keyof typeof FIGURE_SPANS;

export interface FigurePeriod {
  range: Range;
  label: string;
  /** Kỳ liền trước cùng độ dài; tuỳ chọn thì không so */
  prev?: { range: Range; label: string };
}

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const vn = (d: string) => d.split("-").reverse().join("/");

/** Kỳ chứa `month`: tháng, quý, năm; tuỳ chọn lấy from–to (thiếu / sai thì về đầu, cuối tháng đang chọn; ngược thì đổi chỗ) */
export function figurePeriod(span: FigureSpan, month: string, from?: unknown, to?: unknown): FigurePeriod {
  const [y, m] = month.split("-").map(Number);
  const months = (start: string, n: number): Range => [monthRange(start)[0], monthRange(shiftMonth(start, n - 1))[1]];
  if (span === "c") {
    const own = monthRange(month);
    const range = [isDate(from) ? from : own[0], isDate(to) ? to : own[1]].sort() as Range;
    return { range, label: `${vn(range[0])} – ${vn(range[1])}` };
  }
  if (span === "y") return { range: months(`${y}-01`, 12), label: `Năm ${y}`, prev: { range: months(`${y - 1}-01`, 12), label: `${y - 1}` } };
  if (span === "q") {
    const q = Math.ceil(m / 3), start = `${y}-${String(q * 3 - 2).padStart(2, "0")}`, before = shiftMonth(start, -3);
    return { range: months(start, 3), label: `Quý ${q}/${y}`, prev: { range: months(before, 3), label: `Q${q === 1 ? 4 : q - 1}` } };
  }
  const before = shiftMonth(month, -1);
  return { range: monthRange(month), label: `Tháng ${month.slice(5)}/${y}`, prev: { range: monthRange(before), label: `T${Number(before.slice(5))}` } };
}

export interface FigureView {
  booking: Booking;
  finance: Pick<BookingFinance, "price" | "profit">;
  commission: BookingCommission;
}

export interface FigureOptions {
  range: Range;
  by: FigureDate;
  salesId?: string;
  /** % lợi nhuận tạm tính cho booking chưa có chi phí */
  marginPct?: number | null;
  /** Chi phí công ty ước tính mỗi tháng (VND) */
  monthlyCost?: number | null;
  deductCommission?: boolean;
}

export interface TourFigures {
  bookings: number;
  pax: number;
  /** Tổng giá bán (VND) */
  revenue: number;
  /** Khách chưa về */
  upcoming: number;
  /** Booking chưa nhập chi phí: đã tính theo % ước tính, hoặc đứng ngoài lợi nhuận khi không có % */
  noCost: { n: number; revenue: number };
  gross: number;
  /** % lợi nhuận gộp trên doanh thu của các booking có lợi nhuận; null khi chưa có booking nào */
  marginPct: number | null;
  commission: number;
  net: number;
  /** Số tháng có booking trong kỳ — mẫu số trung bình tháng */
  months: number;
}

/** Giá bán của mọi booking đã chốt có ngày trong kỳ, gồm tour chưa đi và chưa gửi điều hành; không tính huỷ, giữ chỗ */
export function tourFigures(views: readonly FigureView[], o: FigureOptions, today: ISODate): TourFigures {
  const f: TourFigures = { bookings: 0, pax: 0, revenue: 0, upcoming: 0, noCost: { n: 0, revenue: 0 }, gross: 0, marginPct: null, commission: 0, net: 0, months: 0 };
  const months = new Set<string>();
  let base = 0;
  for (const { booking: b, finance, commission: c } of views) {
    if (!isSale(b) || !inPeriod(b[o.by], o.range) || (o.salesId && b.salesId !== o.salesId)) continue;
    f.bookings++;
    f.pax += b.adults + b.children;
    f.revenue += finance.price;
    if (b.endDate >= today) f.upcoming++;
    months.add(b[o.by].slice(0, 7));
    if (!c.noCost) {
      base += finance.price;
      f.gross += finance.profit;
      f.commission += c.main.amount + (c.support?.amount ?? 0);
      continue;
    }
    f.noCost.n++;
    f.noCost.revenue += finance.price;
    if (o.marginPct == null) continue;
    const profit = (finance.price * o.marginPct) / 100;
    base += finance.price;
    f.gross += profit;
    f.commission += profit * (c.main.rate + (c.support?.rate ?? 0));
  }
  f.months = months.size;
  f.marginPct = base > 0 ? (f.gross / base) * 100 : null;
  f.net = f.gross - (o.monthlyCost ?? 0) * f.months - (o.deductCommission === false ? 0 : f.commission);
  return f;
}
