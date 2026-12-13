import type { Booking, Lead } from "./types";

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

/** Request / booking của 1 bản: bản của booking → booking + request gốc (nếu có); bản của request → request + booking đã chốt (nếu có) */
export function quoteTrip(d: { requests: Lead[]; bookings: Booking[] }, q: QuoteOwnerRef): { r?: Lead; b?: Booking } {
  if (q.bookingId) {
    const b = d.bookings.find((x) => x.id === q.bookingId);
    return { b, r: b?.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined };
  }
  const r = q.requestId ? d.requests.find((x) => x.id === q.requestId) : undefined;
  return { r, b: r?.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined };
}
