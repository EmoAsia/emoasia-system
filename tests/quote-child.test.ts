import { describe, expect, it } from "vitest";
import { defaultInvoiceLines, invoiceTotals, linesFromBooking, type InvoiceCurrency } from "@/lib/domain/invoice";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";
import { adultPriceFor, bedGuests, bookingPricesFromQuote, childPctOf, focFor, guestSplit, marginForPrice, priceUnit, quoteTotals, type QuoteLine } from "@/lib/domain/quote";
import { autoCtx, autoQty, defaultRooms, shiftRooms } from "@/lib/domain/quote-auto";
import { programPriceRows } from "@/lib/domain/quote-price";
import { catalogTier, mainSplit, programPriceTable, tierBookingPrices } from "@/lib/domain/quote-tiers";
import { retripLines, tripDiffers, tripPeople } from "@/lib/domain/quote-source";
import { departureChecklist, supplierRequestMessage } from "@/lib/domain/ops";
import { headCount, partyEn, partyText } from "@/lib/domain/guests";
import { programMismatch } from "@/lib/domain/trip-change";

const L = (o: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "HOTEL", name: "x", unit: "ROOM_NIGHT", unitCost: 0, quantity: 1, times: 1, ...o });
const base = { adults: 2, children: 1, childPct: 50, rooms: 1, usdRate: 25_000, marginLand: 17, marginFlight: 8, marginOverseas: 10 };
const land = [L({ unitCost: 12_450_000, quantity: 1 })]; // bán 15 triệu = 600 USD
const money = (s: string) => Number(s.replace(/[^\d]/g, ""));

