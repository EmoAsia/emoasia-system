import { describe, expect, it } from "vitest";
import { quoteHow, routeTolls, standardTariff, tariffQuote, tollClassOf } from "@/lib/domain/transport";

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
  it("giá chuẩn: nhà xe ưu tiên cùng miền, không có thì rẻ nhất", () => {
    const a = { id: "a", region: "NORTH" as const, preferred: true }, b = { id: "b", region: "NORTH" as const, preferred: false };
    expect(standardTariff({ region: "NORTH" }, [{ tariff: b, price: 1 }, { tariff: a, price: 2 }])).toMatchObject({ tariff: a, preferred: true });
    expect(standardTariff({ region: "CENTRAL" }, [{ tariff: b, price: 3 }, { tariff: a, price: 2 }])).toMatchObject({ tariff: a, preferred: false });
  });
});
