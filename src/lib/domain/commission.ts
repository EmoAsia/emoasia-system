import { isSale } from "./booking-state";
import { addDays, monthOf } from "./dates";
import { bookingToVnd, type BookingFinance } from "./finance";
import { isSettled } from "./finance/settle";
import type { Booking, ID, ISODate, KpiTier, RateChange, User } from "./types";

export type CommissionState = "ESTIMATED" | "FINAL" | "NONE";

type Rates = Omit<RateChange, "before">;
type RateUser = Pick<User, "rateSolo" | "ratePairMain" | "ratePairSub" | "rateHistory">;

/** Tỷ lệ hoa hồng áp cho tour về ngày `endDate` (như sheet Commission Rate); ngừng hoa hồng = đặt 0% từ một ngày */
export function ratesAt(u: RateUser, endDate: string): Rates {
  const day = endDate.slice(0, 10), old = day ? u.rateHistory?.find((h) => day < h.before) : undefined;
  return old ? { solo: old.solo, main: old.main, support: old.support } : { solo: u.rateSolo, main: u.ratePairMain, support: u.ratePairSub };
}

/** Một dòng của bảng Tỷ lệ hoa hồng: áp cho tour kết thúc trong [from, to]; trống = không giới hạn */
export interface RatePeriod extends Rates { from?: ISODate; to?: ISODate }

const NO_RATES: Rates = { solo: 0, main: 0, support: 0 };
const hasRates = (r: Rates) => r.solo > 0 || r.main > 0 || r.support > 0;
const pick = ({ solo, main, support }: Rates): Rates => ({ solo, main, support });
const byFrom = (ps: RatePeriod[]) => [...ps].sort((a, b) => (a.from ?? "").localeCompare(b.from ?? ""));

/** Các giai đoạn có hoa hồng của một người, cũ trước; khoảng trống giữa hai dòng = không có hoa hồng */
export function ratePeriods(u: RateUser): RatePeriod[] {
  const h = [...(u.rateHistory ?? [])].sort((a, b) => a.before.localeCompare(b.before));
  return [
    ...h.map((x, i): RatePeriod => ({ ...pick(x), ...(i ? { from: h[i - 1].before } : {}), to: addDays(x.before, -1) })),
    { solo: u.rateSolo, main: u.ratePairMain, support: u.ratePairSub, ...(h.length ? { from: h[h.length - 1].before } : {}) },
  ].filter(hasRates);
}

/** Lỗi của các dòng một người: ngược ngày, chồng ngày (sheet cộng dồn tỷ lệ khi chồng) */
export function ratePeriodError(ps: RatePeriod[]): string | undefined {
  const xs = byFrom(ps);
  if (xs.some((p) => p.from && p.to && p.to < p.from)) return "Đến ngày trước Từ ngày";
  return xs.some((p, i) => i > 0 && (!p.from || !xs[i - 1].to || p.from <= xs[i - 1].to!)) ? "hai dòng chồng ngày" : undefined;
}

/** Ngược của `ratePeriods`: bảng đã kiểm → cột lưu trên tài khoản */
export function periodsToRates(ps: RatePeriod[]): Required<RateUser> {
  const rateHistory: RateChange[] = [];
  let last: Rates = NO_RATES, free = ""; // free: ngày đầu chưa có dòng nào, "" = từ đầu
  for (const p of byFrom(ps.filter(hasRates))) {
    if (p.from && p.from > free) rateHistory.push({ before: p.from, ...NO_RATES });
    last = p.to ? NO_RATES : pick(p);
    if (p.to) rateHistory.push({ before: (free = addDays(p.to, 1)), ...pick(p) });
  }
  return { rateSolo: last.solo, ratePairMain: last.main, ratePairSub: last.support, rateHistory };
}

/** So hai bảng của một người có giống nhau không */
export const ratesKey = (u: RateUser): string => JSON.stringify(ratePeriods(u).map((p) => [p.solo, p.main, p.support, p.from ?? "", p.to ?? ""]));

