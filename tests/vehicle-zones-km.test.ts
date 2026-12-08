import { describe, expect, it } from "vitest";
import type { Product } from "../src/lib/domain/catalog";
import type { QuoteLine } from "../src/lib/domain/quote";
import { autoQty, capacityOf, groupProducts, kmCost, swapVehicles, vehicleCount, withKm, type AutoCtx } from "../src/lib/domain/quote-auto";
import { isInboundVehicle, isLocalVehicle, seatsOfVehicle, VEHICLE_ZONES, zoneVehicleWarnings, type VehicleZoneRule } from "../src/lib/domain/vehicle-zones";

const SAPA = VEHICLE_ZONES.find((z) => z.cityCode === "SAPA")!;
const isSapaLongHaul = (l: QuoteLine) => isInboundVehicle(l, SAPA);
const isSapaLocal = (l: QuoteLine) => isLocalVehicle(l, SAPA);
import { transportUnit } from "../src/lib/import/price-list";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const P = (p: Partial<Product>): Product => ({ id: "p", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", active: true, ...p });
const ctx = (p: Partial<AutoCtx> = {}): AutoCtx => ({ pax: 4, rooms: 2, days: 5, guideDays: 0, ...p });

describe("xe theo km", () => {
  it("giá vốn theo km của dòng", () => {
    expect(kmCost(8_160_000, 1200, 1400)).toBe(9_520_000);
    expect(kmCost(8_160_000, 1200, 1200)).toBe(8_160_000);
    expect(kmCost(8_160_000, null, 1400)).toBe(8_160_000);
    expect(kmCost(8_160_000, 1200, null)).toBe(8_160_000);
    expect(kmCost(undefined, 1200, 1400)).toBeUndefined();
  });
  it("sửa km → giá vốn theo tỉ lệ", () => {
    expect(withKm({ unitCost: 6_800_000, km: 1000 }, 1030)).toEqual({ km: 1030, unitCost: 7_004_000 });
    expect(withKm({ unitCost: 6_800_000 }, 1200, 1000)).toEqual({ km: 1200, unitCost: 8_160_000 });
    expect(withKm({ unitCost: 500 }, 10)).toEqual({ km: 10, unitCost: 500 });
  });
});

describe("số xe khi danh mục thiếu loại xe gợi ý", () => {
  it("sức chở và số xe", () => {
    expect(capacityOf(29)).toBe(17);
    expect(capacityOf(16)).toBe(9);
    expect(vehicleCount(40, 45)).toBe(1);
    expect(vehicleCount(40, 29)).toBe(3);
    expect(vehicleCount(12, 16)).toBe(2);
    expect(vehicleCount(12, null)).toBe(1);
    expect(vehicleCount(60, 45)).toBe(2);
  });
  it("autoQty dùng số chỗ trong tên dòng; PAX = số khách", () => {
    expect(autoQty(L({ name: "Xe Sapa local · 29 chỗ" }), ctx({ pax: 40 })).quantity).toBe(3);
    expect(autoQty(L({ name: "Xe · 45 chỗ" }), ctx({ pax: 40 })).quantity).toBe(1);
    expect(autoQty(L({ unit: "PAX", name: "Xe giường nằm" }), ctx({ pax: 7 })).quantity).toBe(7);
  });
  it("đổi số khách: đổi loại xe và tính lại số xe nếu đang là số tự tính", () => {
    const products = [7, 16, 29].map((s) => P({ id: `a${s}`, name: "Sapa local", vehicle: `${s} chỗ` }));
    const groups = groupProducts(products);
    const g = (id: string) => groups.find((x) => x.options.some((o) => o.product.id === id));
    const l = L({ productId: "a16", name: "Sapa local · 16 chỗ", quantity: 1 });
    const [out] = swapVehicles([l], g, 8, 40, () => 100);
    expect(out.productId).toBe("a29");
    expect(out.quantity).toBe(3);
    const [kept] = swapVehicles([{ ...l, quantity: 4 }], g, 8, 40, () => 100);
    expect(kept.quantity).toBe(4);
    // trong màn báo giá syncAuto chạy trước: xe 16 chỗ đã thành 5 xe cho 40 khách
    const [synced] = swapVehicles([{ ...l, quantity: 5 }], g, 8, 40, () => 100);
    expect(synced.quantity).toBe(3);
  });
});

describe("quy tắc xe theo khu vực: Sapa", () => {
  const longHaul = L({ name: "Hà Nội – Sapa 3 ngày · 29 chỗ", dayNo: 2, km: 1000 });
  it("nhận dòng", () => {
    expect(isSapaLongHaul(longHaul)).toBe(true);
    expect(isSapaLongHaul(L({ name: "Phụ thu xe Sapa" }))).toBe(false);
    // dòng tự nhập nhóm Xe (đơn vị "lần") vẫn là xe riêng; vé xe giường nằm theo khách thì không
    expect(isSapaLongHaul(L({ name: "Xe Hà Nội – Sapa · 29 chỗ", unit: "ITEM" }))).toBe(true);
    expect(isSapaLongHaul(L({ name: "Xe giường nằm Hà Nội – Sapa", unit: "PAX" }))).toBe(false);
    expect(isSapaLocal(L({ name: "Sapa – Cát Cát · 16 chỗ" }))).toBe(true);
    expect(isSapaLocal(L({ name: "Hà Nội – Fansipan" }))).toBe(false);
    expect(seatsOfVehicle("Xe · 29 chỗ")).toBe(29);
    expect(seatsOfVehicle("Limousine 28")).toBe(28);
  });
  it("xe lớn hơn 16 chỗ, không có xe local → cảnh báo", () => {
    const w = zoneVehicleWarnings([longHaul], {});
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("29 chỗ");
    expect(zoneVehicleWarnings([{ ...longHaul, name: "Hà Nội – Sapa · 16 chỗ" }], {})).toEqual([]);
  });
  it("ở Sapa thứ 6 – CN → cảnh báo; có xe local → không", () => {
    // 2026-12-10 là thứ 5: ngày 2 = T6, ngày 3 = T7
    const w = zoneVehicleWarnings([{ ...longHaul, name: "Hà Nội – Sapa · 16 chỗ" }], { startDate: "2026-12-10" });
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("T6 11/12");
    expect(w[0]).toContain("T7 12/12");
    expect(zoneVehicleWarnings([{ ...longHaul, name: "Hà Nội – Sapa · 16 chỗ" }], { startDate: "2026-12-07" })).toEqual([]);
    expect(zoneVehicleWarnings([longHaul, L({ name: "Sapa – Cát Cát · 16 chỗ" })], { startDate: "2026-12-10" })).toEqual([]);
  });
  it("ngày ở Sapa theo ô Điểm đến", () => {
    const w = zoneVehicleWarnings([{ ...longHaul, name: "Hà Nội – Sapa · 16 chỗ" }], { startDate: "2026-12-07", dayCities: [{ dayNo: 2, cityCode: "HANOI" }, { dayNo: 5, cityCode: "SAPA" }] });
    expect(w[0]).toContain("T6 11/12");
  });
});

describe("import bảng giá: đơn vị xe", () => {
  it("giường nằm / tàu / khách ghép tính theo khách", () => {
    expect(transportUnit("Xe giường nằm Hà Nội – Sapa")).toBe("PAX");
    expect(transportUnit("Tàu hoả Hà Nội – Lào Cai")).toBe("PAX");
    expect(transportUnit("Xe khách ghép")).toBe("PAX");
    expect(transportUnit("Xe giường nằm", 300)).toBe("VEHICLE_TRIP");
    expect(transportUnit("Hà Nội – Sapa")).toBe("VEHICLE_TRIP");
  });
});

describe("quy tắc xe theo khu vực: khu vực khác", () => {
  const zone: VehicleZoneRule = {
    cityCode: "HOI_AN", name: "Hội An", area: "phố cổ", match: /hoi an/, from: /da nang/,
    localMatch: /pho co/, examples: "phố cổ", maxSeats: 29,
  };
  it("chỉ theo quy tắc của khu vực đó", () => {
    const lines = [L({ name: "Đà Nẵng – Hội An · 45 chỗ", dayNo: 1 })];
    expect(zoneVehicleWarnings(lines, { startDate: "2026-12-11" }, [zone])).toEqual([
      "Xe đi Hội An 45 chỗ không chạy được trong phố cổ (chỉ xe ≤ 29 chỗ) — thêm xe local cho các điểm ở Hội An (phố cổ)",
    ]);
    expect(zoneVehicleWarnings([...lines, L({ name: "Xe phố cổ Hội An · 16 chỗ" })], {}, [zone])).toEqual([]);
    // mặc định chỉ có Sapa
    expect(zoneVehicleWarnings(lines, { startDate: "2026-12-11" })).toEqual([]);
  });
});
