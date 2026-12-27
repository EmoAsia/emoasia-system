import { isSale } from "./booking-state";
import type { BookingCommission } from "./commission";
import type { BookingFinance } from "./finance";
import { monthRange, shiftMonth } from "./period";
import type { Booking, ISODate } from "./types";

/** Bộ số doanh thu · lợi nhuận · hoa hồng của trang Tổng quan (thay dashboard Apps Script cũ) — hàm thuần */

export const FIGURE_DATES = { closedAt: "Tháng chốt", startDate: "Tháng đến", endDate: "Tháng về" } as const;
export type FigureDate = keyof typeof FIGURE_DATES;
export const FIGURE_KEYS = Object.keys(FIGURE_DATES) as FigureDate[];
/** Các tháng "YYYY-MM" đã chọn theo từng loại ngày; loại không có = không lọc, nhiều loại thì phải khớp hết */
export type FigureMonths = Partial<Record<FigureDate, string[]>>;

export interface FigureView {
  booking: Booking;
  finance: Pick<BookingFinance, "price" | "profit" | "cost" | "extraCost" | "supplierPaid" | "supplierDue" | "receivable">;
  commission: BookingCommission;
}

export interface FigureOptions {
  salesIds?: readonly string[];
  /** % lợi nhuận tạm tính cho tour chưa đi và booking chưa có chi phí */
  marginPct?: number | null;
}

const monthOf = (b: Booking, by: FigureDate) => b[by].slice(0, 7);
const notGone = (b: Booking, today: ISODate) => b.startDate > today;

/** Tháng viết gọn: "12/2026", "10–12/2026", "Năm 2026", rời nhau thì liệt kê */
export function monthsLabel(months: readonly string[]): string {
  const sorted = [...months].sort(), runs: [string, string][] = [];
  for (const m of sorted) {
    const last = runs.at(-1);
    if (last && shiftMonth(last[1], 1) === m) last[1] = m;
    else runs.push([m, m]);
  }
  const f = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;
  return runs.map(([a, b]) => (a === b ? f(a) : a.slice(0, 4) !== b.slice(0, 4) ? `${f(a)}–${f(b)}` : a.endsWith("-01") && b.endsWith("-12") ? `năm ${a.slice(0, 4)}` : `${a.slice(5)}–${f(b)}`)).join(", ");
}

/** Khoảng ngày của các tháng liền nhau; đứt quãng thì undefined (danh sách Bookings chỉ lọc được 1 khoảng) */
export function monthsRange(months: readonly string[]): [string, string] | undefined {
  const s = [...months].sort();
  if (!s.length || s.some((m, i) => i > 0 && shiftMonth(s[i - 1], 1) !== m)) return undefined;
  return [monthRange(s[0])[0], monthRange(s.at(-1)!)[1]];
}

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
  /** Số tháng đã chọn — mẫu số trung bình tháng */
  months: number;
}

/** Giá bán của mọi booking đã chốt khớp các tháng đã chọn, gồm tour chưa đi và chưa gửi điều hành; không tính huỷ, giữ chỗ */
export function tourFigures(
  views: readonly FigureView[],
  o: FigureOptions & { months: FigureMonths; /** Chi phí công ty ước tính mỗi tháng (VND) */ monthlyCost?: number | null; deductCommission?: boolean },
  today: ISODate,
): TourFigures {
  const picked = FIGURE_KEYS.filter((k) => o.months[k]?.length);
  const f: TourFigures = { bookings: 0, pax: 0, revenue: 0, upcoming: 0, estimated: 0, noCost: 0, gross: 0, marginPct: null, commission: 0, net: 0, months: 0 };
  let base = 0;
  for (const v of sold(views, o.salesIds)) {
    const b = v.booking;
    if (!picked.every((k) => o.months[k]!.includes(monthOf(b, k)))) continue;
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
  // Như dashboard cũ: chọn nhiều loại ngày thì đếm theo tháng về, rồi tháng đến, rồi tháng chốt
  f.months = (o.months.endDate?.length || o.months.startDate?.length || o.months.closedAt?.length) ?? 0;
  f.marginPct = base > 0 ? (f.gross / base) * 100 : null;
  f.net = f.gross - (o.monthlyCost ?? 0) * f.months - (o.deductCommission === false ? 0 : f.commission);
  return f;
}

export interface MonthRow {
  month: string;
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

/** Doanh thu, lợi nhuận và tiền còn vào / ra theo tháng, từ 5 tháng trước tới 6 tháng tới. Cùng cách tính với `tourFigures` */
export function monthRows(views: readonly FigureView[], today: ISODate, o: FigureOptions & { by?: FigureDate } = {}, back = 5, ahead = 6): MonthRow[] {
  const rows = new Map<string, MonthRow>();
  for (let i = -back; i <= ahead; i++) {
    const month = shiftMonth(today.slice(0, 7), i);
    rows.set(month, { month, tours: 0, pax: 0, revenue: 0, estimated: 0, noCost: 0, profit: null, cashIn: 0, cashOut: 0 });
  }
  for (const v of sold(views, o.salesIds)) {
    const r = rows.get(monthOf(v.booking, o.by ?? "endDate"));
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
