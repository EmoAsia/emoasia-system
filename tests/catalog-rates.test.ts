import { describe, expect, it } from "vitest";
import { defaultSupplierFor, overlappingPrices, priceFor, priceVnd, standardPrices, supplierPriceFor, type Product, type ProductPrice } from "@/lib/domain/catalog";
import { groupProducts, suggestedOption } from "@/lib/domain/quote-auto";

const pr = (o: Partial<ProductPrice>): ProductPrice => ({ id: Math.random().toString(36), productId: "p", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 100, ...o });
const prod = (o: Partial<Product>): Product => ({ id: "p", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", active: true, ...o });

describe("giá chuẩn + giá NCC (D22 GĐ2)", () => {
  const prices = [pr({ cost: 100 }), pr({ cost: 90, supplierId: "A" }), pr({ cost: 5, currency: "USD", supplierId: "B" }), pr({ cost: 60, paxType: "CHILD" })];

  it("mặc định chỉ tra giá chuẩn, mọi khách", () => {
    expect(priceFor(prices, "VEHICLE_TRIP", "2027-03-01")?.cost).toBe(100);
    expect(priceFor(prices, "VEHICLE_TRIP", "2027-03-01", undefined, { paxType: "CHILD" })?.cost).toBe(60);
    expect(standardPrices(prices)).toHaveLength(2);
  });

  it("giá NCC: dịch vụ chung lấy dòng của NCC, dịch vụ của chính NCC lấy giá chuẩn", () => {
    expect(supplierPriceFor(prices, prod({}), "A", "2027-03-01")?.cost).toBe(90);
    expect(supplierPriceFor(prices, prod({}), "C", "2027-03-01")).toBeUndefined();
    expect(supplierPriceFor(prices, prod({ supplierId: "C" }), "C", "2027-03-01")?.cost).toBe(100);
    const usd = supplierPriceFor(prices, prod({}), "B", "2027-03-01")!;
    expect(priceVnd(usd, 25_000)).toBe(125_000);
  });

  it("chồng giá chỉ xét cùng NCC + loại khách", () => {
    expect(overlappingPrices(prices)).toHaveLength(0);
    expect(overlappingPrices([...prices, pr({ cost: 95, supplierId: "A" })])).toHaveLength(1);
  });

  it("NCC mặc định: sở hữu → ưu tiên → duy nhất", () => {
    const links = [{ productId: "p", supplierId: "A", preferred: false, active: true }, { productId: "p", supplierId: "B", preferred: true, active: true }];
    expect(defaultSupplierFor(prod({ supplierId: "O" }), links)).toBe("O");
    expect(defaultSupplierFor(prod({}), links)).toBe("B");
    expect(defaultSupplierFor(prod({}), [links[0]])).toBe("A");
    expect(defaultSupplierFor(prod({}), [links[0], { ...links[1], preferred: false }])).toBeUndefined();
  });
});

describe("gom lựa chọn theo mã dịch vụ", () => {
  it("cùng service_code → 1 nhóm, nhãn lựa chọn + số chỗ", () => {
    const ps = [
      prod({ id: "a", name: "Hà Nội – Hạ Long", serviceCode: "TRN-HN-HL", optionLabel: "16 chỗ", vehicleSeats: 16 }),
      prod({ id: "b", name: "Hà Nội – Hạ Long (xe)", serviceCode: "trn-hn-hl", optionLabel: "7 chỗ", vehicleSeats: 7 }),
      // chưa có mã nhưng trùng tên nhóm đã có mã → vào nhóm đó
      prod({ id: "c", name: "Hà Nội – Hạ Long — 45 chỗ" }),
    ];
    const g = groupProducts(ps);
    expect(g).toHaveLength(1);
    expect(g[0].options.map((o) => o.product.id)).toEqual(["b", "a", "c"]);
    expect(suggestedOption(g[0], 2)?.product.id).toBe("b");
    expect(suggestedOption(g[0], 40)?.product.id).toBe("c");
  });
  it("danh mục 2 cấp: tour ghép / vé mỗi dịch vụ một dòng; hạng phòng gộp theo NCC", () => {
    const ps = [
      prod({ id: "s1", category: "JOIN_TOUR", unit: "PAX", name: "Hạ Long 1 ngày — Tàu A", serviceCode: "HL", optionLabel: "Tàu A" }),
      prod({ id: "s2", category: "JOIN_TOUR", unit: "PAX", name: "Hạ Long 1 ngày — Tàu B", serviceCode: "HL", optionLabel: "Tàu B" }),
      prod({ id: "r1", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "K", name: "KS Vịnh Xanh — Deluxe", optionLabel: "Deluxe", serviceCode: "K1" }),
      prod({ id: "r2", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "K", name: "KS Vịnh Xanh — Suite", optionLabel: "Suite", serviceCode: "K2" }),
      prod({ id: "r3", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "M", name: "KS Khác — Deluxe", optionLabel: "Deluxe" }),
    ];
    const g = groupProducts(ps);
    expect(g.map((x) => x.name)).toEqual(["Hạ Long 1 ngày · Tàu A", "Hạ Long 1 ngày · Tàu B", "KS Vịnh Xanh", "KS Khác"]);
    expect(g[2].options.map((o) => o.label)).toEqual(["Deluxe", "Suite"]);
  });
});
