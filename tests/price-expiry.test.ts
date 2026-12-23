import { describe, expect, it } from "vitest";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { expiringPrices, extendPrices } from "@/lib/domain/price-expiry";

const P = (id: string, o: Partial<Product> = {}) => ({ id, category: "HOTEL", name: id, unit: "ROOM_NIGHT", active: true, ...o }) as Product;
const X = (productId: string, validFrom: string, validTo: string, o: Partial<ProductPrice> = {}) => ({ id: `${productId}${validFrom}`, productId, season: "NORMAL", dayType: "ALL", validFrom, validTo, cost: 1_000_000, currency: "VND", paxType: "ALL", ...o }) as ProductPrice;
const by = (xs: ProductPrice[]) => xs.reduce((m, x) => m.set(x.productId, [...(m.get(x.productId) ?? []), x]), new Map<string, ProductPrice[]>());
const T = "2026-12-23";

describe("dịch vụ sắp hết giá", () => {
  it("chỉ dịch vụ đang bán, chưa có giá Thường kỳ sau; bỏ giá NCC, xe theo tuyến, giá đã hết từ lâu", () => {
    const products = [P("het"), P("con"), P("ngung", { active: false }), P("ncc"), P("xe", { transportRouteId: "r" } as Partial<Product>), P("cu"), P("chiCaoDiem")];
    const m = by([
      X("het", "2026-01-01", "2026-12-31"), X("con", "2026-01-01", "2026-12-31"), X("con", "2027-01-01", "2027-12-31"), X("ngung", "2026-01-01", "2026-12-31"),
      X("ncc", "2026-01-01", "2026-12-31"), X("ncc", "2027-01-01", "2027-12-31", { supplierId: "s" }), X("xe", "2026-01-01", "2026-12-31"), X("cu", "2023-01-01", "2023-12-31"),
      X("chiCaoDiem", "2026-01-01", "2026-12-31"), X("chiCaoDiem", "2027-04-01", "2027-04-30", { season: "PEAK" }),
    ]);
    expect([...expiringPrices(products, m, T)]).toEqual([["het", "2026-12-31"], ["ncc", "2026-12-31"], ["chiCaoDiem", "2026-12-31"]]);
  });

  it("chép 12 tháng cuối sang năm sau; dòng dài nhiều năm không đè giá đang dùng; Tết không chép", () => {
    const m = by([
      X("a", "2024-01-01", "2024-12-31", { cost: 700_000 }), X("a", "2025-01-01", "2026-12-31"), X("a", "2026-04-01", "2026-06-30", { season: "PEAK", cost: 1_500_000 }),
      X("a", "2026-02-14", "2026-02-20", { season: "TET", cost: 2_000_000 }), X("a", "2026-01-01", "2026-12-31", { cost: 45.5, currency: "USD", dayType: "WEEKEND" }),
    ]);
    const { rows, tet } = extendPrices(new Map([["a", "2026-12-31"]]), m, 5);
    expect(tet).toBe(1);
    expect(rows.map((x) => [x.season, x.dayType, x.validFrom, x.validTo, x.cost])).toEqual([
      ["NORMAL", "ALL", "2027-01-01", "2027-12-31", 1_050_000], ["PEAK", "ALL", "2027-04-01", "2027-06-30", 1_575_000], ["NORMAL", "WEEKEND", "2027-01-01", "2027-12-31", 47.78],
    ]);
  });
});