describe("giá trẻ em trong báo giá", () => {
  it("giá người lớn = tổng land ÷ (người lớn + % × trẻ em), tổng đoàn không đổi", () => {
    const t = quoteTotals(base, land);
    expect([t.per.total, t.child.total, t.clientTotal]).toEqual([240, 120, 600]);
    expect(t.clientTotal).toBe(quoteTotals({ ...base, childPct: 100 }, land).clientTotal);
    expect(t.pricePerPaxUsd).toBe(240);
    expect(priceUnit(base)).toBe("người lớn");
  });
  it("bản cũ chưa có %: trẻ em như người lớn", () => {
    const old = { ...base, childPct: undefined };
    expect(quoteTotals(old, land).per.total).toBe(200);
    expect(programPriceRows(old, land)).toEqual([{ label: "Total package", value: "200 USD / person", sub: "600 USD for 3 pax", total: true }]);
    expect(priceUnit(old)).toBe("khách");
  });
  it("vé máy bay: trẻ em trả như người lớn; land và tour nước ngoài theo %", () => {
    const lines = [...land, L({ category: "FLIGHT", unit: "PAX", unitCost: 2_300_000, quantity: 3 }), L({ category: "OVERSEAS_TOUR", unit: "PAX", unitCost: 2_250_000, quantity: 3 })];
    const t = quoteTotals(base, lines);
    expect([t.per.land, t.per.overseas, t.per.flight, t.child.land, t.child.overseas, t.child.flight]).toEqual([240, 120, 100, 120, 60, 100]);
    expect(t.clientTotal).toBe(2 * 460 + 280);
    expect(programPriceRows(base, lines).map((r) => [r.label, r.value])).toEqual([
      ["Land tour package – adult × 2", "240 USD / person"], ["Land tour package – child (4–9 years) × 1", "120 USD / person"],
      ["Overseas land tour – adult × 2", "120 USD / person"], ["Overseas land tour – child (4–9 years) × 1", "60 USD / person"],
      ["Airfares", "100 USD / person"], ["Total package", "1,200 USD"],
    ]);
    const p = bookingPricesFromQuote(base, lines);
    expect(p).toEqual({ landTourVN: 600 * 25_000, landTourIntl: 300 * 25_000, airfare: 300 * 25_000, total: 1200 * 25_000 });
  });
  it("trang khách: dòng Adult, Child, tổng đoàn nhân ra đúng", () => {
    const rows = programPriceRows(base, land);
    expect(rows).toEqual([
      { label: "Adult × 2", value: "240 USD / person" }, { label: "Child (4–9 years) × 1", value: "120 USD / person", instead: true },
      { label: "Total package", value: "600 USD", sub: "for 2 adults + 1 child", total: true },
    ]);
  });
  it("có cỡ nhóm khác: giá cỡ nhóm là giá người lớn, dòng trẻ em riêng, tổng của đoàn đúng", () => {
    const q = { ...base, paxTiers: [{ pax: 6, price: 150 }] };
    const rows = programPriceTable(q, land);
    expect(rows.map((r) => r.value)).toEqual(["240 USD / person", "150 USD / person", "120 USD / person", "600 USD"]);
    expect(rows[2]).toMatchObject({ label: "Child (4–9 years) × 1", instead: true });
    expect(rows.map((r) => r.who)).toEqual(["2 adults + 1 child", undefined, undefined, undefined]);
    expect(mainSplit(q, land).groupTotal).toBe(600);
  });
  it("mọi đoàn, mọi %: trang khách = booking = invoice, lãi không đổi quá số lẻ làm tròn", () => {
    for (const currency of ["USD", "VND"] as const) for (let adults = 1; adults <= 9; adults++) for (let children = 0; children <= 5; children++) for (const childPct of [0, 35, 50, 85, 100]) for (const foc of [0, 1]) {
      const q = { ...base, adults, children, childPct, foc, currency, singleSupplement: 1_234_567, singleGuests: adults % 3 === 1 && adults > 1 ? 1 : 0 };
      const lines = [L({ unitCost: 3_333_000, quantity: 3 }), L({ category: "FLIGHT", unit: "PAX", unitCost: 1_777_000, quantity: adults + children }), L({ category: "OVERSEAS_TOUR", unit: "PAX", unitCost: 987_000, quantity: adults + children })];
      const at = `${currency} ${adults}NL ${children}TE ${childPct}% foc ${foc}`;
      const t = quoteTotals(q, lines), g = t.guests;
      const total = programPriceRows(q, lines).at(-1)!;
      expect(money(total.value.includes("person") ? total.sub!.split(" for ")[0] : total.value), at).toBe(t.clientTotal);
      const p = bookingPricesFromQuote(q, lines);
      expect(p.landTourVN + p.landTourIntl + p.airfare, at).toBe(t.totalPrice);
      const raw = (t.cost.LAND / 0.83 + t.cost.FLIGHT / 0.92 + t.cost.OVERSEAS / 0.9) / t.per.rate;
      expect(Math.abs(t.clientTotal - t.per.single * q.singleGuests - raw), at).toBeLessThanOrEqual(g.pax * 1.5);
      // Invoice từ booking cùng tiền tệ
      const b = { adults, children, startDate: "2027-01-01", endDate: "2027-01-05", currency, fxRate: currency === "USD" ? 25_000 : 1, landTourVN: p.landTourVN / t.per.rate, landTourIntl: p.landTourIntl / t.per.rate, airfare: p.airfare / t.per.rate };
      const split = { childPct: g.childPct, foc: g.foc, single: q.singleGuests ? { guests: q.singleGuests, vnd: q.singleSupplement, usd: Math.round(q.singleSupplement / 25_000) } : undefined };
      const ls = defaultInvoiceLines(b, 25_000, currency as InvoiceCurrency, split);
      expect(invoiceTotals({ lines: ls, depositLandPct: 30, depositOtherPct: 100, currency }).total, at).toBeCloseTo(t.clientTotal, 2);
      if (children && childPct < 100) expect(ls.find((l) => /child/.test(l.description))!.unitPrice, at).toBeCloseTo(t.child.land, 2);
    }
  });
  it("giá đã thoả thuận → % lãi ra đúng giá người lớn", () => {
    const lines = [...land, L({ category: "FLIGHT", unit: "PAX", unitCost: 2_300_000, quantity: 3 })];
    expect(adultPriceFor(base, lines, quoteTotals(base, lines).clientTotal)).toBe(340);
    const m = marginForPrice(base, lines, 380)!;
    expect(quoteTotals({ ...base, marginLand: m }, lines).per.total).toBe(380);
  });
});

