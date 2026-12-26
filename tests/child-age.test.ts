import { describe, expect, it } from "vitest";
import { ageInfo, childAgeEn, fillAges, paxNote } from "@/lib/domain/guests";
import { adultPriceFor, bedGuests, bookingPricesFromQuote, guestSplit, hasChildRate, marginForPrice, quoteTotals, type QuoteLine } from "@/lib/domain/quote";
import { programPriceRows } from "@/lib/domain/quote-price";
import { defaultInvoiceLines, invoiceTotals, linesFromBooking } from "@/lib/domain/invoice";

// Mốc khác giá trị ban đầu: trẻ em 3–11, vé máy bay trẻ em 75%
const ages = { childFrom: 3, adultFrom: 12 };
const q = { ...ages, adults: 2, children: 1, childPct: 50, childAirPct: 75, rooms: 1, usdRate: 25_000, marginLand: 20, marginFlight: 0, marginOverseas: 0, currency: "VND" as const };
// Vốn land 8tr → bán 10tr; vé 3 × 2tr = 6tr. Người lớn: 10/2,5 + 6/2,75; trẻ: 50% land + 75% vé
const lines = [
  { category: "OTHER", unit: "GROUP", unitCost: 8_000_000, quantity: 1, times: 1 },
  { category: "FLIGHT", unit: "PAX", unitCost: 2_000_000, quantity: 3, times: 1 },
] as QuoteLine[];

describe("mốc tuổi cấu hình", () => {
  it("chữ theo mốc", () => {
    expect(ageInfo(ages).children).toBe("Từ 3 đến 11 tuổi");
    expect(ageInfo(ages).adults).toContain("Từ 12 tuổi");
    expect(childAgeEn(ages)).toBe("3–11 years");
    expect(paxNote({ ...ages, adults: 2, children: 1, infants: 1 })).toBe("1 trẻ em 3–11 tuổi, thêm 1 em bé dưới 3 tuổi");
    expect(fillAges("Under {{child_from}}, {{child_from}}–{{ child_to }}, {{adult_from}}+ {{other}}", ages)).toBe("Under 3, 3–11, 12+ {{other}}");
    expect(childAgeEn()).toBe("4–9 years");
  });

  it("% vé máy bay trẻ em: chia lại, tổng đoàn giữ (lệch tối đa do làm tròn)", () => {
    const t = quoteTotals(q, lines);
    // vé NL = 6tr / 2,75 = 2.181.818; trẻ 75% = 1.636.364. Land NL = 4tr, trẻ 2tr
    expect([t.per.flight, t.child.flight, t.per.total, t.child.total]).toEqual([2_181_818, 1_636_364, 6_181_818, 3_636_364]);
    expect(t.clientTotal).toBe(16_000_000);
    expect(t.guests.airShares).toBe(2.75);
    expect(bookingPricesFromQuote(q, lines)).toEqual({ landTourVN: 10_000_000, landTourIntl: 0, airfare: 6_000_000, total: 16_000_000 });
    expect(marginForPrice(q, lines, t.per.total)).toBeCloseTo(20, 1);
    expect(adultPriceFor(q, lines, t.clientTotal)).toBe(t.per.total);
    const labels = programPriceRows(q, lines).map((r) => r.label);
    expect(labels).toEqual(["Land tour package – adult × 2", "Land tour package – child (3–11 years) × 1", "Airfares – adult × 2", "Airfares – child (3–11 years) × 1", "Total package"]);
  });

  it("chỉ vé rẻ hơn (land 100%): trẻ vẫn cần giường", () => {
    const g = { ...q, childPct: 100 };
    expect(hasChildRate(guestSplit(g))).toBe(true);
    expect(bedGuests(g)).toBe(3);
  });

  it("invoice: dòng child theo mốc booking, vé tách riêng, dựng lại không nhân đôi", () => {
    const b = { ...ages, adults: 2, children: 1, startDate: "2027-03-01", endDate: "2027-03-04", landTourVN: 10_000_000, landTourIntl: 0, airfare: 6_000_000, currency: "VND" as const, fxRate: 1 };
    const split = { childPct: 50, childAirPct: 75 };
    const out = defaultInvoiceLines(b, 25_000, "VND", split);
    expect(out.map((l) => [l.description, l.pax, l.unitPrice])).toEqual([
      ["4-day tour Vietnam", 2, 4_000_000],
      ["4-day tour Vietnam – child (3–11 years)", 1, 2_000_000],
      ["Flights", 2, 2_181_818],
      ["Flights – child (3–11 years)", 1, 1_636_364],
    ]);
    expect(invoiceTotals({ lines: out, adjustments: [] } as never).subtotal).toBe(16_000_000);
    expect(linesFromBooking({ lines: out, currency: "VND", fxRate: 25_000 }, b, split)).toEqual(out);
  });
});
