import { guideDays, swapVehicles, syncAuto, type ProductGroup, type VehicleRule } from "./quote-auto";
import { bedGuests, focFor, guestSplit, hasChildRate, quoteTotals, singleGuestsOf, toUsd, type PricedQuote, type Quote, type QuoteLine } from "./quote";
import { PRICE_LINE_CATEGORY_EN, childLabel, fmtMoney, lineQtyText, manualRate, manualTotals, payersEn, programPriceRows, singleRow, singleUnit, type ManualPriceLine, type PriceRow, type QuoteCurrency } from "./quote-price";

/**
 * Giá theo cỡ nhóm (đợt 2): ngoài nhóm đang báo (adults + children), báo giá có thể kèm giá land tour / khách
 * cho các cỡ nhóm khác. Vé máy bay tính / khách nên không đổi theo cỡ nhóm.
 * - Từ danh mục: app tự tính lại theo danh mục (giá theo khoảng khách, số lượng, phòng, % lợi nhuận tối thiểu theo cỡ nhóm);
 *   sales sửa tay được (auto = false).
 * - Giá tay: sales tự nhập giá land tour / khách cho từng cỡ nhóm.
 * Giá cỡ nhóm là giá người lớn của đoàn không có trẻ em; đoàn từ cỡ đang báo trở lên giữ số khách miễn phí (`focFor`).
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

/** Giá vốn danh mục của 1 dòng cho đoàn `pax` khách; undefined = tự nhập / danh mục chưa có giá */
type Repick = (l: QuoteLine, pax: number) => number | undefined;

export const MAX_TIERS = 8;

type CatalogQuote = PricedQuote & Pick<Quote, "rooms">;

export interface CatalogTierResult {
  pax: number;
  /** Số khách trả tiền (trừ khách miễn phí) */
  payers: number;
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
  /** Dịch vụ chưa có giá cho cỡ đoàn này (xe lớn hơn chưa có định mức, tour ghép quá số khách…) — giá đang thiếu, không gửi khách */
  missing: string[];
}

/**
 * Tính giá báo giá từ danh mục cho `n` khách, cùng cách với đổi số khách ở màn soạn:
 * - số lượng, số phòng, loại xe đang đúng số tự tính → tính lại cho n khách (phòng = ceil(n / 2)); số sửa tay giữ nguyên;
 * - giá vốn: dòng đang đúng giá danh mục (`repick`) → giá danh mục cho n khách; giá sales sửa tay, giá chưa cập nhật theo danh mục → giữ,
 *   nên cỡ nhóm luôn cùng mặt bằng giá với đoàn đang báo. Danh mục chưa có giá cho n khách → `missing`;
 * - % lợi nhuận land = % đang báo + chênh lệch mức tối thiểu theo cỡ nhóm (`minMargin`) — giữ phần sales cộng thêm.
 */
export function catalogTier(
  q: CatalogQuote,
  lines: QuoteLine[],
  n: number,
  opts: { repick?: Repick; minMargin?: (pax: number) => number; groupOf?: (productId: string) => ProductGroup | undefined; vehicleRules?: VehicleRule[] } = {},
): CatalogTierResult {
  const { repick = () => undefined, vehicleRules: vehicles } = opts;
  const pax0 = Math.max(1, q.adults + q.children);
  const gd = guideDays(lines);
  const from = { pax: pax0, beds: bedGuests(q), rooms: Math.max(1, q.rooms), days: 1, guideDays: gd, vehicles, singles: singleGuestsOf(q) };
  const synced = syncAuto(lines, from, { pax: n, rooms: n === from.beds ? from.rooms : Math.max(1, Math.ceil(n / 2)), days: 1, guideDays: gd, vehicles });
  // Cỡ nhóm dùng loại xe khác: giá xe mới theo danh mục, giữ tỉ lệ sales đã cộng / bớt (vd. +30% dịp lễ) — không thì nhóm đông thiếu phần đó
  const otherCar = (l: QuoteLine, id: string) => {
    const c = repick({ ...l, productId: id }, n), base = l.costManual ? repick(l, pax0) : undefined;
    return c && base ? Math.round((c * l.unitCost) / base) : c;
  };
  const swapped = opts.groupOf ? swapVehicles(synced, opts.groupOf, pax0, n, (l, p) => otherCar(l, p.id), vehicles) : synced;
  const missing: string[] = [];
  const scaled = swapped.map((l, i) => {
    const src = lines[i];
    if (l.productId !== src.productId) {
      if (!l.unitCost) missing.push(l.name);
      return l;
    }
    if (!l.productId || src.costManual || repick(src, pax0) !== src.unitCost) return l;
    const cost = repick(l, n);
    if (cost === undefined) missing.push(l.name);
    return cost === undefined ? l : { ...l, unitCost: cost };
  });
  const marginLand = opts.minMargin ? shiftMargin(q.marginLand, pax0, n, opts.minMargin) : q.marginLand;
  // Cỡ nhóm luôn lưu USD; báo khách VND thì quy lại lúc hiện (programPriceTable)
  const t = quoteTotals({ ...q, currency: "USD", adults: n, children: 0, foc: focFor(q, n), marginLand, singleGuests: 0 }, scaled);
  return {
    pax: n,
    payers: t.guests.payers,
    pricePerPaxUsd: t.per.total,
    landPerPaxUsd: t.per.land + t.per.overseas,
    overseasPerPaxUsd: t.per.overseas,
    flightPerPaxUsd: t.per.flight,
    marginPct: t.marginPct,
    marginLand,
    totalCost: t.totalCost,
    missing,
  };
}

