import "server-only";
import { catalogCost, type Unit } from "@/lib/domain/catalog";
import { diffDays } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import { defaultMargins, quoteTotals, type Quote, type QuoteLine } from "@/lib/domain/quote";
import { kmCost } from "@/lib/domain/quote-auto";
import { BLOCK_KIND_LABEL } from "@/lib/domain/program";
import { mentionsName, retripLines, stripGreeting, tripDiffers, type TripNow } from "@/lib/domain/quote-source";
import { catalogTier, cleanTiers, type PaxTier } from "@/lib/domain/quote-tiers";
import { manualTotals } from "@/lib/domain/quote-price";
import { quoteFromTour, singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";
import { dayDate } from "@/lib/domain/quote";
import type { Booking, ISODate, Lead } from "@/lib/domain/types";
import type { QuoteOwnerRef } from "@/lib/domain/quote-owner";
import { pricesByProduct, productGroupIndex, type DB } from "./repo";
import type { tourDetail } from "./tours";

export type NewQuoteInfo = ReturnType<typeof newQuoteInfo>;

/** Thông tin mặc định của bản mới: booking → theo booking (ngày, số khách); request → theo request */
export function newQuoteInfo(own: QuoteOwnerRef, r?: Lead, b?: Booking) {
  const base = b && own.bookingId
    ? { pax: Math.max(1, b.adults + b.children), adults: Math.max(1, b.adults), children: b.children, start: b.startDate as ISODate | undefined, days: diffDays(b.startDate, b.endDate) + 1 as number | undefined, tourId: r?.tourProductId, ref: r?.refPackage }
    : { pax: Math.max(1, r!.pax ?? 2), adults: Math.max(1, r!.pax ?? 2), children: 0, start: r!.travelStart, days: r!.days, tourId: r!.tourProductId, ref: r!.refPackage };
  return { ...base, rooms: Math.max(1, Math.ceil(base.pax / 2)) };
}

/** Ngày đi, số khách đang ghi ở request / booking (`undefined` = chưa ghi) */
export function tripNow(own: QuoteOwnerRef, r?: Lead, b?: Booking): TripNow {
  return b && own.bookingId
    ? { startDate: b.startDate, pax: b.adults + b.children, adults: b.adults, children: b.children }
    : { startDate: r?.travelStart, pax: r?.pax };
}

const pricer = (d: DB) => {
  const by = pricesByProduct(d.productPrices);
  return (productId: string, unit: Unit, date: ISODate, pax: number, nights: number, usdRate = d.settings.usdRate) =>
    catalogCost(by.get(productId) ?? [], unit, date, { usdRate, pax, nights, oldPct: d.settings.oldPricePct });
};

const supplement = (lines: QuoteLine[], marginLand: number) => singleSupplementSell(singleSupplementCost(lines), marginLand) || undefined;
const money = (h: Parameters<typeof quoteTotals>[0], lines: QuoteLine[]) => {
  const t = quoteTotals({ ...h, rounding: "SHEET" }, lines);
  return { totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd };
};

/** Bản mới dựng từ tour mẫu: giá theo ngày đến + số khách của chuyến (dùng chung cho xem trước và lúc tạo) */
export function draftFromTour(d: DB, src: NonNullable<Awaited<ReturnType<typeof tourDetail>>>, info: NewQuoteInfo) {
  const price = pricer(d), groups = productGroupIndex(d.products);
  const draft = quoteFromTour(src.tour, src.days, src.lines, src.blocks, {
    pax: info.pax, rooms: info.rooms,
    priceOf: (pid, unit, dayNo, nights) => {
      const date = dayNo ? dayDate(info.start, dayNo) : info.start;
      return date ? price(pid, unit, date, info.pax, nights) : undefined;
    },
    groupOf: (pid) => groups.get(pid),
    vehicleRules: d.settings.vehicleRules,
  });
  const margins = defaultMargins(info.pax, d.settings);
  return { ...draft, margins, singleSupplement: supplement(draft.lines, margins.marginLand), money: money({ adults: info.adults, children: info.children, usdRate: d.settings.usdRate, ...margins }, draft.lines) };
}

/** Dịch vụ của 1 bản tính lại theo chuyến mới (số lượng, loại xe, giá danh mục) + % lãi theo cỡ đoàn mới */
function retrip(d: DB, src: Quote, to: { adults: number; children: number; rooms: number; startDate?: ISODate }, nDays: number) {
  const price = pricer(d), groups = productGroupIndex(d.products);
  const kmOf = (pid: string) => groups.get(pid)?.options.find((x) => x.product.id === pid)?.product.km;
  const { lines, kept } = retripLines(
    d.quoteLines.filter((x) => x.quoteId === src.id).sort((a, b) => a.sort - b.sort), Math.max(1, nDays), src, to,
    { priceOf: (l, date, pax) => kmCost(price(l.productId, l.unit, date, pax, l.times), kmOf(l.productId), l.km), groupOf: (pid) => groups.get(pid), vehicleRules: d.settings.vehicleRules },
  );
  // Giữ phần % lãi sales cộng thêm so với mức tối thiểu của cỡ đoàn (đoàn 20 khách 12% → đoàn 2 khách không được 12%)
  const min = (n: number) => minMarginFor(n, d.settings);
  const margins = {
    marginLand: Math.min(90, Math.max(0, src.marginLand - min(Math.max(1, src.adults + src.children)) + min(Math.max(1, to.adults + to.children)))),
    marginFlight: src.marginFlight, marginOverseas: src.marginOverseas,
  };
  return { lines, kept, margins };
}

/** Giá theo cỡ nhóm: cỡ "tự tính" lấy theo danh mục (snapshot lúc lưu), cỡ nhập tay giữ số sales nhập */
export function tiersOf(d: DB, h: Parameters<typeof catalogTier>[0] & { startDate?: ISODate }, lines: QuoteLine[], tiers: PaxTier[]): PaxTier[] {
  const price = pricer(d), groups = productGroupIndex(d.products);
  const kmOf = (pid: string) => groups.get(pid)?.options.find((x) => x.product.id === pid)?.product.km;
  return cleanTiers(tiers, h.adults + h.children).map((tier) => {
    if (!tier.auto) return { pax: tier.pax, price: tier.price };
    const r = catalogTier(h, lines, tier.pax, {
      repick: (l, n) => {
        const date = l.dayNo ? dayDate(h.startDate, l.dayNo) : h.startDate;
        return date ? kmCost(price(l.productId!, l.unit, date, n, l.times, h.usdRate), kmOf(l.productId!), l.km) : undefined;
      },
      minMargin: (n) => minMarginFor(n, d.settings),
      groupOf: (pid) => groups.get(pid),
      vehicleRules: d.settings.vehicleRules,
    });
    return { pax: tier.pax, price: r.landPerPaxUsd, auto: true, overseas: r.overseasPerPaxUsd };
  });
}

/**
 * Bản mới chép từ revision trước của chính chuyến này nhưng request / booking đã đổi ngày đi hoặc số khách:
 * giữ nguyên nội dung, tính lại số lượng, loại xe, giá, phụ thu phòng đơn, giá cỡ nhóm, tỷ giá theo chuyến hiện tại.
 * Không khác gì → undefined (chép nguyên).
 */
export function draftFromRev(d: DB, src: Quote, now: TripNow) {
  if (!tripDiffers(src, now)) return undefined;
  const nDays = d.quoteDays.filter((x) => x.quoteId === src.id).length;
  const oldPax = Math.max(1, src.adults + src.children);
  // Request chỉ ghi tổng số khách: tổng không đổi thì giữ cách chia người lớn / trẻ em của bản cũ
  const people = now.adults !== undefined ? { adults: Math.max(1, now.adults), children: now.children ?? 0 }
    : now.pax && now.pax !== oldPax ? { adults: now.pax, children: 0 } : { adults: src.adults, children: src.children };
  const pax = people.adults + people.children;
  const trip = { ...people, rooms: pax === oldPax ? src.rooms : Math.max(1, Math.ceil(pax / 2)), startDate: now.startDate ?? src.startDate };
  const usdRate = d.settings.usdRate;
  const singleGuests = Math.min(src.singleGuests ?? 0, pax);
  if (src.pricingMode === "MANUAL") {
    const priceLines = (src.priceLines ?? []).map((l) => (l.per === "PAX" && l.quantity === oldPax ? { ...l, quantity: pax } : l));
    const t = manualTotals({ ...src, ...trip, singleGuests }, priceLines);
    return { ...trip, singleGuests, priceLines, lines: d.quoteLines.filter((x) => x.quoteId === src.id), kept: [], margins: {}, usdRate: src.usdRate, singleSupplement: src.singleSupplement, paxTiers: src.paxTiers ?? [], money: { totalCost: 0, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd } };
  }
  const { lines, kept, margins } = retrip(d, src, trip, nDays);
  const old = d.quoteLines.filter((x) => x.quoteId === src.id);
  // Phụ thu đang đúng số tự tính → tính lại; đã sửa tay → giữ
  const singleSupplement = (src.singleSupplement ?? 0) === (supplement(old, src.marginLand) ?? 0) ? supplement(lines, margins.marginLand) : src.singleSupplement;
  const h = { ...src, ...trip, ...margins, usdRate, singleGuests, singleSupplement, rounding: "SHEET" as const };
  return { ...trip, singleGuests, priceLines: src.priceLines ?? [], lines, kept, margins, usdRate, singleSupplement, paxTiers: tiersOf(d, h, lines, src.paxTiers ?? []), money: money(h, lines) };
}

/**
 * Bản mới chép từ báo giá của khách khác: lấy chương trình, ảnh, dịch vụ, đoạn nội dung, % lãi; tính lại số lượng, loại xe, giá theo chuyến mới.
 * Không lấy tên khách (tiêu đề / lời mở đầu có nhắc tên), ghi chú nội bộ, hạn báo giá, giá cỡ nhóm, ô "không cần" của khách cũ.
 */
export function draftFromOther(d: DB, src: Quote, customerName: string | undefined, info: NewQuoteInfo) {
  const days = d.quoteDays.filter((x) => x.quoteId === src.id).sort((a, b) => a.dayNo - b.dayNo);
  const { lines, kept, margins } = retrip(d, src, { adults: info.adults, children: info.children, rooms: info.rooms, startDate: info.start }, days.length);
  const clean = (s?: string) => (mentionsName(s, customerName) ? undefined : s);
  return {
    days, lines, kept, margins,
    title: clean(src.title), introEn: customerName ? clean(stripGreeting(src.introEn)) : src.introEn,
    blocks: d.quoteBlocks.filter((x) => x.quoteId === src.id),
    nameDays: customerName ? days.filter((x) => mentionsName(`${x.title ?? ""} ${x.descriptionEn ?? ""}`, customerName)).map((x) => x.dayNo) : [],
    nameBlocks: customerName ? d.quoteBlocks.filter((x) => x.quoteId === src.id && mentionsName(`${x.title} ${x.bodyEn}`, customerName)).map((x) => x.title || BLOCK_KIND_LABEL[x.kind]) : [],
    singleSupplement: supplement(lines, margins.marginLand),
    money: money({ adults: info.adults, children: info.children, usdRate: d.settings.usdRate, ...margins }, lines),
  };
}
