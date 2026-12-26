import { addDays } from "./domain/dates";
import { isExpired, quoteValidUntil } from "./domain/program";
import { quotesOfOwner } from "./domain/quote-owner";
import { bookingPricesFromQuote, childPricedApart, priceUnit, type Quote, type QuoteDay, type QuoteLine } from "./domain/quote";
import { bookingPricesFromManual } from "./domain/quote-price";
import { tierBookingPrices } from "./domain/quote-tiers";

/** Dữ liệu điền sẵn cho hộp thoại "Chốt booking" từ 1 báo giá */
export type QuoteForBooking = ReturnType<typeof quoteForBooking>;

export function quoteForBooking(q: Quote, days: QuoteDay[], lines: QuoteLine[]) {
  // Bản giá tay: giá theo bảng giá sales nhập (dòng dịch vụ danh mục nếu có không tính)
  const p = q.pricingMode === "MANUAL" ? bookingPricesFromManual(q, q.priceLines ?? []) : bookingPricesFromQuote(q, lines);
  const n = Math.max(1, days.length);
  return {
    id: q.id,
    revision: q.revision,
    /** Giá đã báo khách + khách đã đồng ý bản này chưa (ô Nguồn giá) */
    priceText: q.currency === "VND" ? (q.pricePerPax > 0 ? `${Math.round(q.pricePerPax).toLocaleString("vi-VN")}đ/${priceUnit(q)}` : "") : q.pricePerPaxUsd > 0 ? `USD ${q.pricePerPaxUsd.toLocaleString("en-US")}/${priceUnit(q)}` : "",
    agreed: q.customerConfirmedAt ? ("khách xác nhận" as const) : q.status === "ACCEPTED" ? ("khách chốt" as const) : undefined,
    manual: q.pricingMode === "MANUAL",
    startDate: q.startDate,
    endDate: q.startDate ? addDays(q.startDate, n - 1) : undefined,
    adults: q.adults,
    children: q.children,
    infants: q.infants ?? 0,
    /** Trẻ em trả giá riêng (dưới 100% người lớn): đổi cách chia người lớn / trẻ em thì tổng cũng đổi */
    childRate: childPricedApart(q),
    childFrom: q.childFrom,
    adultFrom: q.adultFrom,
    landTourVN: p.landTourVN,
    landTourIntl: p.landTourIntl,
    airfare: p.airfare,
    /** Tỷ giá của báo giá — điền sẵn khi chốt booking bằng USD (giá quy lại đúng số USD của báo giá) */
    usdRate: q.usdRate,
    /** Tiền tệ đã báo khách → mặc định tiền tệ booking khi chốt (INR… → USD) */
    currency: (q.currency === "VND" ? "VND" : "USD") as "USD" | "VND",
    /** Số dòng giá vốn sales sửa tay / tự nhập: chốt khác số khách, ngày thì không tự tính lại được */
    handCosts: q.pricingMode === "MANUAL" ? 0 : lines.filter((l) => (l.costManual || !l.productId) && l.unitCost > 0).length,
    /** Giá điền sẵn cho các cỡ nhóm khác (khi số khách lúc chốt khớp 1 cỡ nhóm) */
    tiers: tierBookingPrices(q, p),
  };
}

/**
 * Các RV lấy được làm nguồn giá khi tạo booking: đã gửi khách hoặc đã chốt. Bản nên dùng đứng đầu —
 * khách chốt (khách bấm xác nhận cũng thành chốt) › khách từng xác nhận › bản đang xem › gửi mới nhất.
 */
export function quotesForBooking(
  d: { quotes: Quote[]; quoteDays: QuoteDay[]; quoteLines: QuoteLine[]; settings: { quoteValidDays?: number } },
  requestId: string,
  today: string,
  viewing?: string,
): (QuoteForBooking & { expired: boolean })[] {
  const rank = (q: Quote) => (q.status === "ACCEPTED" ? 0 : q.customerConfirmedAt ? 1 : q.id === viewing ? 2 : 3);
  return quotesOfOwner(d.quotes, { requestId })
    .filter((q) => q.status === "SENT" || q.status === "ACCEPTED")
    .sort((a, b) => rank(a) - rank(b) || b.revision - a.revision)
    .map((q) => ({
      ...quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id)),
      expired: isExpired(quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14), today),
    }));
}
