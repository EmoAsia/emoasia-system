import type { CoverageSkip } from "./tick-grid";
import { addDays } from "./dates";
import { MAX_MARKUP, minMarginFor } from "./finance";
import { paxOf } from "./guests";
import type { ProductCategory, Unit } from "./catalog";
import type { ISODate, Settings } from "./types";
import type { ManualPriceLine, PricingMode, QuoteCurrency } from "./quote-price";
import type { PaxTier } from "./quote-tiers";

/**
 * Báo giá (D2): RV1, RV2… của 1 request. Giá vốn từng dòng là snapshot lúc báo.
 * Giá bán = giá vốn × (1 + % lãi) như Bảng tính giá trên sheet: % lãi của báo giá tính trên giá vốn. Booking, báo cáo tính margin trên giá bán,
 * nên báo giá 17% cho booking margin 14,5% (`marginFromMarkup`).
 */
export const QUOTE_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "DECLINED"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = { DRAFT: "Nháp", SENT: "Đã gửi khách", ACCEPTED: "Khách chốt", DECLINED: "Không dùng" };
/** Nhãn trong chương trình của booking: ACCEPTED = bản đã khoá làm (hoặc từng là) bản chính */
export const BOOKING_QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = { ...QUOTE_STATUS_LABEL, ACCEPTED: "Đã chốt" };

export const REV_NAME_MAX = 60;
/** Chuẩn hoá tên revision: gộp khoảng trắng, cắt độ dài; trống = undefined */
export const cleanRevName = (s: unknown): string | undefined => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, REV_NAME_MAX).trim() : "") || undefined;

export interface Quote {
  id: string;
  /** Chủ của bản: request (lịch sử chào giá) HOẶC booking (chương trình của booking) — đúng 1 trong 2 */
  requestId?: string;
  bookingId?: string;
  revision: number;
  /** Tên revision sales đặt ("Bản 4 sao") — nội bộ, không hiện cho khách */
  revName?: string;
  status: QuoteStatus;
  title?: string;
  startDate?: ISODate;
  adults: number;
  children: number;
  /** Mốc tuổi lúc tạo bản (db/0194, guests.ts) */
  childFrom?: number;
  adultFrom?: number;
  /** Vé máy bay trẻ em bằng bao nhiêu % người lớn, chụp lúc tạo bản */
  childAirPct?: number;
  /** Em bé: miễn phí, không tính vào số khách (db/0186) */
  infants?: number;
  /** Khách miễn phí (trưởng đoàn, FOC), nằm trong số người lớn: vẫn tính vốn, không trả tiền */
  foc?: number;
  /** Trẻ em trả bao nhiêu % giá land người lớn; trống (bản trước 12/2026) = 100 */
  childPct?: number;
  rooms: number;
  marginLand: number;
  marginFlight: number;
  marginOverseas: number;
  usdRate: number;
  /** Phụ thu phòng đơn / khách (VND, giá bán) */
  singleSupplement?: number;
  /** Số khách ở phòng đơn: > 0 thì phụ thu cộng vào tổng đoàn (db/0163) */
  singleGuests?: number;
  note?: string;
  totalCost: number;
  totalPrice: number;
  pricePerPax: number;
  pricePerPaxUsd: number;
  sentAt?: string;
  createdById?: string;
  createdAt: string;
  updatedAt: string;
  // --- Chương trình gửi khách (D3) ---
  introEn?: string;
  showPrice?: boolean;
  validUntil?: ISODate;
  shareToken?: string;
  viewCount?: number;
  firstViewedAt?: string;
  lastViewedAt?: string;
  // --- Khách xác nhận (D4) ---
  customerConfirmedAt?: string;
  customerConfirmName?: string;
  customerConfirmNote?: string;
  /** Ngày tour đổi sau khi khách xác nhận (db/0170) — chưa xác nhận lại thì link hỏi lại */
  datesChangedAt?: string;
  // --- Giá tay (quote-price.ts) ---
  /** Mặc định CATALOG (bản cũ) */
  pricingMode?: PricingMode;
  currency?: QuoteCurrency;
  priceLines?: ManualPriceLine[];
  /** Giá theo cỡ nhóm khác (quote-tiers.ts) */
  paxTiers?: PaxTier[];
  /** Soạn từ tour / chương trình mẫu nào */
  sourceTourProductId?: string;
  /** % cọc trên land tour của báo giá này; trống = theo Thông số kinh doanh */
  depositPercent?: number;
  /** D24: Itinerary soạn trong app (BUILDER, mặc định) hay link ngoài (LINK, vd. Drive) */
  itinerarySource?: ItinerarySource;
  itineraryUrl?: string;
  /** Bảng tick: ô thiếu dịch vụ đã đánh dấu không cần (tick-grid.ts) */
  coverageSkips?: CoverageSkip[];
}

