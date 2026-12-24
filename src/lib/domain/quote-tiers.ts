import { guideDays, swapVehicles, syncAuto, type ProductGroup, type VehicleRule } from "./quote-auto";
import { quoteTotals, singleGuestsOf, toUsd, type Quote, type QuoteLine, type QuoteRounding } from "./quote";
import { PRICE_LINE_CATEGORY_EN, catalogCurrency, catalogVndPerPax, fmtMoney, lineQtyText, manualRate, manualTotals, programPriceRows, singleRow, singleUnit, type ManualPriceLine, type PriceRow, type QuoteCurrency } from "./quote-price";

/**
 * Giá theo cỡ nhóm (đợt 2): ngoài nhóm đang báo (adults + children), báo giá có thể kèm giá land tour / khách
 * cho các cỡ nhóm khác. Vé máy bay tính / khách nên không đổi theo cỡ nhóm.
 * - Từ danh mục: app tự tính lại theo danh mục (giá theo khoảng khách, số lượng, phòng, % lợi nhuận tối thiểu theo cỡ nhóm);
 *   sales sửa tay được (auto = false).
 * - Giá tay: sales tự nhập giá land tour / khách cho từng cỡ nhóm.
 */
export interface PaxTier {
  pax: number;
  /** Giá land tour / khách: từ danh mục = USD; giá tay = đơn vị của báo giá */
  price: number;
  /** Từ danh mục: app tự tính lúc lưu. false = sales nhập tay */
  auto?: boolean;
  /** Phần tour nước ngoài / khách (USD) đã nằm trong `price` — chụp lúc lưu, chỉ có ở cỡ nhóm tự tính */
  overseas?: number;
}

export const MAX_TIERS = 8;

type CatalogQuote = Pick<Quote, "singleGuests" | "adults" | "children" | "rooms" | "marginLand" | "marginFlight" | "marginOverseas" | "usdRate" | "rounding">;

export interface CatalogTierResult {
  pax: number;
  /** Giá / khách gồm cả vé máy bay, USD */
  pricePerPaxUsd: number;
  /** Land tour (gồm tour nước ngoài) / khách, USD */
  landPerPaxUsd: number;
  /** Phần tour nước ngoài / khách (nằm trong landPerPaxUsd), USD */
  overseasPerPaxUsd: number;
  /** Vé máy bay / khách, USD */
  flightPerPaxUsd: number;
  /** % lợi nhuận trên giá bán (để sales thấy cỡ nhóm nào lãi thấp) */
  marginPct: number | null;
  marginLand: number;
  /** Tổng giá vốn cả đoàn (VND) — để tính % lợi nhuận khi sales sửa tay giá */
  totalCost: number;
}

const ceilUsd = (vnd: number, pax: number, rate: number, rounding?: QuoteRounding) => toUsd(vnd / pax, rate, rounding);

/**
 * Tính giá báo giá từ danh mục cho `n` khách:
 * - dòng tính theo khách / vé / bữa có số lượng = số khách đang báo → đổi thành n; phòng/đêm có số lượng = số phòng → ceil(n / 2);
 *   số lượng đã sửa tay giữ nguyên;
 * - giá vốn chọn lại theo khoảng khách của danh mục (`repick`), không có thì giữ giá đã báo;
 * - % lợi nhuận land = % đang báo + chênh lệch mức tối thiểu theo cỡ nhóm (`minMargin`) — giữ phần sales cộng thêm.
 */
