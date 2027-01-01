import { describe, expect, it } from "vitest";
import type { Product } from "../src/lib/domain/catalog";
import type { QuoteLine } from "../src/lib/domain/quote";
import { autoQty, capacityOf, groupProducts, kmCost, swapVehicles, vehicleCount, withKm, type AutoCtx } from "../src/lib/domain/quote-auto";
import { isInboundVehicle, isLocalVehicle, localTripGroup, localTrips, localTripWarnings, seatsOfVehicle, VEHICLE_ZONES } from "../src/lib/domain/vehicle-zones";

const SAPA = VEHICLE_ZONES.find((z) => z.cityCode === "SAPA")!;
const isSapaLongHaul = (l: QuoteLine) => isInboundVehicle(l, SAPA);
const isSapaLocal = (l: QuoteLine) => isLocalVehicle(l, SAPA);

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
  const D = (o: Partial<Record<number, { t?: string; x?: string; m?: string }>> = {}) =>
    ["HANOI", "SAPA", "HANOI", undefined].map((cityCode, i) => ({ dayNo: i + 1, cityCode, title: o[i + 1]?.t, text: o[i + 1]?.x, meals: o[i + 1]?.m }));
  const prog = D({ 2: { t: "Hanoi – Sapa – Cat Cat Village" }, 3: { t: "Fansipan peak – back to Hanoi" } });
  const car = (seats: number) => L({ name: `Hà Nội - Sapa - Hà Nội (2 ngày) · ${seats} chỗ`, dayNo: 2, km: 1200 });
  const cat = L({ name: "Sapa: KS - Cát Cát / Bản Mòng - KS (2 chiều) · 16 chỗ", dayNo: 2 });
  const st = (ts: ReturnType<typeof localTrips>) => Object.fromEntries(ts.map((t) => [t.id.split(":")[1], `${t.status} ${t.days.join(",")}`]));
  const THU = "2027-03-04", MON = "2027-03-08"; // ngày 2 = thứ 6 / thứ 3

  it("xe 29 chỗ: cần xe ở điểm chương trình nhắc, điểm khác chỉ gợi ý", () => {
    const ts = localTrips([car(29)], { startDate: MON, days: prog });
    expect(st(ts)).toEqual({ catcat: "open 2", fansipan: "open 3", town: "open 2,3", laochai: "maybe 2" });
    expect(localTripWarnings(ts)).toEqual(["Thiếu xe trong thị trấn Sapa: Cát Cát / Bản Mòng (ngày 2) · Fansipan (ngày 3) · Trong thị trấn (bến ↔ khách sạn, ăn tối, Moana) (ngày 2, 3) — xe 29 chỗ không vào được thị trấn Sapa (chỉ xe ≤ 16 chỗ)"]);
  });
  it("đã có xe Cát Cát mà thiếu Fansipan → vẫn nhắc; đánh dấu không cần → thôi", () => {
    const ts = localTrips([car(29), cat], { startDate: MON, days: prog });
    expect(st(ts)).toMatchObject({ catcat: "done 2", fansipan: "open 3" });
    expect(localTripWarnings(localTrips([car(29), cat], { startDate: MON, days: prog, skips: [{ s: "SAPA:fansipan", d: 3 }, { s: "SAPA:town", d: 2 }] }))).toEqual([]);
  });
  it("xe ≤ 16 chỗ: giữa tuần không hỏi; thứ 6 – CN hỏi, chỉ các ngày đó", () => {
    expect(localTrips([car(16)], { startDate: MON, days: prog })).toEqual([]);
    expect(localTrips([car(16)], { days: prog })).toEqual([]);
    expect(st(localTrips([car(16)], { startDate: THU, days: prog }))).toMatchObject({ catcat: "open 2", fansipan: "open 3" });
    // Đến thứ 4 → ngày 2 thứ 5, ngày 3 thứ 6: Cát Cát đi xe Hà Nội lên được, Fansipan thì không
    const wed = st(localTrips([car(16)], { startDate: "2027-03-03", days: prog }));
    expect(wed.catcat).toBeUndefined();
    expect(wed.fansipan).toBe("open 3");
  });
  it("đi xe ghép: thêm đón / tiễn bến; đi tàu: ga Lào Cai; tour ghép trọn gói: không hỏi", () => {
    const bus = (n: string) => L({ name: `Xe giường nằm / tàu hỏa Hà Nội - Sapa (2 chiều) · ${n}`, unit: "PAX", dayNo: 2 });
    expect(st(localTrips([bus("Xe Limo")], { startDate: MON, days: prog }))).toMatchObject({ catcat: "open 2", fansipan: "open 3", town: "open 2,3" });
    expect(st(localTrips([bus("Tàu hỏa, cabin 4 khách")], { startDate: MON, days: prog }))).toMatchObject({ laocai: "open 2,3", town: "maybe 2" });
    expect(localTrips([L({ category: "JOIN_TOUR", unit: "PAX", name: "Tour ghép Hà Nội Sapa 2 ngày", dayNo: 2 })], { startDate: THU, days: prog })).toEqual([]);
    expect(localTrips([L({ unit: "PAX", name: "Phụ thu cho khách ghép Hà Nội - Sapa muốn đi Limousine" })], { startDate: THU, days: prog })).toEqual([]);
  });
  it("có vé tàu Mường Hoa (thị trấn → ga cáp treo) → không nhắc xe Fansipan, chuyến khác vẫn nhắc", () => {
    const train = L({ category: "TICKET", unit: "TICKET", name: "Xe Lửa Mường Hoa (Từ thị trấn Sapa đến ga cáp treo) - 2 chiều", dayNo: 3 });
    const ts = localTrips([car(29), train], { startDate: MON, days: prog });
    expect(ts.find((x) => x.id === "SAPA:fansipan")!.status).toBe("maybe");
    expect(ts.find((x) => x.id === "SAPA:catcat")!.status).toBe("open");
  });
  it("nội dung ngày nhắc cảnh Fansipan không tính khi tiêu đề đã rõ; chưa viết gì → hỏi hết; bữa tối ở Sapa → xe đi ăn", () => {
    const scenery = D({ 2: { t: "Cat Cat Village", x: "a valley at the foot of Fansipan Peak" }, 3: { t: "Back to Hanoi" } });
    expect(st(localTrips([car(29)], { startDate: MON, days: scenery }))).toMatchObject({ catcat: "open 2", fansipan: "maybe 2" });
    expect(st(localTrips([car(29)], { startDate: MON, days: D() }))).toEqual({ catcat: "open 2", fansipan: "open 2", town: "open 2,3", laochai: "open 2" });
    expect(st(localTrips([car(16)], { startDate: THU, days: D({ 2: { t: "Cat Cat", m: "B/L/D" } }) })).town).toBe("open 2");
    expect(st(localTrips([car(16)], { startDate: THU, days: prog })).town).toBe("maybe 2");
  });
  it("xe lớn chưa chọn ngày, chương trình chưa có nơi nghỉ → vẫn nhắc", () => {
    expect(localTripWarnings(localTrips([{ ...car(29), dayNo: null }], { days: [{ dayNo: 1 }, { dayNo: 2 }] }))).toHaveLength(1);
  });
  it("vé tham quan cũng tính là có đi", () => {
    const ticket = L({ category: "TICKET", unit: "TICKET", name: "Fansipan", dayNo: 3 });
    expect(st(localTrips([car(29), ticket], { startDate: MON, days: D() }))).toMatchObject({ fansipan: "open 3", catcat: "maybe 2" });
  });
  it("tìm đúng xe trong danh mục", () => {
    const gs = groupProducts([
      P({ id: "a", name: "Hà Nội - Sapa - Hà Nội (2 ngày)", vehicleSeats: 16 }), P({ id: "b", name: "Sapa: KS - Cát Cát / Bản Mòng - KS (2 chiều)", vehicleSeats: 16 }),
      P({ id: "c", name: "Sapa: đưa đón trong thị trấn (bến xe ↔ KS, đi ăn, Moana) 1 lượt", vehicleSeats: 16 }), P({ id: "d", name: "Đón / tiễn ga Lào Cai ↔ Sapa (1 lượt)", vehicleSeats: 16 }),
    ]);
    const id = (k: string) => localTripGroup(SAPA.trips.find((t) => t.key === k)!, gs)?.options[0].product.id;
    expect([id("catcat"), id("town"), id("laocai"), id("fansipan")]).toEqual(["b", "c", "d", undefined]);
  });
});

