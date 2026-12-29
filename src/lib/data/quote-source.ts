import "server-only";
import { diffDays } from "@/lib/domain/dates";
import { BLOCK_KIND_LABEL } from "@/lib/domain/program";
import { bookingToVnd, minMarginFor, sellingPriceRaw } from "@/lib/domain/finance";
import { DEFAULT_CHILD_PCT, adultPriceFor, bedGuests, childPricedApart, defaultMargins, focFor, marginForPrice, quoteTotals, type Quote, type QuoteLine } from "@/lib/domain/quote";
import { autoCtx, autoQty, defaultRooms, lineName } from "@/lib/domain/quote-auto";
import { manualTotals, scalePaxLines } from "@/lib/domain/quote-price";
import { lineCoster } from "@/lib/domain/quote-reprice";
import { catalogTier, cleanTiers, shiftMargin, type PaxTier } from "@/lib/domain/quote-tiers";
import { mentionsName, retripLines, stripGreeting, tripDiffers, tripPeople, type TripNow, type TripSize } from "@/lib/domain/quote-source";
import { quoteFromTour, singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";
import type { Booking, ISODate, Lead } from "@/lib/domain/types";
import type { QuoteOwnerRef } from "@/lib/domain/quote-owner";
import { pricesByProduct, productGroupIndex, type DB } from "./repo";
import type { tourDetail } from "./tours";

export type NewQuoteInfo = ReturnType<typeof newQuoteInfo>;

/** Thông tin mặc định của bản mới: booking → theo booking (ngày, số khách); request → theo request; % giá trẻ em theo Thông số kinh doanh */
export function newQuoteInfo(own: QuoteOwnerRef, settings: Pick<DB["settings"], "childPct" | "childAirPct">, r?: Lead, b?: Booking) {
  const base = b && own.bookingId
    ? { pax: Math.max(1, b.adults + b.children), adults: Math.max(1, b.adults), children: b.children, infants: b.infants ?? 0, start: b.startDate as ISODate | undefined, days: diffDays(b.startDate, b.endDate) + 1 as number | undefined, tourId: r?.tourProductId, ref: r?.refPackage }
    : { pax: Math.max(1, r!.pax ?? 2), adults: Math.max(1, r!.pax ?? 2), children: 0, infants: 0, start: r!.travelStart, days: r!.days, tourId: r!.tourProductId, ref: r!.refPackage };
  const people = { ...base, childPct: settings.childPct ?? DEFAULT_CHILD_PCT, childAirPct: settings.childAirPct ?? 100 };
  return { ...people, rooms: defaultRooms(people) };
}

/** Ngày đến, số khách đang ghi ở request / booking (`undefined` = chưa ghi) */
export function tripNow(own: QuoteOwnerRef, r?: Lead, b?: Booking): TripNow {
  return b && own.bookingId
    ? { startDate: b.startDate, pax: b.adults + b.children, adults: b.adults, children: b.children, infants: b.infants ?? 0, days: diffDays(b.startDate, b.endDate) + 1 }
    : { startDate: r?.travelStart, pax: r?.pax, paxMax: r?.paxMax, days: r?.days };
}

/** % giá trẻ em của RV chép từ bản khác: bản có trước khi có giá trẻ em mà đang có trẻ thì giữ giá như người lớn, chưa có trẻ thì theo mức chung */
export const copyChildPct = (src: Pick<Quote, "children" | "childPct">, settings: Pick<DB["settings"], "childPct">) => src.childPct ?? (src.children ? undefined : settings.childPct ?? DEFAULT_CHILD_PCT);

type PriceData = Pick<DB, "products" | "productPrices" | "settings">;
type QuoteData = PriceData & Pick<DB, "quoteDays" | "quoteLines">;

/** Giá vốn danh mục của dòng cho 1 chuyến (ngày đến + tỷ giá), dùng chung với màn soạn và lúc lưu */
export function costerFor(d: PriceData, trip: { startDate?: ISODate; usdRate: number }) {
  const of = costInfoFor(d, trip);
  return (l: Parameters<typeof of>[0], pax: number) => of(l, pax)?.cost;
}
/** Như trên, kèm cờ của giá: giá năm cũ, chưa có giá Tết, giá nhà xe, chưa VAT */
export function costInfoFor(d: PriceData, trip: { startDate?: ISODate; usdRate: number }) {
  const by = pricesByProduct(d.productPrices), products = new Map(d.products.map((p) => [p.id, p]));
  return lineCoster({
    productOf: (id) => products.get(id),
    pricesOf: (id) => by.get(id) ?? [],
    startDate: trip.startDate, usdRate: trip.usdRate, oldPct: d.settings.oldPricePct,
  });
}

const supplement = (lines: QuoteLine[], marginLand: number) => singleSupplementSell(singleSupplementCost(lines), marginLand) || undefined;
const money = (h: Parameters<typeof quoteTotals>[0], lines: QuoteLine[]) => {
  const t = quoteTotals(h, lines);
  return { totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd };
};

/** Dịch vụ tick sẵn ở báo giá mới (`product.quote_default`: nước, phụ thu khác) mà bản đang dựng chưa có */
export function defaultLines(d: DB, info: NewQuoteInfo, lines: QuoteLine[], days: number): QuoteLine[] {
  const have = new Set(lines.map((l) => l.productId));
  const ps = d.products.filter((p) => p.quoteDefault && p.active && !have.has(p.id)).sort((a, b) => (a.quoteSort ?? 1e9) - (b.quoteSort ?? 1e9));
  if (!ps.length) return [];
  const costOf = costerFor(d, { startDate: info.start, usdRate: d.settings.usdRate }), ctx = autoCtx(info, days, lines, d.settings.vehicleRules);
  return ps.map((p, i) => {
    const name = lineName(p), a = autoQty({ ...p, name }, ctx), times = a.times ?? 1;
    return { dayNo: null, sort: lines.length + i, productId: p.id, category: p.category, name, unit: p.unit, unitCost: costOf({ productId: p.id, dayNo: null, times, km: p.km }, info.pax) ?? 0, quantity: a.quantity, times, perPax: p.perPax ?? null, km: p.km ?? null };
  });
}

/** Bản trống: chỉ có dịch vụ tick sẵn */
export function draftBlank(d: DB, info: NewQuoteInfo, days: number) {
  const lines = defaultLines(d, info, [], days), margins = defaultMargins(info.pax, d.settings);
  return { lines, money: money({ adults: info.adults, children: info.children, childPct: info.childPct, childAirPct: info.childAirPct, usdRate: d.settings.usdRate, ...margins }, lines) };
}

/** Bản mới dựng từ tour mẫu: giá theo ngày đến + số khách của chuyến (dùng chung cho xem trước và lúc tạo) */
export function draftFromTour(d: DB, src: NonNullable<Awaited<ReturnType<typeof tourDetail>>>, info: NewQuoteInfo) {
  const costOf = costerFor(d, { startDate: info.start, usdRate: d.settings.usdRate }), groups = productGroupIndex(d.products);
  const draft = quoteFromTour(src.tour, src.days, src.lines, src.blocks, {
    pax: info.pax, beds: bedGuests(info), rooms: info.rooms,
    costOf,
    groupOf: (pid) => groups.get(pid),
    vehicleRules: d.settings.vehicleRules,
  });
  draft.lines = [...draft.lines, ...defaultLines(d, info, draft.lines, draft.days.length)];
  const margins = defaultMargins(info.pax, d.settings);
  return { ...draft, margins, singleSupplement: supplement(draft.lines, margins.marginLand), money: money({ adults: info.adults, children: info.children, childPct: info.childPct, childAirPct: info.childAirPct, usdRate: d.settings.usdRate, ...margins }, draft.lines) };
}

const linesOf = (d: Pick<DB, "quoteLines">, q: Quote) => d.quoteLines.filter((x) => x.quoteId === q.id).sort((a, b) => a.sort - b.sort);

/**
 * Tính lại 1 bản cho chuyến khác — MỘT cách cho mọi đường (RV mới khi chuyến đã đổi, chép báo giá khác, chốt booking khác số khách / ngày):
 * số lượng, loại xe, giá vốn chưa sửa tay theo chuyến mới (`retripLines`); `to` ghi đủ cả % giá trẻ em, khách miễn phí; % lãi theo cỡ đoàn mới, giữ phần sales cộng thêm (`shiftMargin`).
 */
function retrip(d: QuoteData, src: Quote, to: TripSize & { startDate?: ISODate; usdRate: number }) {
  const groups = productGroupIndex(d.products);
  const { lines, kept } = retripLines(linesOf(d, src), Math.max(1, d.quoteDays.filter((x) => x.quoteId === src.id).length), src, to, {
    costOf: costerFor(d, to), groupOf: (pid) => groups.get(pid), vehicleRules: d.settings.vehicleRules,
  });
  const margins = {
    marginLand: shiftMargin(src.marginLand, Math.max(1, src.adults + src.children), Math.max(1, to.adults + to.children), (n) => minMarginFor(n, d.settings)),
    marginFlight: src.marginFlight, marginOverseas: src.marginOverseas,
  };
  return { lines, kept, margins };
}

/** Giá theo cỡ nhóm: cỡ "tự tính" tính lại (snapshot lúc lưu; thiếu giá vốn → 0, không hiện cho khách), cỡ nhập tay giữ số sales nhập */
export function tiersOf(d: PriceData, h: Parameters<typeof catalogTier>[0] & { startDate?: ISODate }, lines: QuoteLine[], tiers: PaxTier[]): PaxTier[] {
  const repick = costerFor(d, h), groups = productGroupIndex(d.products);
  return cleanTiers(tiers, h.adults + h.children).map((tier) => {
    if (!tier.auto) return { pax: tier.pax, price: tier.price };
    const r = catalogTier(h, lines, tier.pax, {
      repick,
      minMargin: (n) => minMarginFor(n, d.settings),
      groupOf: (pid) => groups.get(pid),
      vehicleRules: d.settings.vehicleRules,
    });
    return { pax: tier.pax, price: r.missing.length ? 0 : r.landPerPaxUsd, auto: true, overseas: r.overseasPerPaxUsd };
  });
}

/** Bản giá tay theo số khách mới: dòng / khách cho cả đoàn đổi số lượng, đơn giá đã thoả thuận giữ nguyên */
function manualTrip(q: Quote, to: { adults: number; children: number; singleGuests: number }) {
  const pax0 = Math.max(1, q.adults + q.children), pax = Math.max(1, to.adults + to.children);
  const priceLines = scalePaxLines(q.priceLines ?? [], pax0, pax);
  const t = manualTotals({ ...q, ...to }, priceLines);
  return { priceLines, paxTiers: cleanTiers(q.paxTiers ?? [], pax), money: { totalCost: 0, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd } };
}

/**
 * Bản mới chép từ revision trước của chính chuyến này nhưng request / booking đã đổi ngày đến hoặc số khách:
 * giữ nguyên nội dung, tính lại số lượng, loại xe, giá, phụ thu phòng đơn, giá cỡ nhóm, tỷ giá theo chuyến hiện tại.
 * Không khác gì → undefined (chép nguyên).
 */
export function draftFromRev(d: DB, src: Quote, now: TripNow) {
  if (!tripDiffers(src, now)) return undefined;
  const people = tripPeople(src, now);
  const pax = people.adults + people.children, split = { childPct: copyChildPct(src, d.settings), pricingMode: src.pricingMode };
  const trip = { ...people, foc: focFor(src, pax), rooms: defaultRooms({ ...split, ...people }), startDate: now.startDate ?? src.startDate, singleGuests: Math.min(src.singleGuests ?? 0, pax) };
  if (src.pricingMode === "MANUAL") return { ...trip, ...manualTrip(src, trip), lines: linesOf(d, src), kept: [], margins: {}, usdRate: src.usdRate, singleSupplement: src.singleSupplement };
  const usdRate = d.settings.usdRate;
  const { lines, kept, margins } = retrip(d, src, { ...split, ...trip, usdRate });
  // Phụ thu đang đúng số tự tính → tính lại; đã sửa tay → giữ
  const singleSupplement = (src.singleSupplement ?? 0) === (supplement(linesOf(d, src), src.marginLand) ?? 0) ? supplement(lines, margins.marginLand) : src.singleSupplement;
  const h = { ...src, ...split, ...trip, ...margins, usdRate, singleSupplement };
  return { ...trip, priceLines: src.priceLines ?? [], lines, kept, margins, usdRate, singleSupplement, paxTiers: tiersOf(d, h, lines, src.paxTiers ?? []), money: money(h, lines) };
}

/**
 * Bản mới chép từ báo giá của khách khác: lấy chương trình, ảnh, dịch vụ, đoạn nội dung, % lãi; tính lại số lượng, loại xe, giá theo chuyến mới.
 * Không lấy tên khách (tiêu đề / lời mở đầu có nhắc tên), ghi chú nội bộ, hạn báo giá, giá cỡ nhóm, ô "không cần" của khách cũ.
 */
export function draftFromOther(d: DB, src: Quote, customerName: string | undefined, info: NewQuoteInfo) {
  const days = d.quoteDays.filter((x) => x.quoteId === src.id).sort((a, b) => a.dayNo - b.dayNo);
  const { lines: old, kept, margins } = retrip(d, src, { adults: info.adults, children: info.children, childPct: info.childPct, startDate: info.start, usdRate: d.settings.usdRate });
  const lines = [...old, ...defaultLines(d, info, old, days.length)];
  const clean = (s?: string) => (mentionsName(s, customerName) ? undefined : s);
  return {
    days, lines, kept, margins,
    title: clean(src.title), introEn: customerName ? clean(stripGreeting(src.introEn)) : src.introEn,
    blocks: d.quoteBlocks.filter((x) => x.quoteId === src.id),
    nameDays: customerName ? days.filter((x) => mentionsName(`${x.title ?? ""} ${x.descriptionEn ?? ""}`, customerName)).map((x) => x.dayNo) : [],
    nameBlocks: customerName ? d.quoteBlocks.filter((x) => x.quoteId === src.id && mentionsName(`${x.title} ${x.bodyEn}`, customerName)).map((x) => x.title || BLOCK_KIND_LABEL[x.kind]) : [],
    singleSupplement: supplement(lines, margins.marginLand),
    money: money({ adults: info.adults, children: info.children, childPct: info.childPct, childAirPct: info.childAirPct, usdRate: d.settings.usdRate, currency: src.currency, ...margins }, lines),
  };
}

/**
 * Chốt booking với số khách / ngày đến khác báo giá: bản chính của booking, Booking form và phiếu điều tour tính lại cho chuyến thật.
 * Khác RV mới: giữ tỷ giá, mức phụ thu và giá cỡ nhóm đã gửi; giá bán là giá vừa chốt với khách (`sold`), vốn đổi thì % lãi đổi —
 * khách mở lại link vẫn thấy đúng giá đã đồng ý. Chốt dưới vốn thì để giá tính lại (booking hiện cảnh báo lệch giá).
 */
export function quoteForTrip(
  d: QuoteData, q: Quote, trip: { adults: number; children: number; infants?: number; startDate: ISODate },
  sold?: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate">,
): { quote: Quote; lines: QuoteLine[] } {
  const pax = Math.max(1, trip.adults + trip.children);
  // Bản không có giá trẻ em riêng: 3 người lớn hay 2 + 1 trẻ vẫn cùng dịch vụ, cùng giá
  const same = trip.adults + trip.children === q.adults + q.children && (trip.children === q.children || !childPricedApart(q));
  if (same && trip.startDate === q.startDate) return { quote: { ...q, ...trip }, lines: linesOf(d, q) };
  const to = { ...trip, foc: focFor(q, pax), childPct: q.childPct, childAirPct: q.childAirPct, pricingMode: q.pricingMode, rooms: defaultRooms({ ...q, ...trip }), singleGuests: Math.min(q.singleGuests ?? 0, pax) };
  if (q.pricingMode === "MANUAL") {
    const { money: m, ...rest } = manualTrip(q, to);
    return { quote: { ...q, ...to, ...rest, ...m }, lines: linesOf(d, q) };
  }
  const { lines, margins } = retrip(d, q, { ...to, usdRate: q.usdRate });
  const quote = { ...q, ...to, ...margins, paxTiers: cleanTiers(q.paxTiers ?? [], pax) };
  if (sold && sellingPriceRaw(sold) > 0) {
    const { per } = quoteTotals(quote, lines);
    const total = per.currency === "VND" ? bookingToVnd(sold, sellingPriceRaw(sold)) : sold.currency === "USD" ? sellingPriceRaw(sold) : sellingPriceRaw(sold) / per.rate;
    quote.marginLand = marginForPrice(quote, lines, adultPriceFor(quote, lines, total)) ?? quote.marginLand;
  }
  return { quote: { ...quote, ...money(quote, lines) }, lines };
}
