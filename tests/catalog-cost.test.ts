import { describe, expect, it } from "vitest";
import { catalogCost, catalogCostInfo, nightlyPrices, type ProductPrice } from "@/lib/domain/catalog";
import { repriceMoved } from "@/lib/domain/quote-reprice";
import { linesFromTour } from "@/lib/domain/tour";

const price = (over: Partial<ProductPrice> = {}): ProductPrice => ({
  id: Math.random().toString(), productId: "ks", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 1_000_000, ...over,
});
const week = [price({ dayType: "WEEKDAY" }), price({ dayType: "WEEKEND", cost: 1_300_000 })];
// 2027-03-04 là thứ Năm
const THU = "2027-03-04";

describe("giá vốn danh mục theo từng đêm", () => {
  it("ở 3 đêm từ thứ Năm: 1 đêm thường + 2 đêm cuối tuần (thứ Sáu, thứ Bảy)", () => {
    expect(nightlyPrices(week, "ROOM_NIGHT", THU, 2, 3).map((p) => p?.cost)).toEqual([1_000_000, 1_300_000, 1_300_000]);
    expect(catalogCost(week, "ROOM_NIGHT", THU, { usdRate: 25_000, pax: 2, nights: 3 })! * 3).toBeCloseTo(3_600_000, -1);
  });
  it("giao mùa: bình quân đúng tổng các đêm; cùng giá thì giữ nguyên giá", () => {
    const ps = [price({ validTo: "2027-04-30" }), price({ season: "PEAK", validFrom: "2027-05-01", cost: 2_000_000 })];
    expect(catalogCost(ps, "ROOM_NIGHT", "2027-04-30", { usdRate: 25_000, nights: 2 })).toBe(1_500_000);
    expect(catalogCost(ps, "ROOM_NIGHT", "2027-04-10", { usdRate: 25_000, nights: 3 })).toBe(1_000_000);
  });
  it("đêm chưa có giá mới → giá gần nhất, ghi rõ năm; chưa từng có giá → không đoán", () => {
    expect(catalogCost([price({ validTo: "2027-04-30" })], "ROOM_NIGHT", "2027-04-30", { usdRate: 25_000, nights: 2 })).toBe(1_000_000);
    expect(catalogCostInfo([price({ validTo: "2027-04-30" })], "ROOM_NIGHT", "2027-04-30", { usdRate: 25_000, nights: 2 })?.oldYear).toBe(2027);
    expect(catalogCost([], "ROOM_NIGHT", "2027-04-30", { usdRate: 25_000, nights: 2 })).toBeUndefined();
  });
  it("giá ghi rõ chưa gồm VAT thì nhắc; chưa ghi rõ thì không", () => {
    const info = (vatIncluded?: boolean) => catalogCostInfo([price({ vatIncluded })], "ROOM_NIGHT", THU, { usdRate: 25_000 })?.noVat;
    expect([info(false), info(true), info()]).toEqual([true, undefined, undefined]);
  });
  it("giá USD đổi ra VND", () => {
    expect(catalogCost([price({ cost: 100, currency: "USD" })], "ROOM_NIGHT", THU, { usdRate: 25_500, nights: 2 })).toBe(2_550_000);
  });
  it("đơn vị khác phòng/đêm: chỉ tính ngày của dòng", () => {
    expect(catalogCost(week, "PAX", THU, { usdRate: 25_000, nights: 3 })).toBe(1_000_000);
  });
  it("báo giá từ tour mẫu truyền số đêm của dòng", () => {
    const [l] = linesFromTour([{ sort: 0, dayNo: 1, productId: "ks", category: "HOTEL", name: "KS", unit: "ROOM_NIGHT", unitCost: 0, times: 3 } as never], 4, {
      pax: 2, rooms: 1, costOf: (l) => catalogCost(week, "ROOM_NIGHT", THU, { usdRate: 25_000, nights: l.times }),
    });
    expect(l.unitCost).toBe(1_200_000);
  });
});

describe("đổi đêm khách sạn → lấy lại giá", () => {
  const line = { key: "a", dayNo: 1, productId: "ks", category: "HOTEL" as const, name: "KS", unit: "ROOM_NIGHT" as const, times: 1, unitCost: 1_000_000 };
  const of = (l: { dayNo?: number | null; times: number }) => catalogCost(week, "ROOM_NIGHT", `2027-03-0${3 + (l.dayNo ?? 1)}`, { usdRate: 25_000, nights: l.times });
  it("đang đúng giá danh mục → theo các đêm mới", () => {
    expect(repriceMoved([line], [{ ...line, times: 3 }], of)[0].unitCost).toBe(1_200_000);
    expect(repriceMoved([line], [{ ...line, key: "b", dayNo: 2 }], of)[0].unitCost).toBe(1_300_000);
  });
  it("giá sửa tay giữ nguyên; không đổi đêm thì trả về mảng cũ", () => {
    const manual = { ...line, unitCost: 900_000, costManual: true };
    expect(repriceMoved([manual], [{ ...manual, times: 3 }], of)[0].unitCost).toBe(900_000);
    const same = [{ ...line }];
    expect(repriceMoved([line], same, of)).toBe(same);
  });
});
