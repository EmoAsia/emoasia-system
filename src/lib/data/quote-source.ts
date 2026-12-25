import "server-only";
import { diffDays } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import { defaultMargins, quoteTotals, type Quote, type QuoteLine } from "@/lib/domain/quote";
import { shiftRooms } from "@/lib/domain/quote-auto";
import { lineCoster } from "@/lib/domain/quote-reprice";
import { cleanTiers, shiftMargin } from "@/lib/domain/quote-tiers";
import { mentionsName, retripLines } from "@/lib/domain/quote-source";
import { quoteFromTour, singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";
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

/** Giá vốn danh mục của dòng cho 1 chuyến (ngày đến + tỉ giá), dùng chung với màn soạn và lúc lưu */
export function costerFor(d: Pick<DB, "products" | "productPrices" | "settings">, trip: { startDate?: ISODate; usdRate: number }) {
  const by = pricesByProduct(d.productPrices), products = new Map(d.products.map((p) => [p.id, p]));
  const of = lineCoster({
    productOf: (id) => products.get(id),
    pricesOf: (id) => by.get(id) ?? [],
    startDate: trip.startDate, usdRate: trip.usdRate, oldPct: d.settings.oldPricePct,
  });
  return (l: Parameters<typeof of>[0], pax: number) => of(l, pax)?.cost;
}

const supplement = (lines: QuoteLine[], marginLand: number) => singleSupplementSell(singleSupplementCost(lines), marginLand) || undefined;
const money = (h: Parameters<typeof quoteTotals>[0], lines: QuoteLine[]) => {
  const t = quoteTotals(h, lines);
  return { totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd };
};

/** Bản mới dựng từ tour mẫu: giá theo ngày đến + số khách của chuyến (dùng chung cho xem trước và lúc tạo) */
export function draftFromTour(d: DB, src: NonNullable<Awaited<ReturnType<typeof tourDetail>>>, info: NewQuoteInfo) {
  const costOf = costerFor(d, { startDate: info.start, usdRate: d.settings.usdRate }), groups = productGroupIndex(d.products);
  const draft = quoteFromTour(src.tour, src.days, src.lines, src.blocks, {
    pax: info.pax, rooms: info.rooms,
    costOf,
    groupOf: (pid) => groups.get(pid),
    vehicleRules: d.settings.vehicleRules,
  });
  const margins = defaultMargins(info.pax, d.settings);
  return { ...draft, margins, singleSupplement: supplement(draft.lines, margins.marginLand), money: money({ adults: info.adults, children: info.children, usdRate: d.settings.usdRate, ...margins }, draft.lines) };
}

/**
 * Bản mới chép từ báo giá của khách khác: lấy chương trình, ảnh, dịch vụ, đoạn nội dung, % lãi; tính lại số lượng, loại xe, giá theo chuyến mới.
 * Không lấy tên khách (tiêu đề / lời mở đầu có nhắc tên), ghi chú nội bộ, hạn báo giá, giá cỡ nhóm, ô "không cần" của khách cũ.
 */
export function draftFromOther(d: DB, src: Quote, customerName: string | undefined, info: NewQuoteInfo) {
  const groups = productGroupIndex(d.products);
  const days = d.quoteDays.filter((x) => x.quoteId === src.id).sort((a, b) => a.dayNo - b.dayNo);
  const { lines, kept } = retripLines(
    d.quoteLines.filter((x) => x.quoteId === src.id).sort((a, b) => a.sort - b.sort), Math.max(1, days.length), src,
    { adults: info.adults, children: info.children, rooms: info.rooms },
    { costOf: costerFor(d, { startDate: info.start, usdRate: d.settings.usdRate }), groupOf: (pid) => groups.get(pid), vehicleRules: d.settings.vehicleRules },
  );
  // Giữ phần % lãi sales cộng thêm so với mức tối thiểu của cỡ đoàn (đoàn 20 khách 12% → đoàn 2 khách không được 12%)
  const margins = {
    marginLand: shiftMargin(src.marginLand, Math.max(1, src.adults + src.children), info.pax, (n) => minMarginFor(n, d.settings)),
    marginFlight: src.marginFlight, marginOverseas: src.marginOverseas,
  };
  const clean = (s?: string) => (mentionsName(s, customerName) ? undefined : s);
  return {
    days, lines, kept, margins,
    title: clean(src.title), introEn: clean(src.introEn),
    blocks: d.quoteBlocks.filter((x) => x.quoteId === src.id),
    nameDays: customerName ? days.filter((x) => mentionsName(`${x.title ?? ""} ${x.descriptionEn ?? ""}`, customerName)).map((x) => x.dayNo) : [],
    singleSupplement: supplement(lines, margins.marginLand),
    money: money({ adults: info.adults, children: info.children, usdRate: d.settings.usdRate, ...margins }, lines),
  };
}

/**
 * Chốt booking với số khách / ngày đến khác báo giá: dịch vụ, số phòng, loại xe, giá vốn, % lãi tính lại theo chuyến thật
 * (cùng quy tắc với giá cỡ nhóm nên giá / khách khớp giá đã gửi cho cỡ đó) → bản chính của booking, Booking form và phiếu điều tour cùng một số.
 */
export function quoteForTrip(d: Pick<DB, "quoteDays" | "quoteLines" | "products" | "productPrices" | "settings">, q: Quote, trip: { adults: number; children: number; startDate: ISODate }): { quote: Quote; lines: QuoteLine[] } {
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id);
  const pax0 = Math.max(1, q.adults + q.children), pax = Math.max(1, trip.adults + trip.children);
  const head = { ...q, ...trip };
  if (q.pricingMode === "MANUAL" || (pax === pax0 && trip.startDate === q.startDate)) return { quote: head, lines };
  const to = { ...trip, rooms: shiftRooms(q.rooms, pax0, pax), singleGuests: Math.min(q.singleGuests ?? 0, pax) };
  const groups = productGroupIndex(d.products);
  const r = retripLines(lines, Math.max(1, d.quoteDays.filter((x) => x.quoteId === q.id).length), q, to, {
    costOf: costerFor(d, { startDate: trip.startDate, usdRate: q.usdRate }), groupOf: (pid) => groups.get(pid), vehicleRules: d.settings.vehicleRules,
  });
  const quote = { ...head, ...to, marginLand: shiftMargin(q.marginLand, pax0, pax, (n) => minMarginFor(n, d.settings)), paxTiers: cleanTiers(q.paxTiers ?? [], pax) };
  return { quote: { ...quote, ...money(quote, r.lines) }, lines: r.lines };
}
