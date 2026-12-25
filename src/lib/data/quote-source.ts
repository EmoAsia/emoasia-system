import "server-only";
import { catalogCost, type Unit } from "@/lib/domain/catalog";
import { diffDays } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import { defaultMargins, quoteTotals, type Quote, type QuoteLine } from "@/lib/domain/quote";
import { kmCost } from "@/lib/domain/quote-auto";
import { manualTotals } from "@/lib/domain/quote-price";
import { mentionsName, retripLines } from "@/lib/domain/quote-source";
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

const pricer = (d: DB) => {
  const by = pricesByProduct(d.productPrices);
  return (productId: string, unit: Unit, date: ISODate, pax: number, nights: number) =>
    catalogCost(by.get(productId) ?? [], unit, date, { usdRate: d.settings.usdRate, pax, nights, oldPct: d.settings.oldPricePct });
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

/**
 * Bản mới chép từ báo giá của khách khác: lấy chương trình, ảnh, dịch vụ, đoạn nội dung, % lãi; tính lại số lượng, loại xe, giá theo chuyến mới.
 * Không lấy tên khách (tiêu đề / lời mở đầu có nhắc tên), ghi chú nội bộ, hạn báo giá, giá cỡ nhóm, ô "không cần" của khách cũ.
 */
export function draftFromOther(d: DB, src: Quote, customerName: string | undefined, info: NewQuoteInfo) {
  const price = pricer(d), groups = productGroupIndex(d.products);
  const days = d.quoteDays.filter((x) => x.quoteId === src.id).sort((a, b) => a.dayNo - b.dayNo);
  const kmOf = (pid: string) => groups.get(pid)?.options.find((x) => x.product.id === pid)?.product.km;
  const { lines, kept } = retripLines(
    d.quoteLines.filter((x) => x.quoteId === src.id).sort((a, b) => a.sort - b.sort), Math.max(1, days.length), src,
    { adults: info.adults, children: info.children, rooms: info.rooms, startDate: info.start },
    { priceOf: (l, date, pax) => kmCost(price(l.productId, l.unit, date, pax, l.times), kmOf(l.productId), l.km), groupOf: (pid) => groups.get(pid), vehicleRules: d.settings.vehicleRules },
  );
  // Giữ phần % lãi sales cộng thêm so với mức tối thiểu của cỡ đoàn (đoàn 20 khách 12% → đoàn 2 khách không được 12%)
  const min = (n: number) => minMarginFor(n, d.settings);
  const margins = {
    marginLand: Math.min(90, Math.max(0, src.marginLand - min(Math.max(1, src.adults + src.children)) + min(info.pax))),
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
 * Bản của chính booking → ngày + số khách hiện tại của booking. Từ danh mục: như chép báo giá khác (số lượng, loại xe, giá tính lại);
 * giá tay: dòng "/ khách" đang đúng số khách cũ đổi theo, đơn giá giữ nguyên.
 */
export function fitToTrip(d: DB, src: Quote, info: NewQuoteInfo): { header: Partial<Quote>; lines?: QuoteLine[] } {
  const was = Math.max(1, src.adults + src.children);
  const trip = { startDate: info.start, adults: info.adults, children: info.children, rooms: info.rooms, paxTiers: [], singleGuests: was === info.pax ? src.singleGuests : 0 };
  if (src.pricingMode === "MANUAL") {
    const priceLines = (src.priceLines ?? []).map((l) => (l.per === "PAX" && l.quantity === was ? { ...l, quantity: info.pax } : l));
    const t = manualTotals({ ...src, ...trip }, priceLines);
    return { header: { ...trip, priceLines, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd } };
  }
  const x = draftFromOther(d, src, undefined, info);
  const header = { ...trip, ...x.margins, singleSupplement: x.singleSupplement, usdRate: d.settings.usdRate };
  const t = quoteTotals({ ...src, ...header, rounding: "SHEET" }, x.lines);
  return { header: { ...header, totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd }, lines: x.lines };
}
