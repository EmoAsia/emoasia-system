import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { opsServicesForQuote } from "@/lib/data/quote-copy";
import type { Quote } from "@/lib/domain/quote";
import type { Product, Supplier } from "@/lib/domain/catalog";
import { bookingPricesFromQuote, type QuoteLine } from "@/lib/domain/quote";
import { compareCosts, opsServicesFromQuote, quotedCostByService } from "@/lib/domain/quote-ops";
import type { OpsService } from "@/lib/domain/types";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ id: "l", sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
/** % trên giá bán → % trên vốn */
const up = (m: number) => (m / (100 - m)) * 100;
const q = { adults: 4, children: 0, marginLand: up(17), marginFlight: up(8), marginOverseas: up(10), usdRate: 25_000 };

describe("báo giá → booking", () => {
  it("chia giá bán đúng các dòng khách thấy × số khách", () => {
    const lines = [L({ unitCost: 3_200_000 }), L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_350_000, quantity: 2, times: 3 }), L({ category: "FLIGHT", unit: "PAX", unitCost: 2_000_000, quantity: 4 })];
    const p = bookingPricesFromQuote(q, lines);
    expect(p.total).toBe(223 * 4 * 25_000);
    expect(p.airfare).toBe(87 * 4 * 25_000); // 8tr / 0,92 / 4 = 86,96 → 87 USD / khách
    expect(p.landTourIntl).toBe(0);
    expect(p.landTourVN + p.landTourIntl + p.airfare).toBe(p.total);
  });
  it("sinh dòng Phiếu điều tour: ngày theo ngày đến, đêm khách sạn, NCC từ danh mục", () => {
    const products = new Map<string, Product>([["p1", { id: "p1", category: "CRUISE", name: "Cruise", unit: "ROOM_NIGHT", supplierId: "s1", active: true }]]);
    const suppliers = new Map<string, Supplier>([["s1", { id: "s1", code: "CRU-X", name: "Du thuyền Ngọc Trai", active: true }]]);
    const s = opsServicesFromQuote(
      [L({ id: "a", dayNo: 3, productId: "p1", category: "CRUISE", unit: "ROOM_NIGHT", name: "Cruise cabin", unitCost: 3_900_000, quantity: 2, times: 1 }), L({ id: "b", dayNo: null, category: "EVISA", unit: "PAX", name: "eVisa", unitCost: 650_000, quantity: 4 })],
      "2027-03-10", products, suppliers,
    );
    expect(s[0]).toMatchObject({ category: "HOTEL", date: "2027-03-12", checkOut: "2027-03-13", supplierName: "Du thuyền Ngọc Trai", supplierId: "s1", unitPrice: 3_900_000, quantity: 2, status: "PENDING", quoteLineId: "a" });
    expect(s[1]).toMatchObject({ category: "VISA", date: "2027-03-10", quantity: 4, quoteLineId: "b" });
  });
  it("ô Vùng lấy theo điểm đến của ngày trong báo giá", () => {
    const s = opsServicesFromQuote(
      [L({ id: "a", dayNo: 2, unitCost: 100 }), L({ id: "b", dayNo: 5, unitCost: 100 }), L({ id: "c", dayNo: null, unitCost: 100 })],
      "2027-03-10", new Map(), new Map(), undefined, new Map([[2, "Hội An"]]),
    );
    expect(s.map((x) => x.region)).toEqual(["Hội An", undefined, undefined]);
  });
  it("Vùng theo thành phố của dịch vụ khi dịch vụ chỉ ở một nơi: tiễn Nội Bài ngày bay vào Hội An vẫn là Hà Nội", () => {
    const city = (id: string, nameVi: string) => ({ id, nameVi }) as never;
    const product = (id: string, cityIds: string[]) => ({ id, name: id, category: "TRANSPORT", unit: "VEHICLE_TRIP", active: true, cityIds }) as Product;
    const s = opsServicesForQuote(
      { quoteDays: [{ quoteId: "q", dayNo: 5, cityId: "ha" }], products: [product("noibai", ["hn"]), product("dn-ha", ["dn", "ha"])], suppliers: [], supplierProducts: [], productPrices: [], settings: { usdRate: 25_000 } } as never,
      { id: "q", adults: 2, children: 0, rooms: 1 } as Quote,
      [L({ id: "a", dayNo: 5, productId: "noibai", unitCost: 1 }), L({ id: "b", dayNo: 5, productId: "dn-ha", unitCost: 1 })],
      "2027-02-02", 2, [city("hn", "Hà Nội"), city("dn", "Đà Nẵng"), city("ha", "Hội An")],
    );
    expect(s.map((x) => x.region)).toEqual(["Hà Nội", "Hội An"]);
  });
  it("GĐ2: dịch vụ chung → NCC ưu tiên + giá NCC (USD đổi VND); NCC chưa có giá → giữ giá báo", () => {
    const products = new Map<string, Product>([["x", { id: "x", category: "TRANSPORT", name: "Xe sân bay", unit: "VEHICLE_TRIP", active: true }]]);
    const suppliers = new Map<string, Supplier>([
      ["a", { id: "a", code: "A", name: "Xe A", active: true }],
      ["b", { id: "b", code: "B", name: "Xe B", active: true }],
    ]);
    const price = { id: "pa", productId: "x", supplierId: "a", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 40, currency: "USD" } as const;
    const line = [L({ id: "a1", dayNo: 1, productId: "x", unitCost: 1_200_000 })];
    const link = (supplierId: string, preferred: boolean) => ({ id: supplierId, supplierId, productId: "x", preferred, active: true });
    const s = opsServicesFromQuote(line, "2027-03-10", products, suppliers, { links: [link("a", true), link("b", false)], prices: [price], usdRate: 25_000, pax: 2 });
    expect(s[0]).toMatchObject({ supplierId: "a", supplierName: "Xe A", unitPrice: 1_000_000 });
    // Giá NCC không ghi vào ghi chú: ghi chú đi thẳng sang tin gửi NCC, phiếu guide
    expect(s[0].note).toBeUndefined();
    const t = opsServicesFromQuote(line, "2027-03-10", products, suppliers, { links: [link("a", false), link("b", true)], prices: [price], usdRate: 25_000 });
    expect(t[0]).toMatchObject({ supplierId: "b", unitPrice: 1_200_000 });
    // Bảng giá truyền vào gồm cả dịch vụ khác của cùng NCC: không được lấy nhầm (đắt hơn, hiệu lực trùng)
    const mixed = opsServicesFromQuote(line, "2027-03-10", products, suppliers, { links: [link("a", true)], prices: [{ ...price, id: "other", productId: "y", cost: 999 }, price], usdRate: 25_000 });
    expect(mixed[0].unitPrice).toBe(1_000_000);
    const u = opsServicesFromQuote(line, "2027-03-10", products, suppliers, { links: [link("a", false), link("b", false)], prices: [price], usdRate: 25_000 });
    expect(u[0].supplierId).toBeUndefined();
  });
  it("so vốn báo giá ↔ vốn thực", () => {
    const lines = [L({ id: "a", name: "Xe", unitCost: 1_000_000 }), L({ id: "b", name: "KS", unitCost: 2_000_000 })];
    const svc = (p: Partial<OpsService>): OpsService => ({ id: "s", bookingId: "bk", category: "OTHER", description: "d", status: "BOOKED", unitPrice: 0, quantity: 1, ...p }) as OpsService;
    const c = compareCosts(lines, [svc({ id: "1", quoteLineId: "a", unitPrice: 1_100_000 }), svc({ id: "2", quoteLineId: "b", unitPrice: 2_000_000, status: "CANCELLED" }), svc({ id: "3", description: "Phụ thu", unitPrice: 300_000 })]);
    expect(c.quoted).toBe(3_000_000);
    expect(c.actual).toBe(1_400_000);
    expect(c.rows.map((r) => r.actual)).toEqual([1_100_000, 0]);
    expect(c.extra).toEqual([{ id: "3", description: "Phụ thu", actual: 300_000 }]);
    expect(c.diffPct!.toFixed(1)).toBe("-53.3");
  });
  it("vốn báo giá từng dòng phiếu điều tour", () => {
    const lines = [L({ id: "a", name: "Xe", unitCost: 1_000_000 }), L({ id: "b", name: "KS", unitCost: 2_000_000 })];
    const svc = (p: Partial<OpsService>): OpsService => ({ id: "s", bookingId: "bk", category: "OTHER", description: "d", status: "BOOKED", unitPrice: 0, quantity: 1, ...p }) as OpsService;
    const m = quotedCostByService(lines, [
      svc({ id: "1", quoteLineId: "a" }),
      svc({ id: "2", quoteLineId: "a" }), // cùng dòng báo giá → không tính trùng
      svc({ id: "3", quoteLineId: "b", status: "CANCELLED" }),
      svc({ id: "4" }), // ngoài báo giá
    ]);
    expect(m.get("1")).toBe(1_000_000);
    expect(m.get("2")).toBe(0);
    expect(m.get("3")).toBe(0);
    expect(m.has("4")).toBe(false);
  });
});
