import { describe, expect, it } from "vitest";
import { cabinPricedPerPax } from "@/lib/domain/cabin-price";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { autoQty } from "@/lib/domain/quote-auto";
import { singleSupplementCost } from "@/lib/domain/tour";

const P = (o: Partial<Product> = {}) => ({ id: "c", category: "CRUISE", unit: "PAX", name: "Tàu", active: true, ...o }) as Product;
const X = (note: string | undefined, o: Partial<ProductPrice> = {}) => ({ id: String(note), productId: "c", season: "NORMAL", dayType: "ALL", validFrom: "2026-01-01", validTo: "2027-12-31", cost: 10_000_000, currency: "VND", paxType: "ALL", note, ...o }) as ProductPrice;
const T = "2026-12-24";
const wrong = (...n: (string | undefined)[]) => cabinPricedPerPax(P(), n.map((x) => X(x)), T);

describe("du thuyền: giá theo cabin mà đang tính theo khách", () => {
  it("chỉ nhận khi mọi dòng còn hạn ghi rõ giá cabin", () => {
    expect(wrong("giá / cabin", "High season; giá / cabin")).toBe(true);
    expect(wrong("Giá hợp đồng/cabin 2 khách")).toBe(true);
    expect(wrong("giá / cabin; 1/5-30/9/2026 giảm 1.200.000/cabin")).toBe(true);
    for (const n of ["giá / khách", undefined, "High season", "Giá hợp đồng/giường phụ", "giá / cabin 1 khách", "cabin 3 khách", "cabin single", "Phụ thu cabin đơn"]) expect(wrong("giá / cabin", n), String(n)).toBe(false);
    expect(wrong()).toBe(false);
  });
  it("bỏ qua dòng hết hạn, giá riêng NCC; đã chuyển / khách sạn / tính theo đêm thì không báo", () => {
    expect(cabinPricedPerPax(P(), [X("giá / cabin"), X("giá / khách", { validTo: "2026-01-31" }), X("giá / khách", { supplierId: "s" })], T)).toBe(true);
    for (const o of [{ perPax: 2 }, { category: "HOTEL" as const }, { unit: "ROOM_NIGHT" as const }, { active: false }]) expect(cabinPricedPerPax(P(o), [X("giá / cabin")], T)).toBe(false);
  });
  it("sau khi chuyển: 2 khách = 1 cabin, 3 khách = 2 cabin; phụ thu phòng đơn = nửa giá cabin", () => {
    const line = { category: "CRUISE" as const, unit: "PAX" as const, unitCost: 10_000_000, times: 1 };
    const qty = (pax: number, perPax: number | null) => autoQty({ ...line, perPax }, { pax, rooms: 1, days: 2, guideDays: 0 }).quantity;
    expect([qty(2, null), qty(2, 2), qty(3, 2), qty(1, 2)]).toEqual([2, 1, 2, 1]);
    expect(singleSupplementCost([{ ...line, perPax: 2 }])).toBe(5_000_000);
    expect(singleSupplementCost([{ ...line, unitCost: 5_000_000, perPax: null }])).toBe(5_000_000);
  });
});