describe("khách miễn phí (FOC)", () => {
  const q = { ...base, adults: 16, children: 0, foc: 1, rooms: 8 };
  const lines = [L({ unitCost: 1_000_000, quantity: 8, times: 3 }), L({ category: "TICKET", unit: "PAX", unitCost: 300_000, quantity: 16 })];
  it("vốn tính đủ 16 người, giá chia cho 15 người trả", () => {
    const t = quoteTotals(q, lines);
    expect(t.totalCost).toBe(24_000_000 + 4_800_000);
    expect(t.clientTotal).toBe(t.per.total * 15);
    expect(t.per.total).toBe(Math.round(28_800_000 / 0.83 / 15 / 25_000));
    expect(programPriceRows(q, lines).at(-1)!.sub).toBe(`${t.clientTotal.toLocaleString("en-US")} USD for 15 paying guests + 1 free place`);
  });
  it("cỡ nhóm lớn hơn giữ suất miễn phí, nhỏ hơn thì không", () => {
    expect([focFor(q, 20), focFor(q, 16), focFor(q, 10)]).toEqual([1, 1, 0]);
    expect([catalogTier(q, lines, 20).payers, catalogTier(q, lines, 10).payers]).toEqual([19, 10]);
    const tiers = tierBookingPrices({ ...q, paxTiers: [{ pax: 10, price: 100 }, { pax: 20, price: 90 }] }, bookingPricesFromQuote(q, lines));
    expect(tiers.map((t) => t.landTourVN / 25_000)).toEqual([1000, 90 * 19]);
  });
  it("invoice: dòng land có FOC, tổng đúng", () => {
    const t = quoteTotals(q, lines);
    const b = { adults: 16, children: 0, startDate: "2027-01-01", endDate: "2027-01-04", currency: "USD" as const, fxRate: 25_000, landTourVN: t.clientTotal, landTourIntl: 0, airfare: 0 };
    expect(defaultInvoiceLines(b, 25_000, "USD", { foc: 1 })).toEqual([{ group: "PACKAGE", description: "4-day tour Vietnam", pax: 16, foc: 1, unitPrice: t.per.total }]);
  });
  it("luôn còn người trả tiền; giá tay không có FOC, % trẻ em", () => {
    expect(guestSplit({ adults: 2, children: 0, foc: 9 })).toMatchObject({ adults: 1, foc: 1 });
    expect(guestSplit({ adults: 4, children: 2, foc: 1, childPct: 50, pricingMode: "MANUAL" })).toMatchObject({ shares: 6, payers: 6, foc: 0 });
    expect(childPctOf({ adults: 2, children: 0, childPct: 50 })).toBe(50);
  });
});

describe("invoice đi theo booking khi có dòng Child", () => {
  const b = { adults: 2, children: 1, startDate: "2027-01-01", endDate: "2027-01-05", currency: "USD" as const, fxRate: 25_000, landTourVN: 600, landTourIntl: 0, airfare: 0 };
  it("dựng lại không nhân đôi dòng Child, giữ dòng sales thêm", () => {
    const lines = [...defaultInvoiceLines(b, 25_000, "USD", { childPct: 50 }), { group: "OTHER" as const, description: "Visa", pax: 3, unitPrice: 25 }];
    const next = linesFromBooking({ lines, currency: "USD", fxRate: 25_000 }, { ...b, children: 2, landTourVN: 720 }, { childPct: 50 });
    expect(next.map((l) => [l.description, l.pax, l.unitPrice])).toEqual([["5-day tour Vietnam", 2, 240], ["5-day tour Vietnam – child (4–9 years)", 2, 120], ["Visa", 3, 25]]);
  });
});