export function catalogTier(
  q: CatalogQuote,
  lines: QuoteLine[],
  n: number,
  opts: { repick?: (l: QuoteLine, pax: number) => number | undefined; minMargin?: (pax: number) => number; groupOf?: (productId: string) => ProductGroup | undefined; vehicleRules?: VehicleRule[] } = {},
): CatalogTierResult {
  const pax0 = Math.max(1, q.adults + q.children);
  const rooms0 = Math.max(1, q.rooms);
  const roomsN = Math.max(1, Math.ceil(n / 2));
  // Số lượng tự tính (khách, phòng, số xe, số guide…) đổi theo n — cùng quy tắc với màn soạn (quote-auto.ts)
  const gd = guideDays(lines);
  const vehicles = opts.vehicleRules;
  const synced = syncAuto(lines, { pax: pax0, rooms: rooms0, days: 1, guideDays: gd, vehicles, singles: singleGuestsOf(q) }, { pax: n, rooms: roomsN, days: 1, guideDays: gd, vehicles });
  // Xe: đổi loại xe theo số khách nếu dòng đang dùng đúng loại gợi ý
  const swapped = opts.groupOf ? swapVehicles(synced, opts.groupOf, pax0, n, () => undefined, vehicles) : synced;
  const scaled = swapped.map((l) => {
    const cost = l.productId ? opts.repick?.(l, n) : undefined;
    return { ...l, unitCost: cost ?? l.unitCost };
  });
  const marginLand = opts.minMargin ? Math.min(90, Math.max(0, q.marginLand - opts.minMargin(pax0) + opts.minMargin(n))) : q.marginLand;
  const t = quoteTotals({ ...q, adults: n, children: 0, marginLand, singleGuests: 0 }, scaled);
  const flightPerPaxUsd = t.price.FLIGHT > 0 ? ceilUsd(t.price.FLIGHT, n, q.usdRate, q.rounding) : 0;
  return {
    pax: n,
    pricePerPaxUsd: t.pricePerPaxUsd,
    landPerPaxUsd: Math.max(0, t.pricePerPaxUsd - flightPerPaxUsd),
    overseasPerPaxUsd: t.price.OVERSEAS > 0 ? ceilUsd(t.price.OVERSEAS, n, q.usdRate, q.rounding) : 0,
    flightPerPaxUsd,
    marginPct: t.marginPct,
    marginLand,
    totalCost: t.totalCost,
  };
}

/** % lợi nhuận trên giá bán khi sales sửa tay giá land / khách (USD) của 1 cỡ nhóm từ danh mục */
export function overrideMargin(r: CatalogTierResult, landPerPaxUsd: number, usdRate: number): number | null {
  const sell = (landPerPaxUsd + r.flightPerPaxUsd) * r.pax * usdRate;
  return sell > 0 ? ((sell - r.totalCost) / sell) * 100 : null;
}

/** Gợi ý cỡ nhóm hay báo */
export const COMMON_GROUP_SIZES = [2, 4, 6, 8, 10, 12, 16, 20];

/** Bỏ cỡ nhóm trùng nhóm đang báo / trùng nhau / không hợp lệ; sắp tăng dần */
export function cleanTiers(tiers: PaxTier[], mainPax: number): PaxTier[] {
  const seen = new Set<number>([mainPax]);
  const out: PaxTier[] = [];
  for (const t of tiers) {
    const pax = Math.round(t.pax);
    if (!(pax >= 1 && pax <= 500) || seen.has(pax)) continue;
    seen.add(pax);
    out.push({ pax, price: Math.max(0, t.price || 0), ...(t.auto ? { auto: true } : {}), ...(t.auto && t.overseas !== undefined ? { overseas: t.overseas } : {}) });
  }
  return out.sort((a, b) => a.pax - b.pax).slice(0, MAX_TIERS);
}

// ---------------- Nhóm đang báo: land / khách + vé máy bay / khách ----------------

type AnyQuote = CatalogQuote & Pick<Quote, "pricePerPaxUsd" | "singleSupplement" | "singleGuests"> & { pricingMode?: "CATALOG" | "MANUAL"; currency?: QuoteCurrency; priceLines?: ManualPriceLine[] };

export interface MainSplit {
  pax: number;
  currency: QuoteCurrency;
  /** Land tour (gồm tour nước ngoài, khác) / khách — đơn vị hiển thị */
  landPerPax: number;
  /** Phần tour nước ngoài / khách (nằm trong landPerPax) — đơn vị hiển thị */
  overseasPerPax: number;
  /** Vé máy bay / khách — đơn vị hiển thị */
  flightPerPax: number;
}

