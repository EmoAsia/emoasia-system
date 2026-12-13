import { describe, expect, it } from "vitest";
import { quoteTrip, quotesOfOwner, sameQuoteOwner } from "@/lib/domain/quote-owner";

describe("chủ của bản báo giá / chương trình", () => {
  const qs = [
    { id: "a", requestId: "r", revision: 2 },
    { id: "b", requestId: "r", revision: 1 },
    { id: "c", bookingId: "k", revision: 2 },
    { id: "d", requestId: "x", revision: 1 },
  ];
  it("bản của request không lẫn với chương trình của booking", () => {
    expect(quotesOfOwner(qs, { requestId: "r" }).map((x) => x.id)).toEqual(["b", "a"]);
    expect(quotesOfOwner(qs, { bookingId: "k" }).map((x) => x.id)).toEqual(["c"]);
    expect(sameQuoteOwner({ bookingId: "k" }, { requestId: "r", bookingId: "k" })).toBe(true);
    expect(sameQuoteOwner({ requestId: "r" }, { requestId: "r", bookingId: "k" })).toBe(false);
    expect(sameQuoteOwner({}, {})).toBe(false);
  });
  it("request / booking của 1 bản", () => {
    const d = {
      requests: [{ id: "r", bookingId: "k" }],
      bookings: [{ id: "k", requestId: "r" }, { id: "z" }],
    } as never;
    expect(quoteTrip(d, { requestId: "r" })).toMatchObject({ r: { id: "r" }, b: { id: "k" } });
    expect(quoteTrip(d, { bookingId: "k" })).toMatchObject({ r: { id: "r" }, b: { id: "k" } });
    // Booking cũ không có request
    expect(quoteTrip(d, { bookingId: "z" })).toEqual({ b: { id: "z" }, r: undefined });
  });
});
