import { describe, expect, it } from "vitest";
import { pricedYear, uncoveredRanges, type ProductPrice } from "@/lib/domain/catalog";
import { addDays } from "@/lib/domain/dates";
import { copyPlan } from "@/lib/domain/price-expiry";
import { defaultPriceYear, lowPrice, otherPrices, planYearPrice, yearPrice } from "@/lib/domain/price-edit";

const TODAY = "2026-12-26";
const price = (id: string, o: Partial<ProductPrice> = {}): ProductPrice => ({ id, productId: "p", season: "NORMAL", validFrom: "2026-01-01", validTo: "2026-12-31", dayType: "ALL", cost: 800_000, currency: "VND", paxType: "ALL", ...o });

describe("sửa giá theo năm ngay trên bảng", () => {
  it("từ tháng 10 mở sẵn năm sau; sửa năm sau vào đúng dòng năm sau, không đụng năm nay", () => {
    expect([defaultPriceYear("2026-09-30"), defaultPriceYear(TODAY)]).toEqual([2026, 2027]);
    const ps = [price("a"), price("b", { validFrom: "2027-01-01", validTo: "2027-12-31", cost: 820_000 })];
    expect(planYearPrice(ps, 2027, TODAY)).toMatchObject({ update: { id: "b" } });
    expect(planYearPrice(ps, 2026, TODAY)).toMatchObject({ update: { id: "a" }, to: "2026-12-31" });
  });
  it("dòng kéo qua 2 năm: sửa năm sau thì tách từ 01/01, giá năm nay giữ nguyên", () => {
    const a = price("a", { validTo: "2027-12-31" });
    expect(planYearPrice([a], 2027, TODAY)).toMatchObject({ cut: { row: { id: "a" }, to: "2026-12-31" }, insert: { validFrom: "2027-01-01", validTo: "2027-12-31" } });
  });
  it("chưa có giá: nhập ngày 26/12 vẫn dùng được tới hết năm sau; không đè dòng đã có", () => {
    expect(planYearPrice([], 2026, TODAY).insert).toMatchObject({ validTo: "2027-12-31" });
    expect(planYearPrice([], 2027, TODAY).insert).toEqual({ validFrom: TODAY, validTo: "2027-12-31" }); // chưa từng có giá: dùng ngay
    expect(planYearPrice([price("a")], 2027, TODAY).insert).toEqual({ validFrom: "2027-01-01", validTo: "2027-12-31" });
    expect(planYearPrice([price("a", { validTo: "2026-06-30" }), price("b", { validFrom: "2027-01-01", validTo: "2027-12-31" })], 2026, TODAY).insert).toEqual({ validFrom: "2026-07-01", validTo: "2026-12-31" });
  });
  it("giá riêng NCC tách khỏi giá chuẩn; mức khác trong năm hiện kèm", () => {
    const ps = [price("a"), price("s", { supplierId: "ncc", cost: 700_000 }), price("k", { season: "PEAK", validFrom: "2026-12-20", cost: 1_150_000 })];
    expect([yearPrice(ps, 2026, TODAY)?.id, yearPrice(ps, 2026, TODAY, "ncc")?.id]).toEqual(["a", "s"]);
    expect(otherPrices(ps, 2026, TODAY, ps[0])).toEqual([{ label: "Cao điểm 20/12–31/12", cost: 1_150_000, currency: "VND" }]);
  });
  it("gõ thiếu số 0 bị chặn, 0 = miễn phí, USD nhỏ thì được", () => {
    expect([!!lowPrice(850), lowPrice(0), lowPrice(95, "USD"), lowPrice(20_000)]).toEqual([true, undefined, undefined, undefined]);
  });
});

describe("ngày còn thiếu giá", () => {
  const weekend = price("w", { dayType: "WEEKEND", validFrom: "2027-01-01", validTo: "2027-12-31", cost: 1_300_000 }), child = price("c", { paxType: "CHILD", validFrom: "2027-01-01", validTo: "2027-12-31" });
  it("chỉ có giá cuối tuần / trẻ em thì vẫn là thiếu giá", () => {
    for (const x of [weekend, child]) {
      expect(pricedYear([price("a"), x], 2027)).toBe(false);
      expect(uncoveredRanges([price("a"), x], TODAY, "2027-12-31", addDays)).toEqual([["2027-01-01", "2027-12-31"]]);
    }
    expect(pricedYear([price("a", { validTo: "2027-12-31" }), weekend], 2027)).toBe(true);
  });
  it("Chép giá sang kỳ sau: giá cuối tuần đã nhập trước không làm bỏ sót giá thường", () => {
    const product = { id: "p", category: "HOTEL", name: "P", unit: "ROOM_NIGHT", active: true } as never;
    const plan = (ps: ProductPrice[]) => copyPlan([product], new Map([["p", ps]]), { today: TODAY, untilYear: 2027, percent: 10 }).rows.map((x) => [x.dayType, x.paxType, x.validFrom, x.validTo, x.cost]);
    expect(plan([price("a"), weekend])).toEqual([["ALL", "ALL", "2027-01-01", "2027-12-31", 880_000]]);
    expect(plan([price("a"), child])).toEqual([["ALL", "ALL", "2027-01-01", "2027-12-31", 880_000]]);
  });
});