/** % lãi land khi đổi số khách: mức tối thiểu theo cỡ đoàn + phần sales cộng thêm (hoặc bớt) so với mức đó */
export const shiftMargin = (marginLand: number, from: number, to: number, minMargin: (pax: number) => number): number =>
  Math.min(90, Math.max(0, Math.round((marginLand - minMargin(from) + minMargin(to)) * 100) / 100));

/** % lợi nhuận trên giá bán khi sales sửa tay giá land / khách (USD) của 1 cỡ nhóm từ danh mục */
export function overrideMargin(r: CatalogTierResult, landPerPaxUsd: number, usdRate: number): number | null {
  const sell = (landPerPaxUsd + r.flightPerPaxUsd) * r.payers * usdRate;
  return sell > 0 ? ((sell - r.totalCost) / sell) * 100 : null;
}

/**
 * Kiểm bảng giá cỡ nhóm trước khi gửi khách: thiếu giá vốn, lỗ, lãi dưới mức tối thiểu của cỡ đó,
 * giá / khách của đoàn đông hơn lại cao hơn đoàn ít hơn (khách sẽ hỏi).
 */
export function tierWarnings(main: { pax: number; landUsd: number }, tiers: PaxTier[], calc: Map<number, CatalogTierResult>, usdRate: number): string[] {
  const out: string[] = [];
  const prices = [{ pax: main.pax, usd: main.landUsd }];
  for (const t of cleanTiers(tiers, main.pax)) {
    const r = calc.get(t.pax);
    const usd = t.auto ? r?.landPerPaxUsd ?? 0 : t.price;
    if (r?.missing.length) out.push(`Nhóm ${t.pax} khách: chưa có giá ${[...new Set(r.missing)].join(", ")}${t.auto ? " — không hiện cho khách" : ""}`);
    if (r?.missing.length && t.auto) continue;
    prices.push({ pax: t.pax, usd });
    const m = r && !t.auto ? overrideMargin(r, t.price, usdRate) : null;
    const pct = m !== null && `${m.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
    if (m !== null && m < 0) out.push(`Nhóm ${t.pax} khách đang LỖ: giá sửa tay USD ${t.price.toLocaleString("en-US")} thấp hơn vốn (lãi ${pct})`);
    else if (m !== null && r && m < r.marginLand - 0.5) out.push(`Nhóm ${t.pax} khách: giá sửa tay lãi ${pct}, dưới mức ${r.marginLand}% của cỡ nhóm`);
  }
  prices.sort((a, b) => a.pax - b.pax);
  for (let i = 1; i < prices.length; i++) {
    const [a, b] = [prices[i - 1], prices[i]];
    if (a.usd > 0 && b.usd > a.usd) out.push(`Nhóm ${b.pax} khách (USD ${b.usd.toLocaleString("en-US")}) đắt hơn nhóm ${a.pax} khách (USD ${a.usd.toLocaleString("en-US")})`);
  }
  return out;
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

type AnyQuote = CatalogQuote & { pricingMode?: "CATALOG" | "MANUAL"; priceLines?: ManualPriceLine[] };

export interface MainSplit {
  pax: number;
  currency: QuoteCurrency;
  /** Land tour (gồm tour nước ngoài, khác) / khách — đơn vị hiển thị */
  landPerPax: number;
  /** Phần tour nước ngoài / khách (nằm trong landPerPax) — đơn vị hiển thị */
  overseasPerPax: number;
  /** Vé máy bay / khách — đơn vị hiển thị */
  flightPerPax: number;
  /** Cả đoàn phải trả (gồm giá trẻ em, phụ thu phòng đơn) — đơn vị hiển thị */
  groupTotal: number;
}

/** Tách giá người lớn của nhóm đang báo thành land / khách và vé máy bay / khách theo tiền tệ báo khách */
export function mainSplit(q: AnyQuote, catalogLines: QuoteLine[]): MainSplit {
  const pax = Math.max(1, q.adults + q.children);
  if (q.pricingMode === "MANUAL") {
    const t = manualTotals(q, q.priceLines ?? []);
    const flightPerPax = t.byCategory.FLIGHT / pax;
    return { pax, currency: t.currency, landPerPax: t.perPax - flightPerPax, overseasPerPax: t.byCategory.LAND_INTL / pax, flightPerPax, groupTotal: t.total };
  }
  const { per, clientTotal } = quoteTotals(q, catalogLines);
  return { pax, currency: per.currency, landPerPax: per.land + per.overseas, overseasPerPax: per.overseas, flightPerPax: per.flight, groupTotal: clientTotal };
}

// ---------------- Chốt booking theo cỡ nhóm ----------------

export interface TierBookingPrice {
  pax: number;
  landTourVN: number;
  landTourIntl: number;
  airfare: number;
}

/**
 * Giá điền sẵn (VND) khi chốt booking với số khách = 1 cỡ nhóm khác nhóm đang báo: đúng giá / khách đã gửi × số khách trả tiền.
 * Tour nước ngoài (trong giá land) và vé máy bay / khách lấy như nhóm đang báo (`main` = giá chia ô của nhóm đang báo).
 */
export function tierBookingPrices(
  q: AnyQuote & { paxTiers?: PaxTier[] },
  main: { landTourVN: number; landTourIntl: number; airfare: number },
): TierBookingPrice[] {
  const g = guestSplit(q);
  const rate = q.pricingMode === "MANUAL" ? manualRate(q) : q.usdRate || 0;
  // Khách ở phòng đơn vẫn trả phụ thu khi chốt ở cỡ nhóm khác
  const single = singleGuestsOf(q) * singleUnit(q) * (q.pricingMode !== "MANUAL" && q.currency === "VND" ? 1 : rate);
  return cleanTiers(q.paxTiers ?? [], g.pax)
    .filter((t) => t.price > 0)
    .map((t) => {
      const n = t.pax - focFor(q, t.pax);
      const land = Math.round(t.price * rate) * n;
      const landTourIntl = Math.min(Math.round((main.landTourIntl / g.shares) * n), land);
      return { pax: t.pax, landTourVN: Math.round(land - landTourIntl + single), landTourIntl, airfare: Math.round((main.airfare / g.payers) * n) };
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
  // Cỡ nhóm của báo giá từ danh mục lưu USD → báo khách VND thì quy theo tỷ giá báo giá
  const tierPrice = (p: number) => (q.pricingMode !== "MANUAL" && cur === "VND" ? Math.round(p * (q.usdRate || 0)) : p);
  const osUsd = cur === "USD" ? m.overseasPerPax : toUsd(m.overseasPerPax, q.usdRate);
  const os = q.pricingMode !== "MANUAL" && osUsd > 0 && m.landPerPax > m.overseasPerPax && tiers.every((t) => t.overseas !== undefined && Math.abs(t.overseas - osUsd) <= 1 && t.price > osUsd) ? m.overseasPerPax : 0;
  const name = m.overseasPerPax > 0 && !os ? LAND_INCL_OVERSEAS : "Land tour";
  const all = [...tiers.map((t) => ({ pax: t.pax, price: tierPrice(t.price - (os ? osUsd : 0)), main: false })), { pax: m.pax, price: m.landPerPax - os, main: true }].sort((a, b) => a.pax - b.pax);
  const rows: PriceRow[] = all.map((t) => ({
    label: `${name} – group of ${t.pax}`,
    value: `${fmtMoney(t.price, cur)} / person`,
    ...(t.main ? { highlight: true, sub: "your group" } : {}),
  }));
  if (os) rows.push({ label: PRICE_LINE_CATEGORY_EN.LAND_INTL, value: `${fmtMoney(os, cur)} / person` });
  // Trẻ em của nhóm đang báo: 1 dòng, đã gồm tour nước ngoài
  const split = guestSplit(q), kids = hasChildRate(split), who = payersEn(split);
  if (kids) { const { child } = quoteTotals(q, catalogLines), v = child.land + child.overseas; rows.push({ label: childLabel(split.children), value: v > 0 ? `${fmtMoney(v, cur)} / person` : "Free", instead: true }); }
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
  if (single) rows.push(single);
  if (single || kids) {
    rows.push({ label: `Total package – group of ${pax}`, value: fmtMoney(m.groupTotal, cur), sub: `for ${who}`, total: true });
  } else if (flight > 0 || os) {
    rows.push({ label: `Total package – group of ${pax}`, value: `${fmtMoney(m.landPerPax + flight, cur)} / person`, sub: `${fmtMoney(m.groupTotal, cur)} for ${who}`, total: true });
  } else {
    const main = rows.find((r) => r.highlight)!;
    main.sub = `your group · ${fmtMoney(m.groupTotal, cur)} for ${who}`;
  }
  return rows;
}
