import { describe, expect, it } from "vitest";
import type { Product } from "@/lib/domain/catalog";
import { groupProducts, isVariantGroup, variantGroups } from "@/lib/domain/quote-auto";

const P = (id: string, name: string, o: Partial<Product> = {}) => ({ id, name, category: "JOIN_TOUR", region: "NORTH", unit: "PAX", active: true, ...o }) as Product;
const run = (ps: Product[]) => variantGroups(groupProducts(ps));

describe("dịch vụ nhiều loại gom 1 dòng như sheet", () => {
  it("cùng tên trước dấu · → 1 nhóm, giữ thứ tự, nhãn là phần sau", () => {
    const gs = run([P("a", "Tour Hạ Long 1 ngày · Tàu A (5*)"), P("x", "Tour Ninh Bình"), P("b", "Tour Hạ Long 1 ngày · Tàu B · tối")]);
    expect(gs.map((g) => [g.name, g.options.map((o) => o.label)])).toEqual([["Tour Hạ Long 1 ngày", ["Tàu A (5*)", "Tàu B · tối"]], ["Tour Ninh Bình", [""]]]);
    expect(gs.map(isVariantGroup)).toEqual([true, false]);
    expect(gs[0].options.map((o) => o.product.id)).toEqual(["a", "b"]);
  });
  it("chỉ 1 loại, khác miền, khác nhóm thì đứng riêng", () => {
    const gs = run([P("a", "Food tour · Vespa"), P("b", "Food tour · Vespa", { region: "SOUTH" }), P("c", "Food tour · Vé", { category: "TICKET", unit: "TICKET" })]);
    expect(gs).toHaveLength(3);
    expect(gs.some(isVariantGroup)).toBe(false);
  });
  it("khách sạn, tàu ngủ đêm, xe theo loại xe không đổi", () => {
    const ps = [P("h1", "KS A · Deluxe", { category: "HOTEL", unit: "ROOM_NIGHT" }), P("h2", "KS A · Suite", { category: "HOTEL", unit: "ROOM_NIGHT" }), P("v1", "Phụ phí · Bắc", { category: "TRANSPORT", unit: "VEHICLE_TRIP" }), P("v2", "Phụ phí · Nam", { category: "TRANSPORT", unit: "VEHICLE_TRIP" })];
    expect(run(ps)).toEqual(groupProducts(ps));
  });
  it("vé xe / tàu theo khách (không phải xe riêng) cũng gom", () => {
    expect(run([P("b1", "Xe giường nằm Sapa · Cabin", { category: "TRANSPORT" }), P("b2", "Xe giường nằm Sapa · Limousine", { category: "TRANSPORT" })])).toHaveLength(1);
  });
});
