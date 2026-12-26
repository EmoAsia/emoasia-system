import { describe, expect, it } from "vitest";
import { holidayPatch } from "@/lib/domain/quote-reprice";
import { holidayOf, holidayRates, quoteHow, routeTolls, tariffQuote, tollClassOf } from "@/lib/domain/transport";

const route = { km: 1000, region: "NORTH" as const, mountain: true, kind: "MULTI_DAY" as const, days: 3 };
const tariff = { region: "NORTH" as const, tollIncluded: false, overnightIncluded: false, overnightFee: 300000, mountainPct: 15 };

describe("giá xe theo biểu giá (cùng quy tắc view app.transport_quote)", () => {
  it("km × đơn giá + miền núi + cao tốc + lưu đêm", () => {
    const q = tariffQuote(tariff, route, undefined, undefined, 6800, 1_080_000)!;
    expect(q).toMatchObject({ base: 6_800_000, mountainFee: 1_020_000, toll: 1_080_000, overnight: 600_000, nights: 2, price: 9_500_000 });
    expect(quoteHow(q, String)).toBe("1000 km × 6800đ + miền núi 1020000 + cao tốc 1080000 + lưu đêm 2 đêm 600000");
  });
  it("giá trọn không cộng phụ phí; đã gồm / chưa rõ cao tốc thì không cộng", () => {
    expect(tariffQuote(tariff, route, 5_000_000, undefined, 6800, 1_080_000)).toEqual({ price: 5_000_000, source: "FIXED", base: 5_000_000 });
    expect(tariffQuote({ ...tariff, tollIncluded: undefined }, route, undefined, 900, 6800, 1_080_000)?.toll).toBeUndefined();
    expect(tariffQuote({ ...tariff, overnightIncluded: true }, route, undefined, undefined, 6800)?.overnight).toBeUndefined();
  });
  it("biểu giá khác miền: không tính theo km chuẩn, tính khi có km riêng", () => {
    expect(tariffQuote({ region: "CENTRAL" }, { km: 100, region: "NORTH" }, undefined, undefined, 6800)).toBeUndefined();
    expect(tariffQuote({ region: "CENTRAL" }, { km: 100, region: "NORTH" }, undefined, 120, 6800)?.price).toBe(816_000);
  });
  it("cao tốc theo hạng xe × số lượt", () => {
    expect([4, 7, 9, 11, 12, 16, 29, 30, 31, 45].map(tollClassOf)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3]);
    const toll = routeTolls(
      [{ id: "s", code: "HN-LC", name: "x", priceC1: 360000, priceC2: 540000, priceC3: 712000, sort: 0, active: true }],
      [{ routeId: "r", segmentId: "s", passes: 2 }],
    );
    expect([toll("r", 7), toll("r", 16), toll("r", 45), toll("other", 16)]).toEqual([720000, 1080000, 1424000, 0]);
  });
  it("dịp lễ: % của nhà xe ưu tiên cùng miền, không có thì mức cao nhất; tuyến nhiều ngày chạm lễ ở ngày nào cũng nhắc", () => {
    const h = [{ name: "Lễ 30/4", dateFrom: "2027-04-30", dateTo: "2027-05-01", surcharge: "PEAK" as const }, { name: "Chỉ nghỉ", dateFrom: "2027-04-30", dateTo: "2027-05-01" }];
    const t = (o: object) => ({ region: "NORTH" as const, validFrom: "2027-01-01", validTo: "2027-12-31", preferred: false, holidayPct: 30, active: true, ...o });
    const rates = holidayRates(h, [t({ holidayPct: 25, preferred: true }), t({}), t({ region: "CENTRAL", holidayPct: 20 }), t({ region: "CENTRAL", holidayPct: 35 }), t({ region: "SOUTH", validTo: "2027-03-31" })]);
    expect(rates.map((x) => [x.region, x.pct])).toEqual([[undefined, 0], ["NORTH", 25], ["CENTRAL", 35]]);
    expect(holidayOf(rates, "NORTH", "2027-04-28", "2027-05-01")).toMatchObject({ name: "Lễ 30/4", pct: 25 });
    expect(holidayOf(rates, "NORTH", "2027-04-28", "2027-04-29")).toBeUndefined();
    expect(holidayOf(rates, "SOUTH", "2027-04-30", "2027-04-30")).toMatchObject({ name: "Lễ 30/4", pct: 0 }); // chưa nhà xe nào ghi %: vẫn nhắc
    expect(holidayPatch({ unitCost: 7_500_000 }, 25)).toEqual({ unitCost: 9_375_000, costManual: true });
  });
});