/** Tách giá nhóm đang báo thành land / khách và vé máy bay / khách (đơn vị hiển thị: từ danh mục = USD) */
export function mainSplit(q: AnyQuote, catalogLines: QuoteLine[]): MainSplit {
  const pax = Math.max(1, q.adults + q.children);
  if (q.pricingMode === "MANUAL") {
    const t = manualTotals(q, q.priceLines ?? []);
    const flightPerPax = t.byCategory.FLIGHT / pax;
    return { pax, currency: t.currency, landPerPax: t.perPax - flightPerPax, overseasPerPax: t.byCategory.LAND_INTL / pax, flightPerPax };
  }
  const t = quoteTotals(q, catalogLines);
  if (catalogCurrency(q) === "VND") {
    const flightV = t.price.FLIGHT > 0 ? catalogVndPerPax(t.price.FLIGHT, pax, q.rounding) : 0;
    return { pax, currency: "VND", landPerPax: Math.max(0, t.pricePerPax - flightV), overseasPerPax: t.price.OVERSEAS > 0 ? catalogVndPerPax(t.price.OVERSEAS, pax, q.rounding) : 0, flightPerPax: flightV };
  }
  const flightPerPax = t.price.FLIGHT > 0 ? ceilUsd(t.price.FLIGHT, pax, q.usdRate, q.rounding) : 0;
  return { pax, currency: "USD", landPerPax: Math.max(0, q.pricePerPaxUsd - flightPerPax), overseasPerPax: t.price.OVERSEAS > 0 ? ceilUsd(t.price.OVERSEAS, pax, q.usdRate, q.rounding) : 0, flightPerPax };
}

// ---------------- Chốt booking theo cỡ nhóm ----------------

export interface TierBookingPrice {
  pax: number;
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
}

const k = (v: number) => Math.round(v / 1000) * 1000;

/**
 * Giá điền sẵn khi chốt booking với số khách = 1 cỡ nhóm khác nhóm đang báo:
 * land = giá land / khách × số khách (quy VND theo tỉ giá báo giá); tour nước ngoài giữ tỉ lệ / khách như nhóm đang báo;
 * vé máy bay = vé / khách của nhóm đang báo × số khách.
 * `main` = giá chia ô của nhóm đang báo (VND) để lấy tỉ lệ tour nước ngoài / vé máy bay.
 */
export function tierBookingPrices(
  q: AnyQuote & { paxTiers?: PaxTier[] },
  main: { landTourVN: number; landTourIntl: number; airfare: number },
): TierBookingPrice[] {
  const pax0 = Math.max(1, q.adults + q.children);
  const rate = q.pricingMode === "MANUAL" ? manualRate(q) : q.usdRate || 0;
  const intlPerPax = main.landTourIntl / pax0;
  const airPerPax = main.airfare / pax0;
  // Khách ở phòng đơn vẫn trả phụ thu khi chốt ở cỡ nhóm khác
  const single = singleGuestsOf(q) * (q.singleSupplement ?? 0);
  return cleanTiers(q.paxTiers ?? [], pax0)
    .filter((t) => t.price > 0)
    .map((t) => {
      const land = t.price * rate * t.pax + single;
      const landTourIntl = Math.min(k(intlPerPax * t.pax), k(land));
      return { pax: t.pax, landTourVN: Math.max(0, k(land) - landTourIntl), landTourIntl, airfare: k(airPerPax * t.pax) };
    });
}

// ---------------- Bảng giá trên chương trình ----------------

/** Tên dòng cỡ nhóm khi giá đã gồm tour nước ngoài mà không tách riêng được */
export const LAND_INCL_OVERSEAS = "Land tour incl. overseas";

