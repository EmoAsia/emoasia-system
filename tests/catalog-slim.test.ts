import { describe, expect, it } from "vitest";
import { priceFor, type Product, type ProductPrice } from "@/lib/domain/catalog";
import { slimPrices, slimProduct, supplierStars } from "@/lib/domain/catalog-slim";

const pp = (x: Partial<ProductPrice>): ProductPrice => ({ id: "x", productId: "p1", season: "NORMAL", validFrom: "2026-01-01", validTo: "2026-12-31", dayType: "ALL", cost: 100, ...x });

describe("catalog-slim", () => {
  it("bỏ giá NCC, giá hết hạn không còn cần tới, dịch vụ ngoài danh sách và các cột thừa", () => {
    const prices = [
      { ...pp({ id: "a" }), note: "n", contractId: "c", createdAt: "2026-01-01" } as ProductPrice,
      pp({ id: "n", validFrom: "2027-01-01", validTo: "2027-12-31" }),
      pp({ id: "b", validFrom: "2025-01-01", validTo: "2025-12-31" }),
      pp({ id: "c", supplierId: "s1" }),
      pp({ id: "d", productId: "p2" }),
    ];
    const out = slimPrices(prices, "2026-07-01", new Set(["p1"]));
    expect(out.map((x) => x.id)).toEqual(["a", "n"]);
    expect(slimPrices(prices.filter((x) => x.id !== "n"), "2026-07-01", new Set(["p1"])).map((x) => x.id)).toEqual(["a", "b"]); // 2027 chưa có giá → còn cần giá 2025
    expect(Object.keys(out[0]).sort()).toEqual(["cost", "dayType", "id", "productId", "season", "validFrom", "validTo"]);
  });

  it("withSupplier giữ giá NCC (phiếu điều tour)", () => {
    const out = slimPrices([pp({ id: "a" }), pp({ id: "c", supplierId: "s1" })], "2026-07-01", undefined, { withSupplier: true });
    expect(out.map((x) => [x.id, x.supplierId])).toEqual([["a", undefined], ["c", "s1"]]);
  });

  it("giá chọn ra không đổi với ngày từ mốc trở đi", () => {
    const prices = [pp({ id: "old", validTo: "2026-03-31", cost: 90 }), pp({ id: "peak", season: "PEAK", validFrom: "2026-12-20", validTo: "2027-01-05", cost: 150 }), pp({ id: "n", cost: 100 })];
    const slim = slimPrices(prices, "2026-07-01");
    for (const date of ["2026-07-01", "2026-12-25", "2026-12-31"]) expect(priceFor(slim, "PAX", date, 2)?.id).toBe(priceFor(prices, "PAX", date, 2)?.id);
  });

  it("sản phẩm chỉ giữ trường khai báo", () => {
    const p = { id: "p1", name: "Xe", category: "TRANSPORT", unit: "VEHICLE_TRIP", active: true, created_at: "x", importTag: "t", km: null } as unknown as Product;
    expect(slimProduct(p)).toEqual({ id: "p1", name: "Xe", category: "TRANSPORT", unit: "VEHICLE_TRIP", active: true });
  });

  it("gắn hạng sao NCC vào dịch vụ gửi xuống màn soạn", () => {
    const stars = supplierStars([{ id: "s1", star: 4 }, { id: "s2", star: null }, { id: "s3" }]);
    expect([...stars]).toEqual([["s1", 4]]);
    const p = { id: "p1", category: "HOTEL", name: "KS A", unit: "ROOM_NIGHT", supplierId: "s1", active: true } as Product;
    expect(slimProduct(p, stars).supplierStar).toBe(4);
    expect(slimProduct({ ...p, supplierId: "s2" }, stars).supplierStar).toBeUndefined();
    expect(slimProduct(p).supplierStar).toBeUndefined();
  });
});
