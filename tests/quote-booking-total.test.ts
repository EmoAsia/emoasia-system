import { describe, expect, it } from "vitest";
import { pricesInBooking, sellingPriceRaw } from "@/lib/domain/finance";
import { defaultInvoiceLines, invoiceTotals } from "@/lib/domain/invoice";
import { programPriceRows } from "@/lib/domain/quote-price";
import type { Quote, QuoteLine } from "@/lib/domain/quote";
import { quoteForBooking } from "@/lib/quote-booking";

/** Một con số từ trang khách → booking → invoice: giá / khách đã làm tròn × số khách */
const Q = (o: Partial<Quote>): Quote => ({ id: "q", revision: 1, status: "SENT", adults: 3, children: 0, rooms: 2, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_500, currency: "USD", totalCost: 0, totalPrice: 0, pricePerPax: 0, pricePerPaxUsd: 0, createdAt: "", updatedAt: "", ...o });
const L = (o: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "JOIN_TOUR", name: "x", unit: "PAX", unitCost: 0, quantity: 3, times: 1, ...o });
const shown = (q: Quote, ls: QuoteLine[]) => { const r = programPriceRows(q, ls).at(-1)!; return Number(/([\d,]+) USD for/.exec(r.sub ?? "")![1].replace(/,/g, "")); };

describe("tổng trên trang khách = giá booking = invoice", () => {
  for (const pax of [2, 3, 4, 7]) it(`${pax} khách, có vé bay và tour nước ngoài`, () => {
    for (let i = 0; i < 40; i++) {
      const ls = [L({ unitCost: 3_137_000 + i * 41_300, quantity: pax }), L({ category: "FLIGHT", unitCost: 1_913_000 + i * 17_700, quantity: pax }), L({ category: "OVERSEAS_TOUR", unitCost: 2_071_000 + i * 9_900, quantity: pax })];
      const q = Q({ adults: pax });
      const p = pricesInBooking({ currency: "USD", fxRate: q.usdRate }, quoteForBooking(q, [], ls));
      expect(sellingPriceRaw(p)).toBe(shown(q, ls));
      const b = { startDate: "2027-03-10", endDate: "2027-03-14", adults: pax, children: 0, ...p, currency: "USD" as const, fxRate: q.usdRate };
      expect(invoiceTotals({ currency: "USD", lines: defaultInvoiceLines(b, q.usdRate, "USD"), depositLandPct: 30, depositOtherPct: 100 }).total).toBeCloseTo(shown(q, ls), 1);
    }
  });
  it("tỷ giá booking khác tỷ giá báo giá: số USD khách đã đồng ý không đổi", () => {
    const q = Q({}), ls = [L({ unitCost: 7_000_000 })], p = quoteForBooking(q, [], ls);
    expect(sellingPriceRaw(pricesInBooking({ currency: "USD", fxRate: 26_000 }, p))).toBe(shown(q, ls));
    // Báo khách VND mà booking tính USD: quy theo tỷ giá booking
    const vnd = quoteForBooking(Q({ currency: "VND" }), [], ls);
    expect(sellingPriceRaw(pricesInBooking({ currency: "USD", fxRate: 26_000 }, vnd))).toBe(Math.round(vnd.landTourVN / 26_000));
    // Booking tính VND: đúng số VND của báo giá
    expect(sellingPriceRaw(pricesInBooking({ currency: "VND", fxRate: 1 }, p))).toBe(p.landTourVN);
  });
});