export interface BookingCommission {
  /** Tháng nhận hoa hồng = tháng tour kết thúc (D5) */
  month: string;
  state: CommissionState;
  /** Kế toán đã quyết toán tour — bảng lương nhắc tour chưa quyết toán, không chặn */
  settled?: boolean;
  /** Chưa nhập chi phí nào: chưa tính được lợi nhuận, để 0 thay vì lấy cả giá bán làm lãi */
  noCost?: boolean;
  profit: number;
  main: { userId: ID; rate: number; amount: number };
  support?: { userId: ID; rate: number; amount: number };
}

/**
 * Hoa hồng tính theo LN hiện tại (chi phí đang có trong Phiếu điều tour — D11).
 * - Sales chính: LN × (cặp-chính nếu có sales hỗ trợ, ngược lại solo)
 * - Sales hỗ trợ: LN × cặp-phụ của người hỗ trợ
 * - Tỷ lệ theo ngày tour kết thúc (`ratesAt`), cùng mốc với tháng nhận hoa hồng; tour đã Hoàn tất giữ số đã chụp
 * - Booking huỷ / đang giữ chỗ: chưa có hoa hồng
 * - FINAL khi tour đã kết thúc VÀ tour đã được chốt; dùng snapshot nếu đã chốt.
 */
export function bookingCommission(
  b: Booking,
  fin: Pick<BookingFinance, "profit" | "cost" | "ended">,
  users: Map<ID, User>,
): BookingCommission {
  const month = monthOf(b.endDate)!;
  const main = users.get(b.salesId);
  const support = b.supportSalesId ? users.get(b.supportSalesId) : undefined;

  if (!isSale(b)) {
    return { month, state: "NONE", profit: 0, main: { userId: b.salesId, rate: 0, amount: 0 } };
  }

  if (b.commissionSnapshot) {
    const s = b.commissionSnapshot;
    return {
      month,
      // Hoàn tất trước ngày về: số đã khoá, nhưng tới hết tour mới tính là chốt (D5)
      state: fin.ended ? "FINAL" : "ESTIMATED",
      ...(isSettled(b) ? { settled: true } : {}),
      profit: s.profit,
      main: { userId: b.salesId, rate: s.mainRate, amount: s.mainAmount },
      support: b.supportSalesId ? { userId: b.supportSalesId, rate: s.supportRate, amount: s.supportAmount } : undefined,
    };
  }

  const mine = main && ratesAt(main, b.endDate);
  const mainRate = mine ? (support ? mine.main : mine.solo) : 0;
  const supportRate = support ? ratesAt(support, b.endDate).support : 0;
  const noCost = fin.cost <= 0 && b.opsStatus !== "COMPLETED";
  const profit = noCost ? 0 : fin.profit;
  return {
    month,
    ...(noCost ? { noCost } : {}),
    state: fin.ended && b.opsStatus === "COMPLETED" ? "FINAL" : "ESTIMATED",
    profit,
    main: { userId: b.salesId, rate: mainRate, amount: profit * mainRate },
    support: b.supportSalesId ? { userId: b.supportSalesId, rate: supportRate, amount: profit * supportRate } : undefined,
  };
}

/** Phần hoa hồng người đang xem được thấy: quyền xem tất cả → cả sales chính và hỗ trợ; sales → đúng phần của mình; không có phần nào → undefined */
export function visibleCommission(c: BookingCommission, viewerId: ID, all: boolean): { main?: number; support?: number; total: number } | undefined {
  const main = all || c.main.userId === viewerId ? c.main.amount : undefined;
  const support = c.support && (all || c.support.userId === viewerId) ? c.support.amount : undefined;
  return main === undefined && support === undefined ? undefined : { main, support, total: (main ?? 0) + (support ?? 0) };
}

/** Doanh thu KPI của 1 booking (VND): giá bán land tour (VN + quốc tế), KHÔNG tính vé máy bay; đã huỷ / đang giữ chỗ = 0 */
const kpiAmount = (b: Booking): number => (isSale(b) ? bookingToVnd(b, (b.landTourVN || 0) + (b.landTourIntl || 0)) : 0);

