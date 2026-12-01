import { addDays } from "./domain/dates";
import { bookingPricesFromQuote, type Quote, type QuoteDay, type QuoteLine } from "./domain/quote";

/** Dữ liệu điền sẵn cho hộp thoại "Chốt booking" từ 1 báo giá */
export function quoteForBooking(q: Quote, days: QuoteDay[], lines: QuoteLine[]) {
  const p = bookingPricesFromQuote(q, lines);
  const n = Math.max(1, days.length);
  return {
    id: q.id,
    revision: q.revision,
    startDate: q.startDate,
    endDate: q.startDate ? addDays(q.startDate, n - 1) : undefined,
    adults: q.adults,
    children: q.children,
    landTourVN: p.landTourVN,
    landTourIntl: p.landTourIntl,
    airfare: p.airfare,
  };
}
