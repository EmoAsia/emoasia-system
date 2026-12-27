import { describe, expect, it } from "vitest";
import { cabinPax, withCabinPax } from "@/lib/domain/cabin-price";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { autoQty, cabinPerPaxFor, swapUnits } from "@/lib/domain/quote-auto";
import { singleSupplementCost } from "@/lib/domain/tour";

const P = (o: Partial<Product> = {}) => ({ id: "c", category: "CRUISE", unit: "PAX", name: "Tàu", active: true, ...o }) as Product;
const X = (note: string | undefined, o: Partial<ProductPrice> = {}) => ({ id: String(note), productId: "c", season: "NORMAL", dayType: "ALL", validFrom: "2026-01-01", validTo: "2027-12-31", cost: 10_000_000, currency: "VND", paxType: "ALL", note, ...o }) as ProductPrice;
const T = "2026-12-24";
const C4 = { pax: 4, rooms: 2, days: 3, guideDays: 0 };
const pax = (notes: (string | undefined)[], label?: string) => cabinPax(P({ optionLabel: label }), notes.map((x) => X(x)), T);

describe("du thuyền: 1 giá cabin cho mấy khách", () => {
  it("giá / cabin → 2 khách; ghi rõ số khách thì theo số đó; Single → theo khách", () => {
    expect(pax(["giá / cabin", "High season; giá / cabin"], "Junior Suite – 2N1Đ")).toBe(2);
    expect(pax(["giá / cabin; 1/5-30/9/2026 giảm 1.200.000/cabin"])).toBe(2);
    expect(pax(["Mùa thấp điểm; giá / cabin 3 khách", "Mùa cao điểm; giá / cabin 3 khách"])).toBe(3);
    expect(pax(["giá / cabin cho 4 khách"])).toBe(4);
    expect(pax(["giá / cabin"], "Triple – 2N1Đ")).toBe(3);
    for (const n of ["giá / cabin 1 khách", "Giá/cabin (1 khách); FIT 1-7 cabin"]) expect(pax([n]), n).toBe(1);
    for (const l of ["Junior Suite – 3N2Đ – Single", "Deluxe – phòng đơn", "Suite – Single cabin"]) expect(pax(["giá / cabin"], l), l).toBe(1);
    expect(pax(["giá / khách"])).toBe(1);
    expect(pax(["Giá/phòng"])).toBe(2);
  });
  it("chỉ nhắc tới cabin mà giá theo khách → theo khách; điều kiện số cabin không phải cách tính giá", () => {
    for (const n of ["Giá/1 khách, ở cabin đôi", "Giá mỗi khách ở cabin đôi", "giá 1 khách trong cabin đôi", "pp, twin cabin"]) expect(pax([n]), n).toBe(1);
    expect(pax(["FIT 1-7 cabin"])).toBeUndefined();
    expect(pax(["giá / cabin; FIT 1-7 cabin"])).toBe(2);
  });
  it("chỉ là Single khi đứng riêng một đoạn; phụ thu phòng đơn theo khách", () => {
    for (const l of ["Deluxe (Double/Single)", "Đơn giản", "Grand Single Balcony", "Family Cabin (1 DBL + 1 single) – 2N1Đ"]) expect(pax(["giá / cabin"], l), l).toBe(2);
    expect(pax(["giá / cabin"], "Suite – 2N1Đ – Phụ thu phòng đơn")).toBe(1);
  });
  it("ghi chú giá cabin có nhắc giường phụ vẫn là giá cabin; chỉ còn dòng giường phụ thì báo chưa rõ", () => {
    expect(pax(["giá / cabin 2 khách; giường phụ 1.200.000"])).toBe(2);
    expect(withCabinPax([P()], [X("Giá hợp đồng/giường phụ")], T)[0].perPaxUnclear).toBe(true);
  });
  it("ghi giá cabin nhưng rẻ hơn Single, hoặc chỉ hơn giá trẻ em của Single → không tự nhận", () => {
    const d = P({ id: "d", optionLabel: "Suite" }), g = P({ id: "g", optionLabel: "Suite – Single" });
    expect(withCabinPax([d, g], [X("giá / cabin", { productId: "d", cost: 7e6 }), X("x", { productId: "g", cost: 1e7 })], T)[0]).toMatchObject({ perPaxUnclear: true });
    expect(withCabinPax([d, g], [X("High", { productId: "d", cost: 7e6, paxType: "ADULT" }), X("x", { id: "c", productId: "g", cost: 5e6, paxType: "CHILD" }), X("x", { productId: "g", cost: 1e7, paxType: "ADULT" })], T)[0].perPax).toBeUndefined();
  });
  it("dòng báo giá cũ nhân theo khách: nhận ra để cập nhật; số lượng sửa tay thì không đụng", () => {
    const l = { category: "CRUISE" as const, unit: "PAX" as const, quantity: 4, perPax: null };
    expect(cabinPerPaxFor(l, P({ perPax: 2 }), C4)).toBe(2);
    expect(cabinPerPaxFor({ ...l, quantity: 3 }, P({ perPax: 2 }), C4)).toBeUndefined();
    expect(cabinPerPaxFor(l, P(), C4)).toBeUndefined();
    // Danh mục vừa đổi cabin → khách: dòng đang tính 2 cabin cũng nhận ra; danh mục chưa rõ thì không đụng
    expect(cabinPerPaxFor({ ...l, perPax: 2, quantity: 2 }, P({ perPax: 1 }), C4)).toBe(1);
    expect(cabinPerPaxFor({ ...l, perPax: 2, quantity: 2 }, P({ perPaxUnclear: true }), C4)).toBeUndefined();
  });
  it("đảo tàu nhiều lần: đơn vị và số lượng luôn theo tàu đang chọn, kể cả đi qua bước chưa chọn cabin", () => {
    const cabin = P({ id: "a", perPax: 2 }), person = P({ id: "b" }), said = P({ id: "e", perPax: 1 }), triple = P({ id: "t", perPax: 3 }), night = P({ id: "n", unit: "ROOM_NIGHT" });
    const want: [Product, number][] = [[cabin, 2], [person, 4], [cabin, 2], [said, 4], [person, 4], [triple, 2], [night, 2], [person, 4], [cabin, 2]];
    let l = { category: "CRUISE" as const, unit: "PAX" as Product["unit"], name: "Tàu", quantity: 4, perPax: null as number | null, productId: undefined as string | undefined };
    for (const [p, quantity] of want) {
      l = { ...l, productId: undefined }; // chọn tàu mới, chưa chọn cabin (setRoomGroup)
      l = { ...l, ...swapUnits(l, p, C4), unit: p.unit, productId: p.id };
      expect([p.id, l.quantity, l.perPax]).toEqual([p.id, quantity, p.perPax ?? null]);
    }
    // Cùng đơn vị: giữ số cabin sales đã sửa tay
    expect(swapUnits({ ...l, quantity: 3 }, P({ id: "a2", perPax: 2 }), C4).quantity).toBe(3);
  });
  it("giá hết hạn hoặc giá năm sau mất ghi chú → vẫn theo đơn vị của giá vừa hết hạn, không lật sang theo khách", () => {
    const old = X("giá / cabin", { validTo: "2026-12-31" }), next = X("Tạm chép từ kỳ trước", { validFrom: "2027-01-01", validTo: "2027-12-31" });
    const at = (prices: ProductPrice[], o: Partial<Product> = {}) => withCabinPax([P(o)], prices, "2027-01-05")[0];
    expect(at([old]).perPax).toBe(2);
    expect(at([old, next]).perPax).toBe(2);
    expect(at([old, { ...next, note: "giá / khách" }]).perPax).toBeUndefined();
    expect(at([X("giá / khách", { validTo: "2026-12-31" })]).perPaxUnclear).toBeUndefined();
    expect(at([]).perPaxUnclear).toBe(true);
  });
  it("tàu ăn tối / đi trong ngày: theo khách, không hỏi cabin; thuê nguyên tàu thì vẫn chưa rõ", () => {
    const at = (note: string) => withCabinPax([P({ name: "Tàu ăn tối" })], [X(note)], T)[0];
    expect(at("Low season").perPaxUnclear).toBeUndefined();
    expect(at("Giá thuê tàu").perPaxUnclear).toBe(true);
  });
  it("dòng giường phụ, dòng trống ghi chú không lật cách tính; có dòng nói khác hoặc không ai nói thì tính theo khách", () => {
    expect(pax(["giá / cabin", "Giá hợp đồng/giường phụ", undefined, "High season"])).toBe(2);
    for (const n of [["giá / cabin", "giá / khách"], ["giá / cabin", "Phụ thu cabin đơn"], ["giá / cabin 2 khách", "giá / cabin 3 khách"], ["Giá hợp đồng/giường phụ"], ["High season"], []]) expect(pax(n), String(n)).toBeUndefined();
  });
  it("ghi chú không nói: cabin đôi đắt hơn Single cùng loại → giá cabin; rẻ hơn hoặc không có Single → chưa rõ", () => {
    const d = P({ id: "d", supplierId: "s", optionLabel: "Suite – 3N2Đ" }), g = P({ id: "g", supplierId: "s", optionLabel: "Suite – 3N2Đ – Single" }), other = P({ id: "o", supplierId: "s", optionLabel: "Deluxe – 3N2Đ" });
    const run = (double: number, single: number) => withCabinPax([d, g, other], [X("High", { productId: "d", cost: double }), X("High", { productId: "g", cost: single }), X("High", { productId: "o" })], T).map((p) => [p.perPax, p.perPaxUnclear]);
    expect(run(14_000_000, 10_000_000)).toEqual([[2, undefined], [undefined, undefined], [undefined, true]]);
    expect(run(7_000_000, 10_000_000)[0]).toEqual([undefined, true]);
  });
  it("bỏ qua dòng hết hạn, giá riêng NCC; không đè số người dùng chọn, không đụng khách sạn / tính theo đêm", () => {
    const prices = [X("giá / cabin"), X("giá / khách", { validTo: "2026-01-31" }), X("giá / khách", { supplierId: "s" })];
    const got = (o: Partial<Product>) => withCabinPax([P(o)], prices, T)[0];
    expect(got({})).toMatchObject({ perPax: 2, perPaxAuto: true });
    expect(got({ perPax: 1 })).toEqual(P({ perPax: 1 }));
    for (const o of [{ category: "HOTEL" as const }, { unit: "ROOM_NIGHT" as const }]) expect(got(o).perPax).toBeUndefined();
  });
  it("2 khách = 1 cabin, 3 khách = 1,5 cabin (như khách sạn); phụ thu phòng đơn = nửa giá cabin", () => {
    const line = { category: "CRUISE" as const, unit: "PAX" as const, unitCost: 10_000_000, times: 1 };
    const qty = (pax: number, perPax: number | null) => autoQty({ ...line, perPax }, { pax, rooms: 1, days: 2, guideDays: 0 }).quantity;
    expect([qty(2, null), qty(2, 2), qty(3, 2), qty(1, 2)]).toEqual([2, 1, 1.5, 1]);
    expect(singleSupplementCost([{ ...line, perPax: 2 }])).toBe(5_000_000);
    expect(singleSupplementCost([{ ...line, unitCost: 5_000_000, perPax: null }])).toBe(5_000_000);
  });
});
