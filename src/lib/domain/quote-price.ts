import { childAgeEn, type Ages } from "./guests";
import { hasChildRate, quoteTotals, singleGuestsOf, type GuestSplit, type PricedQuote, type Quote, type QuoteLine } from "./quote";

/**
 * Giá báo khách của 1 bản báo giá (đợt 1 "giá tay"):
 * - CATALOG: giá bán tính từ các dòng dịch vụ danh mục (giá vốn + % lợi nhuận) — như cũ.
 * - MANUAL: sales tự nhập bảng giá (vd. tính trên Sheet); chương trình vẫn soạn trong app.
 * Cả 2 cách hiện cùng 1 kiểu bảng giá trên chương trình gửi khách.
 */
export const PRICING_MODES = ["CATALOG", "MANUAL"] as const;
export type PricingMode = (typeof PRICING_MODES)[number];
export const PRICING_MODE_LABEL: Record<PricingMode, string> = { CATALOG: "Từ danh mục", MANUAL: "Giá tay" };

/** Đơn vị tiền của bản giá tay */
export const QUOTE_CURRENCIES = ["USD", "VND"] as const;
export type QuoteCurrency = (typeof QUOTE_CURRENCIES)[number];

/** Hạng mục giá tay → ô giá bán của booking khi chốt */
export const PRICE_LINE_CATEGORIES = ["LAND_VN", "LAND_INTL", "FLIGHT", "OTHER"] as const;
export type PriceLineCategory = (typeof PRICE_LINE_CATEGORIES)[number];
export const PRICE_LINE_CATEGORY_LABEL: Record<PriceLineCategory, string> = {
  LAND_VN: "Land tour VN", LAND_INTL: "Land tour nước ngoài", FLIGHT: "Vé máy bay", OTHER: "Khác",
};
/** Nhãn tiếng Anh mặc định trên chương trình khi sales không ghi mô tả */
export const PRICE_LINE_CATEGORY_EN: Record<PriceLineCategory, string> = {
  LAND_VN: "Land tour package", LAND_INTL: "Overseas land tour", FLIGHT: "Airfares", OTHER: "Other services",
};

export const PRICE_PER = ["PAX", "GROUP"] as const;
export type PricePer = (typeof PRICE_PER)[number];
export const PRICE_PER_LABEL: Record<PricePer, string> = { PAX: "/ khách", GROUP: "/ đoàn" };

export interface ManualPriceLine {
  category: PriceLineCategory;
  /** Mô tả gửi khách (tiếng Anh), vd "Special offer for group of 4 pax" */
  label?: string;
  /** Đơn giá theo đơn vị tiền của báo giá */
  price: number;
  per: PricePer;
  /** Số lượng: / khách → số khách áp dụng (mặc định cả đoàn); / đoàn → số lần */
  quantity: number;
}

type ManualQuote = Pick<Quote, "adults" | "children" | "usdRate" | "singleSupplement" | "singleGuests"> & { currency?: QuoteCurrency };

/** Tỷ giá VND / 1 đơn vị tiền của bản giá tay (USD: tỷ giá USD của báo giá) */
export const manualRate = (q: ManualQuote): number => ((q.currency ?? "USD") === "VND" ? 1 : q.usdRate || 0);

export const lineTotal = (l: Pick<ManualPriceLine, "price" | "quantity">) => (l.price || 0) * (l.quantity || 0);

export interface ManualTotals {
  pax: number;
  currency: QuoteCurrency;
  /** Tổng theo hạng mục, đơn vị tiền của báo giá */
  byCategory: Record<PriceLineCategory, number>;
  /** Tổng cả đoàn (gồm phụ thu phòng đơn), đơn vị tiền của báo giá */
  total: number;
  /** Giá / khách ghép đôi (không gồm phụ thu phòng đơn), đơn vị tiền của báo giá (chưa làm tròn) */
  perPax: number;
  /** Quy đổi VND (lưu vào quote để danh sách / báo cáo dùng chung với bản từ danh mục) */
  totalPrice: number;
  pricePerPax: number;
  pricePerPaxUsd: number;
}

export function manualTotals(q: ManualQuote, lines: ManualPriceLine[]): ManualTotals {
  const pax = Math.max(1, q.adults + q.children);
  const currency = q.currency ?? "USD";
  const byCategory: Record<PriceLineCategory, number> = { LAND_VN: 0, LAND_INTL: 0, FLIGHT: 0, OTHER: 0 };
  for (const l of lines) byCategory[l.category] += lineTotal(l);
  const base = byCategory.LAND_VN + byCategory.LAND_INTL + byCategory.FLIGHT + byCategory.OTHER;
  const rate = manualRate(q);
  const own = { ...q, pricingMode: "MANUAL" as const };
  const guests = singleGuestsOf(own);
  const total = base + (guests ? singleUnit(own) * guests : 0);
  const totalPrice = Math.round(total * rate);
  const pricePerPax = Math.round((base * rate) / pax);
  // Làm tròn thường như sheet
  const pricePerPaxUsd = currency === "USD" ? Math.round(base / pax) : q.usdRate > 0 ? Math.round(pricePerPax / q.usdRate) : 0;
  return { pax, currency, byCategory, total, perPax: base / pax, totalPrice, pricePerPax, pricePerPaxUsd };
}

