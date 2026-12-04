import { describe, expect, it } from "vitest";
import { catalogTier, cleanTiers, mainSplit, overrideMargin, programPriceTable, tierBookingPrices } from "../src/lib/domain/quote-tiers";
import { quoteTotals, type QuoteLine } from "../src/lib/domain/quote";
import type { ManualPriceLine } from "../src/lib/domain/quote-price";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q4 = { adults: 4, children: 0, rooms: 2, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };
const lines: QuoteLine[] = [
  L({ productId: "car", unitCost: 4_000_000 }), // xe theo đoàn
  L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 2, times: 3 }),
  L({ category: "TICKET", unit: "TICKET", unitCost: 500_000, quantity: 4 }),
  L({ category: "FLIGHT", unit: "PAX", unitCost: 5_000_000, quantity: 4 }),
];

describe("giá theo cỡ nhóm — từ danh mục", () => {
  it("cùng số khách → giống giá đang báo", () => {
    const r = catalogTier(q4, lines, 4);
    expect(r.pricePerPaxUsd).toBe(quoteTotals(q4, lines).pricePerPaxUsd);
  });
  it("đổi số lượng theo khách / phòng, chọn lại giá xe theo khoảng khách", () => {
    const r8 = catalogTier(q4, lines, 8, { repick: (l, n) => (l.productId === "car" ? (n > 6 ? 6_000_000 : 4_000_000) : undefined) });
    // 8 khách: xe 6tr, 4 phòng × 3 đêm, 8 vé, 8 vé MB
    const expect8 = quoteTotals({ ...q4, adults: 8 }, [
      L({ productId: "car", unitCost: 6_000_000 }),
      L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 4, times: 3 }),
      L({ category: "TICKET", unit: "TICKET", unitCost: 500_000, quantity: 8 }),
      L({ category: "FLIGHT", unit: "PAX", unitCost: 5_000_000, quantity: 8 }),
    ]);
    expect(r8.pricePerPaxUsd).toBe(expect8.pricePerPaxUsd);
    expect(r8.landPerPaxUsd + r8.flightPerPaxUsd).toBe(r8.pricePerPaxUsd);
    // nhóm đông hơn → land / khách rẻ hơn (xe chia nhiều người)
    expect(r8.landPerPaxUsd).toBeLessThan(catalogTier(q4, lines, 4).landPerPaxUsd);
  });
  it("số lượng sửa tay giữ nguyên", () => {
    const r = catalogTier(q4, [L({ category: "TICKET", unit: "TICKET", unitCost: 1_000_000, quantity: 3 })], 8);
    const t = quoteTotals({ ...q4, adults: 8 }, [L({ category: "TICKET", unit: "TICKET", unitCost: 1_000_000, quantity: 3 })]);
    expect(r.pricePerPaxUsd).toBe(t.pricePerPaxUsd);
  });
  it("% lợi nhuận land theo mức tối thiểu của cỡ nhóm, giữ phần cộng thêm", () => {
    const min = (n: number) => (n >= 10 ? 15 : 17);
    expect(catalogTier({ ...q4, marginLand: 19 }, lines, 12, { minMargin: min }).marginLand).toBe(17);
    expect(catalogTier(q4, lines, 2, { minMargin: min }).marginLand).toBe(17);
  });
  it("% lợi nhuận khi sửa tay giá", () => {
    const r = catalogTier(q4, lines, 4);
    expect(overrideMargin(r, r.landPerPaxUsd, 25_000)!).toBeCloseTo(r.marginPct!, 0);
    expect(overrideMargin(r, r.landPerPaxUsd - 50, 25_000)!).toBeLessThan(r.marginPct!);
  });
});

describe("cỡ nhóm — dọn dữ liệu", () => {
  it("bỏ trùng nhóm đang báo, trùng nhau, sắp tăng dần", () => {
    expect(cleanTiers([{ pax: 8, price: 1 }, { pax: 4, price: 2 }, { pax: 2, price: 3 }, { pax: 8, price: 4 }, { pax: 0, price: 1 }], 4)).toEqual([
      { pax: 2, price: 3 },
      { pax: 8, price: 1 },
    ]);
  });
});

const land: ManualPriceLine = { category: "LAND_VN", label: "Special offer", price: 289, per: "PAX", quantity: 4 };
const air: ManualPriceLine = { category: "FLIGHT", label: "Airfares MNL – HAN", price: 629, per: "PAX", quantity: 4 };
const m4 = { ...q4, pricePerPaxUsd: 0, pricingMode: "MANUAL" as const, currency: "USD" as const, priceLines: [land, air] };

describe("cỡ nhóm — giá tay", () => {
  it("tách land / vé máy bay của nhóm đang báo", () => {
    expect(mainSplit(m4, [])).toMatchObject({ pax: 4, landPerPax: 289, flightPerPax: 629, currency: "USD" });
  });
  it("bảng giá: mỗi cỡ nhóm 1 dòng, vé máy bay 1 dòng, Total cho nhóm đang báo", () => {
    const rows = programPriceTable({ ...m4, paxTiers: [{ pax: 2, price: 450 }, { pax: 8, price: 239 }] }, []);
    expect(rows.map((r) => `${r.label}: ${r.value}`)).toEqual([
      "Land tour – group of 2: 450 USD / person",
      "Land tour – group of 4: 289 USD / person",
      "Land tour – group of 8: 239 USD / person",
      "Airfares MNL – HAN: 629 USD / person",
      "Total package – group of 4: 918 USD / person",
    ]);
    expect(rows[1].highlight).toBe(true);
  });
  it("không có cỡ nhóm khác → bảng như cũ", () => {
    expect(programPriceTable(m4, []).at(-1)?.label).toBe("Total package");
  });
  it("chốt booking theo cỡ nhóm: land theo giá cỡ nhóm, vé máy bay / khách giữ nguyên", () => {
    const [t2] = tierBookingPrices({ ...m4, paxTiers: [{ pax: 2, price: 450 }] }, { landTourVN: 289 * 4 * 25_000, landTourIntl: 0, airfare: 629 * 4 * 25_000 });
    expect(t2).toEqual({ pax: 2, landTourVN: 450 * 2 * 25_000, landTourIntl: 0, airfare: 629 * 2 * 25_000 });
  });
});

describe("cỡ nhóm — từ danh mục trên chương trình", () => {
  it("land / khách các cỡ + vé máy bay + Total nhóm đang báo", () => {
    const t = quoteTotals(q4, lines);
    const rows = programPriceTable({ ...q4, pricePerPaxUsd: t.pricePerPaxUsd, paxTiers: [{ pax: 8, price: 300, auto: true }] }, lines);
    expect(rows.map((r) => r.label)).toEqual(["Land tour – group of 4", "Land tour – group of 8", "International airfares", "Total package – group of 4"]);
    expect(rows.at(-1)?.value).toBe(`${t.pricePerPaxUsd} USD / person`);
  });
});
