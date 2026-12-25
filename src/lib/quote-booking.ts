import { addDays } from "./domain/dates";
import { bookingPricesFromQuote, type Quote, type QuoteDay, type QuoteLine } from "./domain/quote";
import { bookingPricesFromManual } from "./domain/quote-price";
import { tierBookingPrices } from "./domain/quote-tiers";

/** Dữ liệu điền sẵn cho hộp thoại "Chốt booking" từ 1 báo giá */
export function quoteForBooking(q: Quote, days: QuoteDay[], lines: QuoteLine[]) {
  // Bản giá tay: giá theo bảng giá sales nhập (dòng dịch vụ danh mục nếu có không tính)
  const p = q.pricingMode === "MANUAL" ? bookingPricesFromManual(q, q.priceLines ?? []) : bookingPricesFromQuote(q, lines);
  const n = Math.max(1, days.length);
  return {
    id: q.id,
    revision: q.revision,
    manual: q.pricingMode === "MANUAL",
    startDate: q.startDate,
    endDate: q.startDate ? addDays(q.startDate, n - 1) : undefined,
    adults: q.adults,
    children: q.children,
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
