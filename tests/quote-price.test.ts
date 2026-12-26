import { describe, expect, it } from "vitest";
import { bookingPricesFromManual, manualTotals, programPriceRows, scalePaxLines, unitOddWarning, type ManualPriceLine } from "../src/lib/domain/quote-price";
import { quoteTotals, type QuoteLine } from "../src/lib/domain/quote";

const q4 = { adults: 4, children: 0, usdRate: 25_000, currency: "USD" as const };
const land: ManualPriceLine = { category: "LAND_VN", label: "Special offer for group of 4 pax", price: 289, per: "PAX", quantity: 4 };
const air: ManualPriceLine = { category: "FLIGHT", label: "International airfares MNL – HAN", price: 629, per: "PAX", quantity: 4 };

describe("giá tay — tổng", () => {
  it("cộng theo hạng mục, quy VND theo tỷ giá", () => {
    const t = manualTotals(q4, [land, air]);
    expect(t.total).toBe(3672);
    expect(t.perPax).toBe(918);
    expect(t.byCategory.FLIGHT).toBe(2516);
    expect(t.totalPrice).toBe(3672 * 25_000);
    expect(t.pricePerPax).toBe(918 * 25_000);
    expect(t.pricePerPaxUsd).toBe(918);
  });
  it("dòng / đoàn không nhân số khách", () => {
    const t = manualTotals(q4, [land, { category: "OTHER", price: 200, per: "GROUP", quantity: 1 }]);
    expect(t.total).toBe(289 * 4 + 200);
  });
  it("VND: không quy đổi, USD / khách làm tròn lên", () => {
    const t = manualTotals({ ...q4, currency: "VND" }, [{ category: "LAND_VN", price: 7_000_000, per: "PAX", quantity: 4 }]);
    expect(t.totalPrice).toBe(28_000_000);
    expect(t.pricePerPaxUsd).toBe(280);
  });
});

describe("giá tay — chốt booking", () => {
  it("vé máy bay / tour nước ngoài vào ô riêng, khác gộp land tour VN", () => {
    const p = bookingPricesFromManual(q4, [land, air, { category: "OTHER", price: 100, per: "GROUP", quantity: 1 }, { category: "LAND_INTL", price: 50, per: "PAX", quantity: 4 }]);
    expect(p.airfare).toBe(2516 * 25_000);
    expect(p.landTourIntl).toBe(200 * 25_000);
    expect(p.landTourVN).toBe((1156 + 100) * 25_000);
    expect(p.landTourVN + p.landTourIntl + p.airfare).toBe(p.total);
  });
});

describe("giá tay — đổi số khách, đơn vị giá", () => {
  const l = (o: Partial<ManualPriceLine>): ManualPriceLine => ({ category: "LAND_VN", price: 500, per: "PAX", quantity: 3, ...o });
  it("dòng / khách cho cả đoàn đi theo số khách; dòng cho vài khách và dòng / đoàn giữ nguyên", () => {
    expect(scalePaxLines([l({}), l({ quantity: 2 }), l({ per: "GROUP", quantity: 1 })], 3, 6).map((x) => x.quantity)).toEqual([6, 2, 1]);
  });
  it("gõ giá xong mới đổi đơn vị: nhắc khi giá / khách vô lý", () => {
    const of = (currency: "USD" | "VND", price: number) => unitOddWarning(manualTotals({ adults: 3, children: 0, usdRate: 25_500, currency }, [l({ price })]));
    expect(of("USD", 500)).toBeNull();
    expect(of("VND", 12_000_000)).toBeNull();
    expect(of("VND", 500)).toMatch(/Đơn vị giá/);
    expect(of("USD", 12_000_000)).toMatch(/Đơn vị giá/);
  });
  it("khách đi một mình: dòng phụ thu phòng đơn sales tách riêng vẫn cộng vào tổng", () => {
    const q = { adults: 1, children: 0, usdRate: 25_000, currency: "USD" as const, singleSupplement: 2_500_000, singleGuests: 1 };
    expect(manualTotals(q, [l({ quantity: 1 })]).total).toBe(600);
    expect(programPriceRows({ ...q, pricingMode: "MANUAL", marginLand: 0, marginFlight: 0, marginOverseas: 0, priceLines: [l({ quantity: 1 })] }, []).at(-1)?.value).toBe("600 USD");
  });
});