/** Gõ giá xong mới đổi đơn vị (500 USD thành 500đ, 12 triệu thành 12 triệu USD): giá / khách vô lý → nhắc xem lại ô Đơn vị giá */
export function unitOddWarning(t: Pick<ManualTotals, "currency" | "perPax">): string | null {
  const odd = t.perPax > 0 && (t.currency === "VND" ? t.perPax < 100_000 : t.perPax > 20_000);
  return odd ? `Giá / khách ${fmtMoney(t.perPax, t.currency)} — xem lại ô Đơn vị giá` : null;
}

/** Giá bán chia theo ô của booking (VND) khi chốt từ bản giá tay. "Khác" gộp vào land tour VN. */
export function bookingPricesFromManual(q: ManualQuote, lines: ManualPriceLine[]) {
  const t = manualTotals(q, lines);
  const rate = manualRate(q);
  const landTourIntl = Math.round(t.byCategory.LAND_INTL * rate);
  const airfare = Math.round(t.byCategory.FLIGHT * rate);
  return { landTourVN: Math.max(0, t.totalPrice - landTourIntl - airfare), landTourIntl, airfare, total: t.totalPrice };
}

/** Dòng mới: / khách cho cả đoàn */
export function newPriceLine(q: Pick<Quote, "adults" | "children">, category: PriceLineCategory = "LAND_VN"): ManualPriceLine {
  return { category, label: "", price: 0, per: "PAX", quantity: Math.max(1, q.adults + q.children) };
}

/** Đổi số khách của bản giá tay: dòng "/ khách" đang tính cho cả đoàn đi theo số khách mới, dòng chỉ áp cho vài khách giữ nguyên */
export const scalePaxLines = <L extends Pick<ManualPriceLine, "per" | "quantity">>(lines: L[], from: number, to: number): L[] =>
  from === to ? lines : lines.map((l) => (l.per === "PAX" && l.quantity === from ? { ...l, quantity: to } : l));

/** Phụ thu phòng đơn / khách theo đơn vị tiền báo khách (đã làm tròn) */
export function singleUnit(q: Pick<Quote, "singleSupplement" | "usdRate"> & { pricingMode?: PricingMode; currency?: QuoteCurrency }): number {
  const rate = q.pricingMode === "MANUAL" ? ((q.currency ?? "USD") === "VND" ? 1 : q.usdRate || 0) : catalogCurrency(q) === "VND" ? 1 : q.usdRate || 0;
  return rate > 0 ? Math.round((q.singleSupplement ?? 0) / rate) : 0;
}

/** Dòng "Single supplement × 1" trên bảng giá gửi khách; không có khách ở phòng đơn → undefined */
export function singleRow(q: Pick<Quote, "adults" | "children" | "singleSupplement" | "singleGuests" | "usdRate"> & { pricingMode?: PricingMode; currency?: QuoteCurrency }): PriceRow | undefined {
  const guests = singleGuestsOf(q);
  const unit = singleUnit(q);
  return guests > 0 && unit > 0 ? { label: `Single supplement × ${guests}`, value: `${fmtMoney(unit, q.currency ?? "USD")} / person` } : undefined;
}

// ---------------- Bảng giá trên chương trình gửi khách ----------------

export interface PriceRow {
  label: string;
  /** "289 USD / person", "200 USD / group" */
  value: string;
  /** Dòng tổng */
  total?: boolean;
  /** Ghi chú nhỏ dưới giá, vd "3,672 USD for 4 pax" */
  sub?: string;
  /** Nhóm đang báo trong bảng giá theo cỡ nhóm */
  highlight?: boolean;
  /** Nhóm đang báo có trẻ em trả giá riêng: "2 adults + 1 child" — giá người lớn thấp hơn cỡ nhóm toàn người lớn */
  who?: string;
  /** Giá thay cho giá người lớn (trẻ em), không phải khoản cộng thêm */
  instead?: boolean;
}

const countEn = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Ai trả tiền trong tổng đoàn: "4 pax", "2 adults + 1 child", "15 paying guests + 1 free place" */
export const payersEn = (g: GuestSplit): string =>
  [
    ...(hasChildRate(g) ? [countEn(g.adults, "adult", "adults"), countEn(g.children, "child", "children")] : [g.foc ? countEn(g.payers, "paying guest", "paying guests") : `${g.payers} pax`]),
    ...(g.foc ? [countEn(g.foc, "free place", "free places")] : []),
  ].join(" + ");
export const childLabel = (n: number, ages?: Ages) => `Child (${childAgeEn(ages)}) × ${n}`;