/** Doanh thu KPI tháng: các booking CHỐT trong tháng (D5), theo sales chính */
export const kpiRevenue = (bookings: Booking[], salesId: ID, month: string): number =>
  bookings.filter((b) => b.salesId === salesId && b.closedAt.startsWith(month)).reduce((t, b) => t + kpiAmount(b), 0);

/** Thưởng KPI của mọi sales × mọi tháng chốt, khoá `<salesId>|<YYYY-MM>` — cho bảng lương */
export function kpiBonuses(bookings: Booking[], tiers: KpiTier[]): Map<string, number> {
  const revenue = new Map<string, number>();
  for (const b of bookings) {
    const k = `${b.salesId}|${b.closedAt.slice(0, 7)}`;
    revenue.set(k, (revenue.get(k) ?? 0) + kpiAmount(b));
  }
  return new Map([...revenue].map(([k, v]) => [k, kpiTier(v, tiers).bonus]));
}

export interface KpiResult {
  tier: KpiTier | null;
  bonus: number;
  /** Mức KPI tiếp theo (nếu có) */
  next: KpiTier | null;
}

export function kpiTier(revenue: number, tiers: KpiTier[]): KpiResult {
  const sorted = [...tiers].sort((a, b) => a.minRevenue - b.minRevenue);
  let tier: KpiTier | null = null;
  for (const t of sorted) if (revenue >= t.minRevenue) tier = t;
  const next = sorted.find((t) => t.minRevenue > revenue) ?? null;
  const bonus = tier ? tier.bonus + (revenue * tier.bonusPercent) / 100 : 0;
  return { tier, bonus, next };
}

/** Mốc kế tiếp của doanh thu KPI: bậc thưởng hoặc chỉ tiêu riêng (`target`), mốc nào gần hơn; null = đã qua mọi mốc */
export function kpiGoal(revenue: number, tiers: KpiTier[], target = 0): { label: string; amount: number } | null {
  return [...tiers.map((t) => ({ label: t.name, amount: t.minRevenue })), { label: "chỉ tiêu", amount: target }]
    .filter((g) => g.amount > revenue)
    .sort((a, b) => a.amount - b.amount)[0] ?? null;
}

/** 14 bậc theo sheet "KPI & Bonus" */
export const DEFAULT_KPI_TIERS: KpiTier[] = [
  { name: "KPI 1", minRevenue: 120_000_000, bonus: 200_000, bonusPercent: 0 },
  { name: "KPI 2", minRevenue: 150_000_000, bonus: 300_000, bonusPercent: 0 },
  { name: "KPI 3", minRevenue: 200_000_000, bonus: 500_000, bonusPercent: 0 },
  { name: "KPI 4", minRevenue: 250_000_000, bonus: 700_000, bonusPercent: 0 },
  { name: "KPI 5", minRevenue: 300_000_000, bonus: 900_000, bonusPercent: 0 },
  { name: "KPI 6", minRevenue: 350_000_000, bonus: 1_000_000, bonusPercent: 0 },
  { name: "KPI 7", minRevenue: 400_000_000, bonus: 1_200_000, bonusPercent: 0 },
  { name: "KPI 8", minRevenue: 450_000_000, bonus: 1_400_000, bonusPercent: 0 },
  { name: "KPI 9", minRevenue: 500_000_000, bonus: 1_800_000, bonusPercent: 0 },
  { name: "KPI 10", minRevenue: 600_000_000, bonus: 2_000_000, bonusPercent: 0 },
  { name: "KPI 11", minRevenue: 700_000_000, bonus: 3_000_000, bonusPercent: 0 },
  { name: "KPI 12", minRevenue: 800_000_000, bonus: 5_000_000, bonusPercent: 0 },
  { name: "KPI 13", minRevenue: 900_000_000, bonus: 7_000_000, bonusPercent: 0 },
  { name: "KPI 14", minRevenue: 1_000_000_000, bonus: 0, bonusPercent: 1 },
];