describe("bảng giá trên chương trình", () => {
  const base = { adults: 4, children: 0, usdRate: 25_000, marginLand: 17, marginFlight: 8, marginOverseas: 10 };
  it("giá tay: đúng các dòng + dòng tổng / khách", () => {
    const rows = programPriceRows({ ...base, pricingMode: "MANUAL", currency: "USD", priceLines: [land, air] }, []);
    expect(rows.map((r) => r.value)).toEqual(["289 USD / person", "629 USD / person", "918 USD / person"]);
    expect(rows[2]).toMatchObject({ total: true, sub: "3,672 USD for 4 pax" });
    expect(rows[1].label).toBe("International airfares MNL – HAN");
  });
  it("giá tay 1 dòng: không có dòng tổng, ghi tổng đoàn dưới giá", () => {
    const rows = programPriceRows({ ...base, adults: 8, pricingMode: "MANUAL", currency: "USD", priceLines: [{ ...land, label: "", quantity: 8 }] }, []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: "Land tour package", value: "289 USD / person", sub: "2,312 USD for 8 pax" });
  });
  it("giá tay có dòng / đoàn: tổng là tổng đoàn", () => {
    const rows = programPriceRows({ ...base, pricingMode: "MANUAL", currency: "USD", priceLines: [land, { category: "OTHER", label: "Private car", price: 200, per: "GROUP", quantity: 1 }] }, []);
    expect(rows.at(-1)).toMatchObject({ total: true, value: "1,356 USD", sub: "for 4 pax" });
  });
  it("từ danh mục: gộp land / vé máy bay, tổng khớp giá / khách", () => {
    const lines: QuoteLine[] = [
      { sort: 0, category: "HOTEL", name: "Hotel", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 2, times: 3 },
      { sort: 1, category: "FLIGHT", name: "Flight", unit: "PAX", unitCost: 3_000_000, quantity: 4, times: 1 },
    ];
    const t = quoteTotals(base, lines);
    const rows = programPriceRows(base, lines);
    expect(rows.map((r) => r.label)).toEqual(["Land tour package", "Airfares", "Total package"]);
    const num = (v: string) => Number(v.replace(/[^\d]/g, ""));
    expect(num(rows[0].value) + num(rows[1].value)).toBe(t.pricePerPaxUsd);
  });
  it("từ danh mục chỉ land tour: chỉ 1 dòng tổng", () => {
    const lines: QuoteLine[] = [{ sort: 0, category: "HOTEL", name: "Hotel", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 2, times: 3 }];
    expect(programPriceRows(base, lines)).toHaveLength(1);
  });
});

import { mainSplit } from "../src/lib/domain/quote-tiers";
describe("báo giá từ danh mục báo khách bằng VND", () => {
  const base = { adults: 4, children: 0, rooms: 2, usdRate: 25_000, marginLand: 17, marginFlight: 8, marginOverseas: 10, currency: "VND" as const };
  const lines: QuoteLine[] = [
    { sort: 0, category: "HOTEL", name: "Hotel", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 2, times: 3 },
    { sort: 1, category: "FLIGHT", name: "Flight", unit: "PAX", unitCost: 3_000_000, quantity: 4, times: 1 },
  ];
  const t = quoteTotals(base, lines);
  it("bảng giá hiện VND, land + vé = giá / khách, tổng đoàn = tổng giá bán", () => {
    const rows = programPriceRows(base, lines);
    const num = (v: string) => Number(v.replace(/[^\d]/g, ""));
    expect(rows.every((r) => r.value.includes("VND"))).toBe(true);
    expect(num(rows[0].value) + num(rows[1].value)).toBe(t.pricePerPax);
    expect(rows.at(-1)).toMatchObject({ total: true, value: `${t.pricePerPax.toLocaleString("en-US")} VND / person`, sub: `${t.totalPrice.toLocaleString("en-US")} VND for 4 pax` });
  });
  it("tách nhóm đang báo theo VND", () => {
    const m = mainSplit(base, lines);
    expect(m.currency).toBe("VND");
    expect(m.landPerPax + m.flightPerPax).toBe(t.pricePerPax);
  });
});