/** Số lượng của dòng giá tay khi khác "/ khách cho cả đoàn" hoặc "/ đoàn × 1" */
export const lineQtyText = (l: Pick<ManualPriceLine, "per" | "quantity">, pax: number) =>
  l.per === "PAX" && l.quantity !== pax ? `× ${l.quantity} pax` : l.per === "GROUP" && l.quantity > 1 ? `× ${l.quantity}` : undefined;

export const fmtMoney = (n: number, cur: QuoteCurrency) => `${Math.round(n).toLocaleString("en-US")} ${cur}`;

/** Tiền tệ báo khách của báo giá từ danh mục: USD (mặc định) hoặc VND — giá vẫn tính bằng VND, chỉ đổi cách hiện cho khách */
export const catalogCurrency = (q: { currency?: QuoteCurrency }): "USD" | "VND" => (q.currency === "VND" ? "VND" : "USD");

/**
 * Bảng giá gửi khách — dùng chung cho cả 2 cách tính.
 * CATALOG: gộp theo nhóm (land tour / tour nước ngoài / vé máy bay), giá bán / khách theo tiền tệ báo khách, không lộ giá vốn.
 * MANUAL: đúng các dòng sales nhập.
 */
export function programPriceRows(
  q: PricedQuote & { pricingMode?: PricingMode; priceLines?: ManualPriceLine[] },
  catalogLines: QuoteLine[],
): PriceRow[] {
  const pax = Math.max(1, q.adults + q.children);
  const paxText = `${pax} pax`;
  const single = singleRow(q);
  if (q.pricingMode === "MANUAL") {
    const cur = q.currency ?? "USD";
    const lines = (q.priceLines ?? []).filter((l) => l.price > 0);
    if (!lines.length) return [];
    const t = manualTotals(q, lines);
    const rows: PriceRow[] = lines.map((l) => ({
      label: l.label?.trim() || PRICE_LINE_CATEGORY_EN[l.category],
      value: `${fmtMoney(l.price, cur)} / ${l.per === "PAX" ? "person" : "group"}`,
      sub: lineQtyText(l, pax),
    }));
    if (single) rows.push(single);
    // Mọi dòng tính / khách cho cả đoàn → tổng / khách có nghĩa; còn lại chỉ ghi tổng đoàn
    const uniform = !single && lines.every((l) => l.per === "PAX" && l.quantity === pax);
    if (lines.length > 1 || !uniform)
      rows.push(
        uniform
          ? { label: "Total package", value: `${fmtMoney(t.perPax, cur)} / person`, sub: `${fmtMoney(t.total, cur)} for ${paxText}`, total: true }
          : { label: "Total package", value: fmtMoney(t.total, cur), sub: `for ${paxText}`, total: true },
      );
    else rows[0].sub = `${fmtMoney(t.total, cur)} for ${paxText}`;
    return rows;
  }
  // CATALOG
  const t = quoteTotals(q, catalogLines);
  const { per, child, guests: g, clientTotal } = t;
  if (!per.total) return [];
  const row = (label: string, v: number): PriceRow => ({ label, value: v > 0 ? `${fmtMoney(v, per.currency)} / person` : "Free" });
  const each = (label: string, v: number): PriceRow[] => (v > 0 ? [row(label, v)] : []);
  const who = payersEn(g);
  const group: PriceRow = { label: "Total package", value: fmtMoney(clientTotal, per.currency), sub: `for ${who}`, total: true };
  if (hasChildRate(g)) {
    // Mỗi phần 1 dòng người lớn + 1 dòng trẻ em; vé máy bay trẻ em bằng người lớn thì 1 dòng chung. Chỉ có land thì khỏi nhắc tên phần
    const only = !per.overseas && !per.flight;
    const pair = (label: string, adult: number, kid: number) => (adult > 0 ? [row(`${only ? "Adult" : `${label} – adult`} × ${g.adults}`, adult), { ...row(only ? childLabel(g.children, q) : `${label} – child (${childAgeEn(q)}) × ${g.children}`, kid), instead: true }] : []);
    return [
      ...pair(PRICE_LINE_CATEGORY_EN.LAND_VN, per.land, child.land), ...pair(PRICE_LINE_CATEGORY_EN.LAND_INTL, per.overseas, child.overseas),
      ...(g.childAirPct < 100 ? pair(PRICE_LINE_CATEGORY_EN.FLIGHT, per.flight, child.flight) : each(PRICE_LINE_CATEGORY_EN.FLIGHT, per.flight)), ...(single ? [single] : []), group,
    ];
  }
  const parts = [...each(PRICE_LINE_CATEGORY_EN.LAND_VN, per.land), ...each(PRICE_LINE_CATEGORY_EN.LAND_INTL, per.overseas), ...each(PRICE_LINE_CATEGORY_EN.FLIGHT, per.flight)];
  if (single) return [...parts, single, group];
  const total: PriceRow = { label: "Total package", value: `${fmtMoney(per.total, per.currency)} / person`, sub: `${fmtMoney(clientTotal, per.currency)} for ${who}`, total: true };
  return parts.length > 1 ? [...parts, total] : [total];
}
