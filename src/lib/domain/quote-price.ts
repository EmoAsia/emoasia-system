import { quoteTotals, singleGuestsOf, toUsd, type Quote, type QuoteLine, type QuoteRounding } from "./quote";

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
  LAND_VN: "Land tour package", LAND_INTL: "Overseas land tour", FLIGHT: "International airfares", OTHER: "Other services",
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

/** Tỉ giá VND / 1 đơn vị tiền của bản giá tay (USD: tỉ giá USD của báo giá) */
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
  const guests = singleGuestsOf(q);
  const total = base + (guests ? singleUnit({ ...q, pricingMode: "MANUAL" }) * guests : 0);
  const totalPrice = Math.round(total * rate);
  const pricePerPax = Math.round((base * rate) / pax);
  // Làm tròn thường như sheet
  const pricePerPaxUsd = currency === "USD" ? Math.round(base / pax) : q.usdRate > 0 ? Math.round(pricePerPax / q.usdRate) : 0;
  return { pax, currency, byCategory, total, perPax: base / pax, totalPrice, pricePerPax, pricePerPaxUsd };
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
}

/** Số lượng của dòng giá tay khi khác "/ khách cho cả đoàn" hoặc "/ đoàn × 1" */
export const lineQtyText = (l: Pick<ManualPriceLine, "per" | "quantity">, pax: number) =>
  l.per === "PAX" && l.quantity !== pax ? `× ${l.quantity} pax` : l.per === "GROUP" && l.quantity > 1 ? `× ${l.quantity}` : undefined;

export const fmtMoney = (n: number, cur: QuoteCurrency) => `${Math.round(n).toLocaleString("en-US")} ${cur}`;

/** Tiền tệ báo khách của báo giá từ danh mục: USD (mặc định) hoặc VND — giá vẫn tính bằng VND, chỉ đổi cách hiện cho khách */
export const catalogCurrency = (q: { currency?: QuoteCurrency }): "USD" | "VND" => (q.currency === "VND" ? "VND" : "USD");

/** Giá / khách VND làm tròn thường như sheet (đến đồng) */
export function catalogVndPerPax(vnd: number, pax: number, rounding?: QuoteRounding): number {
  const v = vnd / Math.max(1, pax);
  void rounding;
  return Math.round(v);
}

/**
 * Bảng giá gửi khách — dùng chung cho cả 2 cách tính.
 * CATALOG: gộp theo nhóm (land tour / tour nước ngoài / vé máy bay), giá bán / khách bằng USD, không lộ giá vốn.
 * MANUAL: đúng các dòng sales nhập.
 */
export function programPriceRows(
  q: Pick<Quote, "adults" | "children" | "usdRate" | "marginLand" | "marginFlight" | "marginOverseas" | "pricePerPaxUsd" | "rounding" | "singleSupplement" | "singleGuests"> & {
    pricingMode?: PricingMode; currency?: QuoteCurrency; priceLines?: ManualPriceLine[];
  },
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
  if (!q.pricePerPaxUsd) return [];
  const t = quoteTotals(q, catalogLines);
  // Tiền tệ báo khách VND (khách Việt): giá / khách VND theo cách làm tròn của báo giá
  if (catalogCurrency(q) === "VND") {
    const perVnd = (vnd: number) => catalogVndPerPax(vnd, pax, q.rounding);
    const flightV = t.price.FLIGHT > 0 ? perVnd(t.price.FLIGHT) : 0;
    const overseasV = t.price.OVERSEAS > 0 ? perVnd(t.price.OVERSEAS) : 0;
    const landV = Math.max(0, t.pricePerPax - flightV - overseasV);
    const partsV: PriceRow[] = [];
    if (landV > 0) partsV.push({ label: PRICE_LINE_CATEGORY_EN.LAND_VN, value: `${fmtMoney(landV, "VND")} / person` });
    if (overseasV > 0) partsV.push({ label: PRICE_LINE_CATEGORY_EN.LAND_INTL, value: `${fmtMoney(overseasV, "VND")} / person` });
    if (flightV > 0) partsV.push({ label: PRICE_LINE_CATEGORY_EN.FLIGHT, value: `${fmtMoney(flightV, "VND")} / person` });
    if (single) return [...partsV, single, { label: "Total package", value: fmtMoney(t.totalPrice, "VND"), sub: `for ${paxText}`, total: true }];
    const totalV: PriceRow = { label: "Total package", value: `${fmtMoney(t.pricePerPax, "VND")} / person`, sub: `${fmtMoney(t.totalPrice, "VND")} for ${paxText}`, total: true };
    return partsV.length > 1 ? [...partsV, totalV] : [totalV];
  }
  const perUsd = (vnd: number) => toUsd(vnd / pax, q.usdRate, q.rounding);
  const flight = t.price.FLIGHT > 0 ? perUsd(t.price.FLIGHT) : 0;
  const overseas = t.price.OVERSEAS > 0 ? perUsd(t.price.OVERSEAS) : 0;
  const land = Math.max(0, q.pricePerPaxUsd - flight - overseas);
  const parts: PriceRow[] = [];
  if (land > 0) parts.push({ label: PRICE_LINE_CATEGORY_EN.LAND_VN, value: `${fmtMoney(land, "USD")} / person` });
  if (overseas > 0) parts.push({ label: PRICE_LINE_CATEGORY_EN.LAND_INTL, value: `${fmtMoney(overseas, "USD")} / person` });
  if (flight > 0) parts.push({ label: PRICE_LINE_CATEGORY_EN.FLIGHT, value: `${fmtMoney(flight, "USD")} / person` });
  if (single) return [...parts, single, { label: "Total package", value: fmtMoney(t.totalUsd, "USD"), sub: `for ${paxText}`, total: true }];
  const total: PriceRow = { label: "Total package", value: `${fmtMoney(q.pricePerPaxUsd, "USD")} / person`, sub: `${fmtMoney(t.totalUsd, "USD")} for ${paxText}`, total: true };
  return parts.length > 1 ? [...parts, total] : [total];
}