it("xe trong thị trấn Sapa: mới có lượt ngày tới thì vẫn nhắc lượt ngày đi; đủ 2 lượt hoặc số lượng 2 thì thôi", () => {
  const days = [{ dayNo: 1 }, { dayNo: 2, cityCode: "SAPA", title: "Hanoi - Sapa" }, { dayNo: 3, title: "Sapa - Hanoi" }];
  const bus = { category: "TRANSPORT" as const, unit: "PAX" as const, name: "Xe giường nằm / tàu hỏa Hà Nội - Sapa (2 chiều) · Xe Limo", dayNo: 2, quantity: 4, times: 1 };
  const town = (dayNo: number, quantity = 1) => ({ category: "TRANSPORT" as const, unit: "VEHICLE_TRIP" as const, name: "Sapa: đưa đón trong thị trấn 1 lượt · 16 chỗ", dayNo, quantity, times: 1 });
  const at = (ls: Parameters<typeof localTrips>[0]) => { const t = localTrips(ls, { days }).find((x) => x.id === "SAPA:town")!; return `${t.status} ${t.days}`; };
  expect(at([bus])).toBe("open 2,3");
  expect(at([bus, town(3)])).toBe("open 2");
  expect(at([bus, town(2), town(3)])).toMatch(/^done/);
  expect(at([bus, town(2, 2)])).toMatch(/^done/);
});