export const ITINERARY_SOURCES = ["BUILDER", "LINK"] as const;
export type ItinerarySource = (typeof ITINERARY_SOURCES)[number];
export const ITINERARY_SOURCE_LABEL: Record<ItinerarySource, string> = { BUILDER: "Itinerary builder", LINK: "Link ngoài" };

/** Link itinerary ngoài của 1 revision (chỉ khi nguồn là link và có link) */
export const itineraryLink = (q: Pick<Quote, "itinerarySource" | "itineraryUrl"> | undefined) =>
  q?.itinerarySource === "LINK" && q.itineraryUrl ? q.itineraryUrl : undefined;

/** VND → USD, làm tròn thường như Bảng tính giá trên sheet */
export function toUsd(vnd: number, rate: number): number {
  if (!(rate > 0) || !vnd) return 0;
  return Math.round(vnd / rate);
}

export interface QuoteDay {
  id?: string;
  quoteId?: string;
  dayNo: number;
  title?: string;
  meals?: string;
  overnight?: string;
  /** Overnight: nơi nghỉ đêm (bảng city); ngày cuối = nơi kết thúc. overnight (chữ) suy ra từ đây lúc lưu */
  cityId?: string;
  /** Destinations: các thành phố đi trong ngày (chọn nhiều) — lọc dịch vụ theo các thành phố này + Overnight */
  destCityIds?: string[];
  descriptionEn?: string;
  imageUrl?: string;
}

export interface QuoteLine {
  id?: string;
  quoteId?: string;
  /** null/undefined = dịch vụ chung cả tour */
  dayNo?: number | null;
  sort: number;
  productId?: string | null;
  category: ProductCategory;
  name: string;
  unit: Unit;
  unitCost: number;
  /** Giá vốn sales sửa tay (khác giá danh mục): đổi ngày / số khách / Cập nhật giá không đụng tới */
  costManual?: boolean;
  quantity: number;
  /** Số lần / số đêm / số ngày */
  times: number;
  /** 1 đơn vị cho mỗi N khách (thuyền, cano…): số lượng = ceil(số khách / N); không có = tự tính theo nhóm / số cố định */
  perPax?: number | null;
  /** Xe tính theo km: số km của dòng (trống = km định mức của sản phẩm); đổi km → giá vốn đổi theo tỉ lệ */
  km?: number | null;
  note?: string;
}

export type PriceGroup = "LAND" | "FLIGHT" | "OVERSEAS";
export const PRICE_GROUP_LABEL: Record<PriceGroup, string> = { LAND: "Land tour", FLIGHT: "Vé máy bay / tàu", OVERSEAS: "Tour nước ngoài" };
export const priceGroup = (c: ProductCategory): PriceGroup => (c === "FLIGHT" ? "FLIGHT" : c === "OVERSEAS_TOUR" ? "OVERSEAS" : "LAND");

export const lineAmount = (l: Pick<QuoteLine, "unitCost" | "quantity" | "times">) => (l.unitCost || 0) * (l.quantity || 0) * (l.times || 0);

/** Ngày thực của ngày thứ n (tự cập nhật khi đổi ngày đến) */
export const dayDate = (start: ISODate | undefined, dayNo: number): ISODate | undefined => (start ? addDays(start, dayNo - 1) : undefined);

