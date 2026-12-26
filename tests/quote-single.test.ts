import { describe, expect, it } from "vitest";
import { defaultInvoiceLines, invoiceTotals } from "@/lib/domain/invoice";
import { bookingPricesFromQuote, halfRoomCost, lineAmount, linesWithSingles, quoteTotals, toUsd, type QuoteLine } from "@/lib/domain/quote";
import { autoCtx, autoQty, costRooms } from "@/lib/domain/quote-auto";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";
import { bookingPricesFromManual, manualTotals, programPriceRows, type ManualPriceLine } from "@/lib/domain/quote-price";
import { catalogTier, mainSplit, programPriceTable, tierBookingPrices } from "@/lib/domain/quote-tiers";

const q = { adults: 5, children: 0, rooms: 3, marginLand: 20, marginFlight: 8, marginOverseas: 10, usdRate: 25_000, singleSupplement: 2_500_000 };
const hotel: QuoteLine = { id: "h", sort: 0, dayNo: 1, category: "HOTEL", name: "KS", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 2.5, times: 4 };
const bus: QuoteLine = { id: "x", sort: 1, dayNo: 1, category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", unitCost: 10_000_000, quantity: 1, times: 1 };
const lines = [hotel, bus]; // vốn 20tr → bán 25tr → 5tr / khách = 200 USD; phòng đơn vốn 2tr

describe("khách ở phòng đơn", () => {
  it("0 khách: tổng như cũ, mức phụ thu không cộng", () => {
    const t = quoteTotals(q, lines);
    expect(t).toMatchObject({ totalPrice: 25_000_000, totalCost: 20_000_000, singlePrice: 0, singleCost: 0, pricePerPaxUsd: 200, totalUsd: 1000 });
    expect(programPriceRows(q, lines)).toHaveLength(1);
    // Không ai trả phụ thu mà phiếu điều tour đặt đủ 3 phòng → vốn thêm đúng nửa phòng × 4 đêm, màn soạn báo trước lãi còn lại
    const booked = opsServicesFromQuote(lines, "2027-03-01", new Map(), new Map()).reduce((x, l) => x + l.unitPrice * l.quantity, 0);
    expect(halfRoomCost(lines)).toBe(2_000_000);
    expect(booked - t.totalCost).toBe(2_000_000);
    expect(halfRoomCost([{ ...hotel, quantity: 3 }, bus])).toBe(0);
  });
  it("1 khách: cộng vào tổng, vốn, giá booking; giá / khách ghép đôi giữ nguyên", () => {
    const s = { ...q, singleGuests: 1 };
    expect(quoteTotals(s, lines)).toMatchObject({ totalPrice: 27_500_000, totalCost: 22_000_000, pricePerPax: 5_000_000, pricePerPaxUsd: 200, totalUsd: 1100 });
    expect(quoteTotals(s, lines).marginPct).toBeCloseTo(20);
    expect(bookingPricesFromQuote(s, lines)).toMatchObject({ landTourVN: 27_500_000, total: 27_500_000 });
    expect(mainSplit(s, lines).landPerPax).toBe(200);
  });
  it("vốn so với phiếu điều tour gồm nửa phòng của khách phòng đơn", () => {
    const boat: QuoteLine = { id: "c", sort: 2, dayNo: 5, category: "CRUISE", name: "Tàu", unit: "PAX", unitCost: 4_000_000, quantity: 2.5, times: 1, perPax: 2 };
    const all = [...lines, boat], s = { ...q, singleGuests: 1 };
    expect(linesWithSingles(s, all).reduce((t, l) => t + lineAmount(l), 0)).toBe(quoteTotals(s, all).totalCost);
    expect(linesWithSingles(q, all)).toBe(all);
  });
  it("không quá số khách", () => expect(quoteTotals({ ...q, singleGuests: 99 }, lines).singlePrice).toBe(12_500_000));
  it("trang khách: dòng riêng + tổng đoàn, USD / VND / nhiều cỡ nhóm", () => {
    const s = { ...q, singleGuests: 1 };
    expect(programPriceRows(s, lines).map((r) => [r.label, r.value])).toEqual([["Land tour package", "200 USD / person"], ["Single supplement × 1", "100 USD / person"], ["Total package", "1,100 USD"]]);
    expect(programPriceRows({ ...s, currency: "VND" }, lines).at(-1)?.value).toBe("27,500,000 VND");
    const rows = programPriceTable({ ...s, paxTiers: [{ pax: 8, price: 180 }] }, lines);
    expect(rows.map((r) => r.label)).toEqual(["Land tour – group of 5", "Land tour – group of 8", "Single supplement × 1", "Total package – group of 5"]);
    expect(rows.at(-1)).toMatchObject({ value: "1,100 USD", total: true });
  });
  it("cỡ nhóm khác: giá / khách không dính phụ thu; chốt ở cỡ khác vẫn cộng phụ thu", () => {
    expect(catalogTier({ ...q, singleGuests: 1 }, lines, 8).totalCost).toBe(catalogTier(q, lines, 8).totalCost);
    const [t] = tierBookingPrices({ ...q, singleGuests: 1, paxTiers: [{ pax: 8, price: 180 }] }, { landTourVN: 27_500_000, landTourIntl: 0, airfare: 0 });
    expect(t.landTourVN).toBe(180 * 8 * 25_000 + 2_500_000);
  });
  it("giá tay: 3 × 515 + 1 × 159 như invoice thật", () => {
    const m = { adults: 3, children: 0, usdRate: 25_000, singleSupplement: 159 * 25_000, singleGuests: 1, currency: "USD" as const };
    const land: ManualPriceLine[] = [{ category: "LAND_VN", price: 515, per: "PAX", quantity: 3 }];
    expect(manualTotals(m, land)).toMatchObject({ total: 1704, perPax: 515, pricePerPaxUsd: 515, totalPrice: 1704 * 25_000 });
    expect(bookingPricesFromManual(m, land).landTourVN).toBe(1704 * 25_000);
    expect(programPriceRows({ ...m, pricingMode: "MANUAL", priceLines: land, marginLand: 0, marginFlight: 0, marginOverseas: 0 }, []).at(-1)?.value).toBe("1,704 USD");
  });
});

describe("số phòng", () => {
  it("sales đặt đủ phòng thì không tính trùng với phụ thu", () => {
    expect(costRooms(6, 4, 2)).toBe(3); // 2 đôi + 2 đơn
    expect(costRooms(6, 3, 1)).toBe(3); // chưa đổi số phòng: vẫn ghép đôi
    expect(costRooms(7, 3, 1)).toBe(2.5); // 2 triple + 1 đơn
    expect(costRooms(3, 2, 1)).toBe(1.5);
    expect(costRooms(6, 4)).toBe(4);
    expect(autoQty(hotel, autoCtx({ adults: 6, children: 0, rooms: 4, singleGuests: 2 }, 5, lines)).quantity).toBe(3);
  });
  it("phiếu điều tour đặt đủ phòng thật; số sửa tay giữ nguyên", () => {
    const ops = (quantity: number, stay?: { beds: number; rooms: number; singles: number }) => opsServicesFromQuote([{ ...hotel, quantity, times: 1 }], "2027-01-01", new Map(), new Map(), undefined, undefined, stay)[0].quantity;
    expect(ops(3, { beds: 6, rooms: 4, singles: 2 })).toBe(4);
    expect(ops(3, { beds: 6, rooms: 3, singles: 1 })).toBe(4);
    expect(ops(1.5, { beds: 3, rooms: 2, singles: 1 })).toBe(2);
    expect(ops(5, { beds: 6, rooms: 4, singles: 2 })).toBe(5);
    expect(ops(1.5)).toBe(2);
  });
});

describe("invoice tách dòng Single supplement, tổng và cọc land giữ đủ", () => {
  const b = { adults: 3, children: 0, startDate: "2027-01-01", endDate: "2027-01-07", landTourIntl: 0, airfare: 0 };
  const single = { single: { guests: 1, vnd: 3_975_000, usd: 159 } };
  it("booking USD và VND", () => {
    const usd = defaultInvoiceLines({ ...b, landTourVN: 1704, currency: "USD", fxRate: 25_000 }, 25_000, "USD", single);
    expect(usd.map((l) => [l.description, l.pax, l.unitPrice, l.group])).toEqual([["7-day tour Vietnam", 3, 515, "PACKAGE"], ["Single supplement", 1, 159, "PACKAGE"]]);
    expect(invoiceTotals({ lines: usd, adjustments: [], depositLandPct: 30, depositOtherPct: 100, currency: "USD" } as never).total).toBe(1704);
    const vnd = defaultInvoiceLines({ ...b, landTourVN: 1704 * 25_000 }, 25_000, "VND", single);
    expect(vnd.reduce((t, l) => t + l.pax * l.unitPrice, 0)).toBe(1704 * 25_000);
  });
  it("giá land thấp hơn phụ thu → không tách", () => expect(defaultInvoiceLines({ ...b, landTourVN: 100, currency: "USD", fxRate: 25_000 }, 25_000, "USD", single)).toHaveLength(1));
  it("làm tròn USD", () => expect(toUsd(3_975_000, 25_000)).toBe(159));
});
