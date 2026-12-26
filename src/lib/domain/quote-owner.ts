import type { Booking, Lead } from "./types";
import type { PricingMode } from "./quote-price";
import type { ItinerarySource } from "./quote";

/**
 * Chủ của 1 bản báo giá / chương trình: request (lịch sử chào giá trước khi chốt) hoặc booking (chương trình của booking,
 * chép từ request lúc chốt hoặc soạn ngay trong booking). Số RV đánh theo từng chủ.
 */
export type QuoteOwnerRef = { requestId?: string | null; bookingId?: string | null };

export const sameQuoteOwner = (a: QuoteOwnerRef, b: QuoteOwnerRef) =>
  a.bookingId ? a.bookingId === b.bookingId : !b.bookingId && !!a.requestId && a.requestId === b.requestId;

/** Các bản cùng chủ, xếp theo RV tăng dần */
export function quotesOfOwner<Q extends QuoteOwnerRef & { revision: number }>(quotes: Q[], owner: QuoteOwnerRef): Q[] {
  return quotes.filter((q) => sameQuoteOwner(owner, q)).sort((a, c) => a.revision - c.revision);
}

const withCustomer = (q: { status: string }) => q.status === "SENT" || q.status === "ACCEPTED";

/**
 * Bản mới hơn mà khách đang giữ link `q` nên xem: bản đã gửi có RV cao hơn cùng chủ; link chào giá của request đã chốt
 * → bản mới nhất của booking (từ lúc chốt, chương trình được sửa ở booking).
 */
export function newerQuote<Q extends QuoteOwnerRef & { revision: number; status: string }>(d: { requests: Lead[]; bookings: Booking[]; quotes: Q[] }, q: Q): Q | undefined {
  const { b } = q.bookingId ? {} : quoteTrip(d, q);
  const ofBooking = b && quotesOfOwner(d.quotes, { bookingId: b.id }).filter(withCustomer).at(-1);
  // Bản được chốt và bản chép sang booking là một nội dung
  if (ofBooking && q.status === "ACCEPTED" && ofBooking.revision === q.revision) return undefined;
  return ofBooking ?? quotesOfOwner(d.quotes, q).filter((x) => x.revision > q.revision && withCustomer(x)).at(-1);
}

/** Request / booking của 1 bản: bản của booking → booking + request gốc (nếu có); bản của request → request + booking đã chốt (nếu có) */
export function quoteTrip(d: { requests: Lead[]; bookings: Booking[] }, q: QuoteOwnerRef): { r?: Lead; b?: Booking } {
  if (q.bookingId) {
    const b = d.bookings.find((x) => x.id === q.bookingId);
    return { b, r: b?.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined };
  }
  const r = q.requestId ? d.requests.find((x) => x.id === q.requestId) : undefined;
  return { r, b: r?.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined };
}

/**
 * Bản của request chỉ báo giá từ danh mục + soạn chương trình trong app. Giá tay / link ngoài chỉ dùng ở booking
 * (nhập booking chốt ngoài app). Bản cũ của request đã lỡ là giá tay / link vẫn giữ cách đó (current) cho tới khi đổi.
 */
export const catalogOnlyQuote = (q: QuoteOwnerRef) => !q.bookingId;
export const REQUEST_CATALOG_ONLY = "Báo giá của request chỉ tính từ danh mục và soạn chương trình trong app — giá tay / link ngoài chỉ dùng ở booking";

export function allowedPricingModes(q: QuoteOwnerRef, current?: PricingMode): PricingMode[] {
  return catalogOnlyQuote(q) && current !== "MANUAL" ? ["CATALOG"] : ["CATALOG", "MANUAL"];
}

export function allowedItinerarySources(q: QuoteOwnerRef, current?: ItinerarySource): ItinerarySource[] {
  return catalogOnlyQuote(q) && current !== "LINK" ? ["BUILDER"] : ["BUILDER", "LINK"];
}