/** Mặc định: land theo số khách (17% / 15% / 12% như Settings), vé MB 8%, tour nước ngoài 10% */
export function defaultMargins(pax: number, s: Pick<Settings, "minMarginB2C" | "minMarginGroup10" | "minMarginGroup20">) {
  return { marginLand: minMarginFor(pax, s), marginFlight: 8, marginOverseas: 10 };
}

/** Số lượng mặc định khi thêm dòng theo đơn vị tính */
export function defaultQuantity(unit: Unit, q: Pick<Quote, "adults" | "children" | "rooms">): number {
  if (unit === "PAX" || unit === "TICKET" || unit === "MEAL") return q.adults + q.children;
  if (unit === "ROOM_NIGHT") return Math.max(1, q.rooms);
  return 1;
}

const sell = (cost: number, markupPct: number) => cost * (1 + markupPct / 100);

/** % giá trẻ em của báo giá mới khi Thông số kinh doanh chưa đặt */
export const DEFAULT_CHILD_PCT = 50;

/** Phần của báo giá quyết định ai trả bao nhiêu */
export type PayingQuote = Pick<Quote, "adults" | "children" | "foc" | "childPct" | "childAirPct" | "pricingMode">;

/** Đoàn chia theo cách trả tiền */
export interface GuestSplit {
  /** Khách tính vốn (gồm khách miễn phí) */
  pax: number;
  /** Người lớn trả đủ */
  adults: number;
  children: number;
  foc: number;
  childPct: number;
  childAirPct: number;
  /** Số phần chia giá vé máy bay: người lớn 1, trẻ em theo % vé */
  airShares: number;
  /** Số phần chia giá land: người lớn 1, trẻ em theo % */
  shares: number;
  /** Người trả tiền */
  payers: number;
}

/**
 * MỘT chỗ quyết định ai trả bao nhiêu — trang khách, booking, invoice, cỡ nhóm đều đi qua đây.
 * Giá tay: sales tự nhập từng dòng nên không có % trẻ em, khách miễn phí. Luôn còn ít nhất 1 người lớn trả tiền.
 */
export function guestSplit(q: PayingQuote): GuestSplit {
  const pax = Math.max(1, paxOf(q)), children = Math.min(q.children, pax);
  const manual = q.pricingMode === "MANUAL";
  const foc = manual ? 0 : Math.min(Math.max(0, Math.round(q.foc ?? 0)), Math.max(0, pax - children - 1));
  const childPct = manual ? 100 : Math.min(100, Math.max(0, q.childPct ?? 100));
  const childAirPct = manual ? 100 : Math.min(100, Math.max(0, q.childAirPct ?? 100));
  const adults = pax - children - foc;
  return { pax, adults, children, foc, childPct, childAirPct, shares: adults + (children * childPct) / 100, airShares: adults + (children * childAirPct) / 100, payers: adults + children };
}

/** Số khách miễn phí khi đoàn đổi cỡ: đông hơn thì giữ, ít hơn thì không còn suất miễn phí */
export const focFor = (q: PayingQuote, pax: number): number => (pax >= paxOf(q) ? guestSplit(q).foc : 0);

/** % giá trẻ em đang áp dụng, kể cả khi đoàn chưa có trẻ em */
export const childPctOf = (q: PayingQuote) => guestSplit(q).childPct;

/** Giá trẻ em của báo giá có khác người lớn không (land hoặc vé máy bay), kể cả khi đoàn chưa có trẻ */
export const childPricedApart = (q: PayingQuote): boolean => { const g = guestSplit(q); return g.childPct < 100 || g.childAirPct < 100; };

/** Trẻ em trả khác người lớn → bảng giá, invoice có dòng riêng */
export const hasChildRate = (g: Pick<GuestSplit, "children" | "childPct" | "childAirPct">) => g.children > 0 && (g.childPct < 100 || g.childAirPct < 100);

/** Đơn vị của giá / khách trong app: đoàn có giá trẻ em thì `pricePerPax` là giá người lớn */
export const priceUnit = (q: PayingQuote) => (hasChildRate(guestSplit(q)) ? "người lớn" : "khách");