describe("phòng: trẻ em trả giá trẻ em ngủ chung", () => {
  it("không thêm phòng, mỗi phòng tối đa 3 người", () => {
    const rooms = (adults: number, children: number, childPct?: number) => defaultRooms({ adults, children, childPct });
    expect([rooms(2, 1, 50), rooms(2, 1), rooms(2, 2, 50), rooms(4, 2, 50), rooms(3, 1, 50), rooms(1, 1, 50)]).toEqual([1, 2, 2, 2, 2, 1]);
    expect([bedGuests({ adults: 2, children: 1, childPct: 85 }), bedGuests({ adults: 2, children: 1, childPct: 100 })]).toEqual([2, 3]);
    expect(shiftRooms(1, { adults: 2, children: 0, childPct: 50 }, { adults: 2, children: 1, childPct: 50 })).toBe(1);
    expect(shiftRooms(2, { adults: 2, children: 1, childPct: 100 }, { adults: 2, children: 1, childPct: 50 })).toBe(1);
  });
  it("vốn phòng theo số khách cần giường, vé vẫn đủ người; phiếu điều tour đặt đúng số phòng", () => {
    const c = autoCtx({ ...base, rooms: 1 }, 3, []);
    const q = (o: Partial<QuoteLine>) => autoQty(L(o), c).quantity;
    expect([q({}), q({ category: "TICKET", unit: "PAX" }), q({ category: "CRUISE", unit: "PAX", perPax: 2 })]).toEqual([1, 3, 1]);
    const ops = opsServicesFromQuote([L({ unitCost: 1, quantity: 1.5 })], "2027-01-01", new Map(), new Map(), undefined, undefined, { beds: 3, rooms: 2, singles: 1 });
    expect(ops[0].quantity).toBe(2);
  });
  it("3 người lớn → 2 người lớn + 1 trẻ: phòng về 1, vé vẫn 3", () => {
    const from = { adults: 3, children: 0, childPct: 50, rooms: 2 }, to = { adults: 2, children: 1, childPct: 50, rooms: 1 };
    const r = retripLines([L({ quantity: 1.5, unitCost: 5 }), L({ category: "TICKET", unit: "PAX", quantity: 3, unitCost: 5 })], 3, from, to, { costOf: () => 5, groupOf: () => undefined });
    expect(r.lines.map((l) => l.quantity)).toEqual([1, 3]);
  });
});

describe("em bé dưới 4 tuổi", () => {
  const p = { adults: 2, children: 1, infants: 1 };
  it("không tính giá, có trong danh sách khách và câu chữ", () => {
    expect(headCount(p)).toBe(4);
    expect(partyText(p)).toBe("2 người lớn + 1 trẻ em + 1 em bé");
    expect([partyEn(p), partyEn({ adults: 4, children: 0 }), partyEn({ adults: 1, children: 0 })]).toEqual(["2 adults + 1 child + 1 infant", "4 travellers", "1 traveller"]);
    expect(quoteTotals({ ...base, ...p } as never, land).clientTotal).toBe(600);
    const c = departureChecklist({ booking: { ...p, startDate: "2027-01-01", endDate: "2027-01-05" }, travellers: [{ name: "a" }, { name: "b" }, { name: "c" }], flights: [], services: [], paid: 0, today: "2026-12-01" });
    expect(c.find((x) => x.key === "travellers")).toMatchObject({ ok: false, detail: "3/4" });
    expect(supplierRequestMessage({ booking: { code: "X", customerName: "A", ...p }, services: [], travellers: [] })).toContain("3 khách (1 trẻ em 4–9 tuổi, thêm 1 em bé dưới 4 tuổi)");
  });
  it("request ghi tổng 4 người, bản tách 1 em bé: không phải đã đổi số khách", () => {
    expect(tripDiffers(p, { pax: 4 })).toBe(false);
    expect(tripDiffers(p, { pax: 3 })).toBe(false);
    expect(tripDiffers(p, { pax: 5 })).toBe(true);
    expect(tripDiffers(p, { pax: 3, adults: 2, children: 1, infants: 0 })).toBe(true);
    expect(tripPeople(p, { pax: 3, adults: 2, children: 1, infants: 2 })).toEqual({ adults: 2, children: 1, infants: 2 });
  });
});

describe("chương trình lệch booking", () => {
  const T = { startDate: "2027-01-01", endDate: "2027-01-04" }, q = { startDate: T.startDate, itinerarySource: "BUILDER" as const };
  it("cùng số khách mà khác cách chia: báo khi trẻ em trả giá riêng", () => {
    expect(programMismatch({ ...q, adults: 3, children: 0, childPct: 50 }, 4, { ...T, adults: 2, children: 1 })).toEqual({ program: "3 người lớn", booking: "2 người lớn + 1 trẻ em" });
    expect(programMismatch({ ...q, adults: 3, children: 0 }, 4, { ...T, adults: 2, children: 1 })).toBeUndefined();
  });
});