/**
 * Bảng giá gửi khách. Không có cỡ nhóm khác → như programPriceRows.
 * Có cỡ nhóm khác → mỗi cỡ nhóm 1 dòng land tour / khách (nhóm đang báo tô đậm), vé máy bay 1 dòng (không đổi theo cỡ nhóm),
 * dòng Total cho nhóm đang báo. Có tour nước ngoài: tách 1 dòng riêng khi mọi cỡ nhóm cùng giá phần này (thường gặp: giá theo khách);
 * không tách được (giá khác theo cỡ, cỡ nhóm sửa tay / giá tay) thì giữ gộp và ghi rõ "incl. overseas".
 */
export function programPriceTable(q: AnyQuote & { paxTiers?: PaxTier[] }, catalogLines: QuoteLine[]): PriceRow[] {
  const pax = Math.max(1, q.adults + q.children);
  const tiers = cleanTiers(q.paxTiers ?? [], pax).filter((t) => t.price > 0);
  const base = programPriceRows(q, catalogLines);
  if (!tiers.length || !base.length) return base;
  const m = mainSplit(q, catalogLines);
  const cur = m.currency;
  // Cỡ nhóm của báo giá từ danh mục lưu USD → báo khách VND thì quy theo tỷ giá báo giá (làm tròn như sheet)
  const tierPrice = (p: number) => (q.pricingMode !== "MANUAL" && cur === "VND" ? catalogVndPerPax(p * (q.usdRate || 0), 1, q.rounding) : p);
  const osUsd = cur === "USD" ? m.overseasPerPax : toUsd(m.overseasPerPax, q.usdRate, q.rounding);
  const os = q.pricingMode !== "MANUAL" && osUsd > 0 && m.landPerPax > m.overseasPerPax && tiers.every((t) => t.overseas !== undefined && Math.abs(t.overseas - osUsd) <= 1 && t.price > osUsd) ? m.overseasPerPax : 0;
  const name = m.overseasPerPax > 0 && !os ? LAND_INCL_OVERSEAS : "Land tour";
  const all = [...tiers.map((t) => ({ pax: t.pax, price: tierPrice(t.price - (os ? osUsd : 0)), main: false })), { pax: m.pax, price: m.landPerPax - os, main: true }].sort((a, b) => a.pax - b.pax);
  const rows: PriceRow[] = all.map((t) => ({
    label: `${name} – group of ${t.pax}`,
    value: `${fmtMoney(t.price, cur)} / person`,
    ...(t.main ? { highlight: true, sub: "your group" } : {}),
  }));
  if (os) rows.push({ label: PRICE_LINE_CATEGORY_EN.LAND_INTL, value: `${fmtMoney(os, cur)} / person` });
  let flight = 0;
  if (q.pricingMode === "MANUAL") {
    for (const l of (q.priceLines ?? []).filter((x) => x.category === "FLIGHT" && x.price > 0)) {
      rows.push({ label: l.label?.trim() || PRICE_LINE_CATEGORY_EN.FLIGHT, value: `${fmtMoney(l.price, cur)} / ${l.per === "PAX" ? "person" : "group"}`, sub: lineQtyText(l, pax) });
    }
    flight = m.flightPerPax;
  } else if (m.flightPerPax > 0) {
    rows.push({ label: PRICE_LINE_CATEGORY_EN.FLIGHT, value: `${fmtMoney(m.flightPerPax, cur)} / person` });
    flight = m.flightPerPax;
  }
  const single = singleRow(q);
  if (single) {
    rows.push(single, { label: `Total package – group of ${pax}`, value: fmtMoney((m.landPerPax + flight) * pax + singleUnit(q) * singleGuestsOf(q), cur), sub: `for ${pax} pax`, total: true });
  } else if (flight > 0 || os) {
    const per = m.landPerPax + flight;
    rows.push({ label: `Total package – group of ${pax}`, value: `${fmtMoney(per, cur)} / person`, sub: `${fmtMoney(per * pax, cur)} for ${pax} pax`, total: true });
  } else {
    const main = rows.find((r) => r.highlight)!;
    main.sub = `your group · ${fmtMoney(m.landPerPax * pax, cur)} for ${pax} pax`;
  }
  return rows;
}