/** Số khách cần nửa phòng: trẻ em trả giá trẻ em ngủ chung với bố mẹ, không thêm phòng */
export const bedGuests = (q: PayingQuote): number => { const g = guestSplit(q); return g.childPct < 100 ? g.pax - g.children : g.pax; };

/** Giá / khách ghép đôi khách thấy trên báo giá, theo tiền tệ báo khách — đã làm tròn, các phần cộng lại đúng tổng */
export interface PaxPrice {
  currency: QuoteCurrency;
  /** VND / 1 đơn vị tiền */
  rate: number;
  land: number;
  overseas: number;
  flight: number;
  total: number;
  /** Phụ thu phòng đơn / khách */
  single: number;
}

/** Giá trẻ em: land + tour nước ngoài theo % land, vé máy bay theo % vé */
export function childPrice<P extends Pick<PaxPrice, "land" | "overseas" | "flight" | "total">>(per: P, childPct: number, childAirPct = 100): P {
  const land = Math.round((per.land * childPct) / 100), overseas = Math.round((per.overseas * childPct) / 100), flight = Math.round((per.flight * childAirPct) / 100);
  return { ...per, land, overseas, flight, total: land + overseas + flight };
}

export interface QuoteTotals {
  pax: number;
  cost: Record<PriceGroup, number>;
  price: Record<PriceGroup, number>;
  /** Phụ thu phòng đơn của cả đoàn (0 khi không có khách ở phòng đơn) */
  singleCost: number;
  singlePrice: number;
  totalCost: number;
  /** Tổng khách trả (VND) = giá đã làm tròn × số người lớn trả tiền + giá trẻ em × số trẻ + phụ thu phòng đơn */
  totalPrice: number;
  profit: number;
  marginPct: number | null;
  /** Giá / khách, là giá người lớn (VND); báo giá USD: số USD × tỷ giá */
  pricePerPax: number;
  pricePerPaxUsd: number;
  totalUsd: number;
  /** Tổng khách trả theo tiền tệ báo khách */
  clientTotal: number;
  /** Giá / khách (người lớn) theo tiền tệ báo khách, tách theo phần */
  per: PaxPrice;
  /** Giá trẻ em; bằng `per` khi trẻ em trả như người lớn */
  child: PaxPrice;
  guests: GuestSplit;
  byDay: Map<number | null, number>;
  warnings: string[];
}

type SleepLine = Pick<QuoteLine, "category" | "unit"> & { name?: string; dayNo?: number | null; times?: number; quantity?: number };
/**
 * Dòng phòng / cabin mà khách ở phòng đơn trả thêm: mỗi đêm một dòng. Cùng đêm có nhiều hạng phòng (1 phòng đôi + 1 phòng gia đình), giường phụ
 * thì lấy hạng nhiều phòng nhất, không cộng dồn. Dòng chưa xếp ngày thì luôn tính.
 */
function singleLines<L extends SleepLine>(lines: L[]): Set<L> {
  const extra = (l: L) => /giường phụ|extra bed|ăn sáng|phụ thu/i.test(l.name ?? "");
  const sleeps = lines.filter((l) => ((l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT") || (l.category === "CRUISE" && l.unit === "PAX"));
  const out = new Set<L>(), taken = new Set<number>();
  for (const l of [...sleeps].sort((a, b) => Number(extra(a)) - Number(extra(b)) || (b.quantity ?? 0) - (a.quantity ?? 0))) {
    const nights = l.dayNo ? Array.from({ length: Math.max(1, Math.round(l.times || 1)) }, (_, i) => l.dayNo! + i) : [];
    if (nights.some((d) => taken.has(d))) continue;
    nights.forEach((d) => taken.add(d));
    out.add(l);
  }
  return out;
}

/**
 * Giá vốn phụ thu phòng đơn / khách (như sheet): khách sạn / du thuyền tính theo phòng/đêm — giá phòng ÷ 2 × số đêm;
 * du thuyền tính theo khách (giá / khách ở cabin đôi) — khách đi 1 mình trả thêm đúng 1 suất: giá / khách × số đêm (giá theo cabin: chia số khách / cabin).
 */
export function singleSupplementCost(lines: (SleepLine & Pick<QuoteLine, "unitCost" | "times" | "perPax">)[]): number {
  return [...singleLines(lines)].reduce((t, l) => {
    const room = (l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT";
    const cabin = l.category === "CRUISE" && l.unit === "PAX";
    return room ? t + ((l.unitCost || 0) / 2) * (l.times || 0) : cabin ? t + ((l.unitCost || 0) / Math.max(1, l.perPax || 1)) * (l.times || 0) : t;
  }, 0);
}

/** Giá bán phụ thu phòng đơn / khách: cùng % lãi land, làm tròn đến đồng như sheet */
export const singleSupplementSell = (cost: number, marginLand: number): number => (cost > 0 ? Math.round(sell(cost, marginLand)) : 0);

/**
 * Số khách ở phòng đơn trả thêm phụ thu (không quá số khách của đoàn). Từ danh mục, đoàn 1 khách: giá đã tính đủ phòng, không có phụ thu;
 * giá tay thì sales có thể tách riêng dòng phụ thu cho khách đi một mình.
 */
export function singleGuestsOf(q: Pick<Quote, "adults" | "children" | "singleGuests" | "pricingMode">): number {
  const pax = q.adults + q.children;
  return pax <= 1 && q.pricingMode !== "MANUAL" ? 0 : Math.min(Math.max(0, Math.round(q.singleGuests ?? 0)), pax);
}

/**
 * Dòng dịch vụ kể cả nửa phòng của khách ở phòng đơn — để so vốn báo giá với phiếu điều tour (phiếu đặt đủ phòng).
 * Tổng tăng thêm = `singleCost` của `quoteTotals`.
 */
export function linesWithSingles<L extends QuoteLine>(q: Pick<Quote, "adults" | "children" | "singleGuests">, lines: L[]): L[] {
  const guests = singleGuestsOf(q);
  if (!guests) return lines;
  const paid = singleLines(lines);
  return lines.map((l) => {
    if (!paid.has(l)) return l;
    const room = (l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT";
    const cabin = l.category === "CRUISE" && l.unit === "PAX";
    return room ? { ...l, quantity: l.quantity + guests / 2 } : cabin ? { ...l, quantity: l.quantity + guests / Math.max(1, l.perPax || 1) } : l;
  });
}

/** Đoàn lẻ tính nửa phòng: vốn thêm khi đặt đủ phòng (như phiếu điều tour) mà không ai trả phụ thu phòng đơn; 0 = đang tính đủ phòng */
export const halfRoomCost = (lines: Pick<QuoteLine, "category" | "unit" | "unitCost" | "quantity" | "times">[]): number =>
  lines.reduce((t, l) => (l.unit === "ROOM_NIGHT" && (l.category === "HOTEL" || l.category === "CRUISE") ? t + (Math.ceil(l.quantity || 0) - (l.quantity || 0)) * (l.unitCost || 0) * (l.times || 0) : t), 0);

/** Phần của báo giá quyết định giá bán */
export type PricedQuote = Pick<Quote, "adults" | "children" | "foc" | "childPct" | "childAirPct" | "childFrom" | "adultFrom" | "marginLand" | "marginFlight" | "marginOverseas" | "usdRate" | "currency" | "singleSupplement" | "singleGuests">;

/**
 * Tổng của báo giá từ danh mục. Giá bán = vốn / (1 − % lãi), chia theo cách trả tiền (`guestSplit`: người lớn 1 phần, trẻ em theo %, khách miễn phí 0)
 * rồi làm tròn thường theo tiền tệ báo khách (USD: đến đô). Vốn và lãi của đoàn không đổi khi đổi % trẻ em, chỉ đổi cách chia.
 * Mọi tổng (trang khách, booking, invoice) = giá / khách ĐÃ LÀM TRÒN × số khách trả — khách nhân ra đúng số phải trả.
 */
export function quoteTotals(
  q: PricedQuote,
  lines: QuoteLine[],
  minMargin?: number,
): QuoteTotals {
  const g = guestSplit({ ...q, pricingMode: "CATALOG" }), { pax } = g;
  const cost: Record<PriceGroup, number> = { LAND: 0, FLIGHT: 0, OVERSEAS: 0 };
  const byDay = new Map<number | null, number>();
  for (const l of lines) {
    const a = lineAmount(l);
    cost[priceGroup(l.category)] += a;
    const k = l.dayNo ?? null;
    byDay.set(k, (byDay.get(k) ?? 0) + a);
  }
  const price: Record<PriceGroup, number> = {
    LAND: sell(cost.LAND, q.marginLand),
    FLIGHT: sell(cost.FLIGHT, q.marginFlight),
    OVERSEAS: sell(cost.OVERSEAS, q.marginOverseas),
  };
  // Báo khách bằng USD (mặc định) hay VND; chưa có tỷ giá thì tính VND
  const currency: QuoteCurrency = q.currency === "VND" || !(q.usdRate > 0) ? "VND" : "USD";
  const rate = currency === "USD" ? q.usdRate : 1;
  const total = Math.round(((price.LAND + price.OVERSEAS) / g.shares + price.FLIGHT / g.airShares) / rate);
  const flight = Math.round(price.FLIGHT / g.airShares / rate);
  const overseas = Math.round(price.OVERSEAS / g.shares / rate);
  // Khách ở phòng đơn trả thêm phụ thu: vào tổng đoàn, không vào giá / khách (giá ghép đôi)
  const guests = singleGuestsOf(q);
  const per: PaxPrice = { currency, rate, land: Math.max(0, total - flight - overseas), overseas, flight, total, single: Math.round((q.singleSupplement ?? 0) / rate) };
  const child = childPrice(per, g.childPct, g.childAirPct);
  // Nửa phòng còn lại là vốn thật dù chưa thu phụ thu
  const singleCost = guests ? singleSupplementCost(lines) * guests : 0;
  const singlePrice = Math.round(per.single * guests * rate);
  const totalCost = cost.LAND + cost.FLIGHT + cost.OVERSEAS + singleCost;
  const pricePerPax = Math.round(total * rate);
  const clientTotal = total * g.adults + child.total * g.children + per.single * guests;
  const totalPrice = Math.round(clientTotal * rate);
  const pricePerPaxUsd = currency === "USD" ? total : toUsd(total, q.usdRate);
  const totalUsd = currency === "USD" ? clientTotal : toUsd(clientTotal, q.usdRate);
  const profit = totalPrice - totalCost;
  const marginPct = totalPrice > 0 ? (profit / totalPrice) * 100 : null;
  const warnings: string[] = [];
  if (minMargin !== undefined && cost.LAND > 0 && q.marginLand < minMargin) warnings.push(`Lợi nhuận land ${q.marginLand}% thấp hơn mức tối thiểu ${minMargin}% cho ${pax} khách`);
  if (lines.some((l) => !l.unitCost)) warnings.push(`${lines.filter((l) => !l.unitCost).length} dòng chưa có giá vốn`);
  return { pax, cost, price, singleCost, singlePrice, totalCost, totalPrice, profit, marginPct, pricePerPax, pricePerPaxUsd, totalUsd, clientTotal, per, child, guests: g, byDay, warnings };
}

/**
 * % lãi land để giá người lớn đúng bằng `perPax` (tiền tệ báo khách, chưa gồm phụ thu phòng đơn) với vốn hiện tại — giá đã thoả thuận, vốn tính lại.
 * undefined = không có vốn land, hoặc giá thấp hơn vốn (không có % lãi nào ra được giá đó).
 */
export function marginForPrice(q: PricedQuote, lines: QuoteLine[], perPax: number): number | undefined {
  const t = quoteTotals(q, lines);
  const land = (perPax * t.per.rate - t.price.FLIGHT / t.guests.airShares) * t.guests.shares - t.price.OVERSEAS;
  const m = t.cost.LAND > 0 ? Math.round((land / t.cost.LAND - 1) * 10_000) / 100 : -1;
  return m >= 0 && m <= MAX_MARKUP ? m : undefined;
}

/** Giá người lớn ứng với tổng đoàn đã thoả thuận (tiền tệ báo khách, gồm phụ thu phòng đơn) */
export function adultPriceFor(q: PricedQuote, lines: QuoteLine[], groupTotal: number): number {
  const { per, guests: g } = quoteTotals(q, lines);
  return Math.round((groupTotal - per.single * singleGuestsOf(q) - per.flight * g.airShares) / g.shares + per.flight);
}

/** Số ngày tối đa của 1 báo giá (giống lúc tạo báo giá) */
export const MAX_QUOTE_DAYS = 60;

/** % lãi trên giá vốn thực tế của cả đoàn (đã làm tròn giá) */
export const markupPct = (t: { profit: number; totalCost: number }): number | null => (t.totalCost > 0 ? (t.profit / t.totalCost) * 100 : null);

/** Giá bán (VND) chia theo ô của booking khi chốt: đúng các dòng khách thấy × số khách trả; phụ thu phòng đơn cộng vào land tour VN */
export function bookingPricesFromQuote(q: PricedQuote, lines: QuoteLine[]): { landTourVN: number; landTourIntl: number; airfare: number; total: number } {
  const { per, child, guests: g, totalPrice } = quoteTotals(q, lines);
  const airfare = Math.round((per.flight * g.adults + child.flight * g.children) * per.rate);
  const landTourIntl = Math.round((per.overseas * g.adults + child.overseas * g.children) * per.rate);
  return { landTourVN: Math.max(0, totalPrice - airfare - landTourIntl), landTourIntl, airfare, total: totalPrice };
}

/** Tình trạng báo giá của 1 request — để hiện nhãn trên danh sách / pipeline */
export const QUOTE_STATE_LABEL = {
  NONE: "Chưa có báo giá",
  DRAFT: "Đang soạn (nháp)",
  SENT: "Đã gửi, khách chưa mở",
  VIEWED: "Khách đã xem",
  ACCEPTED: "Khách đã xác nhận",
} as const;
export type QuoteState = keyof typeof QUOTE_STATE_LABEL;

export interface QuoteBadge {
  quoteId: string;
  state: Exclude<QuoteState, "NONE">;
  /** "RV2 · Đã gửi · khách xem 3 lần" */
  label: string;
  tone: "green" | "blue" | "amber" | "gray";
}

/**
 * Báo giá đại diện của request: báo giá khách đã chốt, nếu không thì bản mới nhất (bỏ bản "Không dùng").
 * Bản nháp mới hơn bản đã gửi vẫn ưu tiên hiện bản đã gửi + ghi chú có nháp.
 */
export function quoteBadge(quotes: Pick<Quote, "id" | "revision" | "status" | "shareToken" | "viewCount" | "customerConfirmedAt">[]): QuoteBadge | null {
  const live = quotes.filter((q) => q.status !== "DECLINED").sort((a, b) => b.revision - a.revision);
  if (!live.length) return null;
  const accepted = live.find((q) => q.status === "ACCEPTED" || q.customerConfirmedAt);
  if (accepted) return { quoteId: accepted.id, state: "ACCEPTED", label: `RV${accepted.revision} · Khách đã xác nhận`, tone: "green" };
  const sent = live.find((q) => q.status === "SENT");
  const draft = live.find((q) => q.status === "DRAFT" && (!sent || q.revision > sent.revision));
  const more = draft ? ` · đang soạn RV${draft.revision}` : "";
  if (sent) {
    const v = sent.viewCount ?? 0;
    if (v > 0) return { quoteId: draft?.id ?? sent.id, state: "VIEWED", label: `RV${sent.revision} · khách xem ${v} lần${more}`, tone: "blue" };
    if (sent.shareToken) return { quoteId: draft?.id ?? sent.id, state: "SENT", label: `RV${sent.revision} · đã gửi, khách chưa mở${more}`, tone: "amber" };
    return { quoteId: draft?.id ?? sent.id, state: "SENT", label: `RV${sent.revision} · đã gửi${more}`, tone: "blue" };
  }
  return { quoteId: live[0].id, state: "DRAFT", label: `RV${live[0].revision} · nháp`, tone: "gray" };
}
