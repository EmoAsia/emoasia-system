import { afterEach, describe, expect, it, vi } from "vitest";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { quoteTotals, type QuoteLine } from "@/lib/domain/quote";
import { autoCtx, autoQty, costCabins, groupProducts, shiftRooms, swapVehicles, syncAuto } from "@/lib/domain/quote-auto";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";
import { costDiffs, holidayPatch, lineCoster, repriceMoved, repriceTrip } from "@/lib/domain/quote-reprice";
import { catalogTier, programPriceTable, shiftMargin, tierBookingPrices, tierWarnings } from "@/lib/domain/quote-tiers";
import { hasOnDay } from "@/lib/domain/tick-grid";

const price = (productId: string, cost: number, p: Partial<ProductPrice> = {}): ProductPrice => ({ id: `${productId}${cost}`, productId, season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost, ...p });
const product = (id: string, p: Partial<Product>): Product => ({ id, name: id, category: "TICKET", unit: "TICKET", active: true, ...p }) as Product;
const products = [
  product("room", { category: "HOTEL", unit: "ROOM_NIGHT" }),
  product("join", { category: "JOIN_TOUR", unit: "PAX" }),
  product("usd", { category: "HOTEL", unit: "ROOM_NIGHT" }),
  product("car7", { name: "Đón sân bay", category: "TRANSPORT", unit: "VEHICLE_TRIP", serviceCode: "NB", optionLabel: "7 chỗ", vehicle: "7 chỗ", vehicleSeats: 7 }),
  product("car16", { name: "Đón sân bay", category: "TRANSPORT", unit: "VEHICLE_TRIP", serviceCode: "NB", optionLabel: "16 chỗ", vehicle: "16 chỗ", vehicleSeats: 16 }),
  product("car29", { name: "Đón sân bay", category: "TRANSPORT", unit: "VEHICLE_TRIP", serviceCode: "NB", optionLabel: "29 chỗ", vehicle: "29 chỗ", vehicleSeats: 29 }),
];
const prices = [
  price("room", 1_350_000), price("room", 2_100_000, { season: "TET", validFrom: "2027-02-03", validTo: "2027-02-12" }),
  price("join", 990_000, { minPax: 1, maxPax: 2 }), price("join", 850_000, { minPax: 3 }),
  price("usd", 100, { currency: "USD" }),
  price("car7", 500_000), price("car16", 650_000),
];
const cost = (startDate: string | undefined, usdRate = 25_500) => {
  const f = lineCoster({ productOf: (id) => products.find((x) => x.id === id), pricesOf: (id) => prices.filter((x) => x.productId === id), startDate, usdRate });
  return (l: Parameters<typeof f>[0], pax = 2) => f(l, pax)?.cost;
};
const L = (p: Partial<QuoteLine>): QuoteLine & { key: string } => ({ key: p.productId ?? "x", sort: 0, dayNo: 1, category: "HOTEL", name: "x", unit: "ROOM_NIGHT", unitCost: 0, quantity: 1, times: 1, ...p });
const room = L({ productId: "room", unitCost: 1_350_000, times: 2 });
const join = L({ productId: "join", category: "JOIN_TOUR", unit: "PAX", unitCost: 990_000, quantity: 2 });

describe("đổi ngày đến / số khách / tỷ giá → giá vốn theo chuyến mới", () => {
  it("dời sang Tết và quay lại: lấy đúng giá từng mùa", () => {
    const march = cost("2027-03-10"), tet = cost("2027-02-04");
    const out = repriceTrip([room], (l) => march(l), (l) => tet(l));
    expect(out[0].unitCost).toBe(2_100_000);
    expect(repriceTrip(out, (l) => tet(l), (l) => march(l))[0].unitCost).toBe(1_350_000);
  });
  it("2 → 3 khách: giá tour ghép theo khoảng khách; giá sửa tay giữ nguyên", () => {
    const of = cost("2027-03-10");
    const out = repriceTrip([join, { ...join, unitCost: 900_000, costManual: true }], (l) => of(l, 2), (l) => of(l, 3));
    expect(out.map((l) => l.unitCost)).toEqual([850_000, 900_000]);
  });
  it("đổi tỷ giá: khách sạn giá USD đổi theo, dòng VND đang chờ cập nhật giá không bị đụng", () => {
    const old = { ...room, unitCost: 1_200_000 };
    const out = repriceTrip([L({ productId: "usd", unitCost: 2_550_000 }), old], (l) => cost("2027-03-10")(l), (l) => cost("2027-03-10", 26_000)(l));
    expect(out.map((l) => l.unitCost)).toEqual([2_600_000, 1_200_000]);
  });
  it("chuyến mới chưa có giá → giữ giá cũ và báo", () => {
    const none = cost("2026-06-01");
    expect(repriceTrip([room], (l) => cost("2027-03-10")(l), (l) => none(l))[0]).toBe(room);
    expect(costDiffs([room], (l) => none(l)).noPrice).toEqual([room]);
  });
  it("dời ngày 1 dòng vào Tết: giá theo ngày mới, kể cả guide / vé (không chỉ khách sạn)", () => {
    const of = cost("2027-02-01"); // ngày 1–2 thường, ngày 3 Tết
    expect(repriceMoved([room], [{ ...room, dayNo: 3 }], of)[0].unitCost).toBe(2_100_000);
    // Hai đêm: 1 thường + 1 Tết → bình quân
    expect(repriceMoved([room], [{ ...room, dayNo: 2 }], of)[0].unitCost).toBe(1_725_000);
  });
  it("xe đã cộng % lễ: dời ra khỏi lễ về giá danh mục, dời sang ngày lễ khác cộng lại, giá sửa tay khác giữ nguyên", () => {
    const car = L({ productId: "car7", category: "TRANSPORT", unit: "VEHICLE_TRIP", unitCost: 500_000 });
    const held = { ...car, ...holidayPatch(car, 30) }, own = { ...car, unitCost: 600_000, costManual: true };
    expect(held.unitCost).toBe(650_000);
    const at = cost("2027-02-04"), out = (now?: number) => repriceTrip([held, own], (l) => at(l), (l) => at(l), { was: () => 30, now: () => now });
    expect(out().map((l) => [l.unitCost, l.costManual])).toEqual([[500_000, undefined], [600_000, true]]);
    expect(out(25).map((l) => l.unitCost)).toEqual([625_000, 600_000]);
    expect(out(30)[0]).toBe(held);
    // Dời ngày 1 (lễ) sang ngày 4 (thường) trong chương trình
    const pct = (l: Pick<QuoteLine, "dayNo">) => (l.dayNo === 1 ? 30 : undefined);
    expect(repriceMoved([held], [{ ...held, dayNo: 4 }], (l) => at(l), pct)[0]).toMatchObject({ unitCost: 500_000, costManual: undefined });
    expect(repriceMoved([own], [{ ...own, dayNo: 4 }], (l) => at(l), pct)[0].unitCost).toBe(600_000);
  });
  it("đoàn đang báo tăng khách, đổi xe: giữ % lễ đã cộng, bằng giá cỡ nhóm đó", () => {
    const groups = groupProducts(products), groupOf = (id: string) => groups.find((g) => g.options.some((o) => o.product.id === id));
    const of = cost("2027-02-04"), car = L({ productId: "car7", name: "Đón sân bay · 7 chỗ", category: "TRANSPORT", unit: "VEHICLE_TRIP", unitCost: 650_000, costManual: true });
    const [l] = swapVehicles([car], groupOf, 3, 4, (x, p) => of({ ...x, productId: p.id }, 4), undefined, (x) => of(x, 3));
    expect(l).toMatchObject({ productId: "car16", unitCost: 845_000, costManual: true });
    const [plain] = swapVehicles([{ ...car, unitCost: 500_000, costManual: undefined }], groupOf, 3, 4, (x, p) => of({ ...x, productId: p.id }, 4), undefined, (x) => of(x, 3));
    expect(plain).toMatchObject({ unitCost: 650_000, costManual: undefined });
  });
  it("tách giá cũ và giá sửa tay", () => {
    const of = cost("2027-03-10");
    const d = costDiffs([room, { ...room, unitCost: 1_000_000, costManual: true }, { ...room, unitCost: 1_100_000 }, L({ unitCost: 5 })], (l) => of(l));
    expect([d.stale.length, d.manual.length, d.noPrice.length]).toEqual([1, 1, 0]);
  });
});

describe("chuyến chưa có ngày đến", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("giá tạm theo hôm nay; chọn ngày thì tính lại, giá sửa tay giữ nguyên", () => {
    vi.useFakeTimers({ now: new Date("2027-03-10T05:00:00Z") });
    const today = cost(undefined), tet = cost("2027-02-04");
    expect(today(room)).toBe(1_350_000);
    const out = repriceTrip([room, { ...room, unitCost: 1_000_000, costManual: true }], (l) => today(l), (l) => tet(l));
    expect(out.map((l) => l.unitCost)).toEqual([2_100_000, 1_000_000]);
  });
});

describe("giá cỡ nhóm cùng mặt bằng với đoàn đang báo", () => {
  const q = { adults: 2, children: 0, rooms: 1, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_500 };
  const of = cost("2027-03-10");
  const groups = groupProducts(products), groupOf = (id: string) => groups.find((g) => g.options.some((o) => o.product.id === id));
  const car = L({ productId: "car7", category: "TRANSPORT", name: "Đón sân bay · 7 chỗ", unit: "VEHICLE_TRIP", unitCost: 500_000 });
  it("tính cho đúng số khách đang báo = giá đang báo, kể cả dòng sửa tay và dòng chưa cập nhật giá", () => {
    const lines = [{ ...room, unitCost: 1_000_000, costManual: true }, { ...join, unitCost: 700_000 }, car];
    const t = catalogTier(q, lines, 2, { repick: of, groupOf });
    expect(t).toMatchObject({ pricePerPaxUsd: quoteTotals(q, lines).pricePerPaxUsd, totalCost: quoteTotals(q, lines).totalCost });
  });
  it("sửa tay giá phòng: 4 khách giảm đúng 350.000 × 2 phòng × 2 đêm", () => {
    const base = catalogTier(q, [room, join, car], 4, { repick: of, groupOf }).totalCost;
    const hand = catalogTier(q, [{ ...room, unitCost: 1_000_000, costManual: true }, join, car], 4, { repick: of, groupOf }).totalCost;
    expect(base - hand).toBe(350_000 * 2 * 2);
    // Tính tay 4 khách: phòng 1.350.000 × 2 × 2 + ghép 850.000 × 4 + xe 16 chỗ 650.000
    expect(base).toBe(5_400_000 + 3_400_000 + 650_000);
  });
  it("xe đã cộng 30% dịp lễ: cỡ nhóm đi xe lớn hơn cũng có 30% đó", () => {
    expect(catalogTier(q, [{ ...car, unitCost: 650_000, costManual: true }], 4, { repick: of, groupOf }).totalCost).toBe(845_000);
  });
  it("cỡ nhóm cần xe chưa có giá → báo thiếu, không tính theo giá xe nhỏ", () => {
    const t = catalogTier(q, [car], 12, { repick: of, groupOf });
    expect(t.missing).toEqual(["Đón sân bay · 29 chỗ"]);
    expect(t.totalCost).toBe(0);
  });
  it("đổi loại xe chưa có giá ở màn soạn → 0 để báo thiếu; giá sửa tay của xe cũ không theo sang", () => {
    const [x] = swapVehicles([{ ...car, unitCost: 450_000, costManual: true }], groupOf, 2, 12, () => undefined);
    expect([x.productId, x.unitCost, x.costManual]).toEqual(["car29", 0, undefined]);
  });
  it("cảnh báo: lỗ, lãi thấp, đoàn đông đắt hơn, thiếu giá", () => {
    const calc = new Map([[4, catalogTier(q, [room, join, car], 4, { repick: of, groupOf })], [12, catalogTier(q, [car], 12, { repick: of, groupOf })]]);
    const w = tierWarnings({ pax: 2, landUsd: 100 }, [{ pax: 4, price: 90 }, { pax: 12, price: 0, auto: true }], calc, q.usdRate);
    expect(w).toHaveLength(2);
    expect(w[0]).toContain("LỖ");
    expect(w[1]).toContain("chưa có giá Đón sân bay · 29 chỗ");
    expect(tierWarnings({ pax: 2, landUsd: 294 }, [{ pax: 4, price: 320 }], new Map(), q.usdRate)).toEqual(["Nhóm 4 khách (USD 320) đắt hơn nhóm 2 khách (USD 294)"]);
    expect(tierWarnings({ pax: 2, landUsd: 294 }, [{ pax: 4, price: 250 }], new Map(), q.usdRate)).toEqual([]);
    // Đoàn có trẻ em giá riêng: không so với cỡ nhóm toàn người lớn, các cỡ nhóm vẫn so với nhau
    expect(tierWarnings({ pax: 3, landUsd: 0 }, [{ pax: 2, price: 301 }, { pax: 4, price: 291 }], new Map(), q.usdRate)).toEqual([]);
    expect(tierWarnings({ pax: 3, landUsd: 0 }, [{ pax: 2, price: 290 }, { pax: 4, price: 301 }], new Map(), q.usdRate)).toHaveLength(1);
  });
  it("tổng gửi khách không đổi khi thêm cỡ nhóm; chốt cỡ nhóm đúng giá / khách × số khách", () => {
    const seven = { ...q, adults: 7, rooms: 4 }, lines = [L({ unitCost: 1_000_000, quantity: 3.5, times: 5 }), L({ category: "FLIGHT", unit: "PAX", unitCost: 1_234_567, quantity: 7 })];
    const sub = (paxTiers: { pax: number; price: number }[]) => programPriceTable({ ...seven, paxTiers }, lines).at(-1)?.sub;
    const per = quoteTotals(seven, lines).pricePerPaxUsd;
    expect(sub([])).toBe(`${(per * 7).toLocaleString("en-US")} USD for 7 pax`);
    expect(sub([{ pax: 2, price: 300 }])).toBe(sub([]));
    const [t] = tierBookingPrices({ ...seven, usdRate: 25_437, paxTiers: [{ pax: 4, price: 256 }] }, { landTourVN: 0, landTourIntl: 0, airfare: 0 });
    expect(t.landTourVN / 25_437).toBe(256 * 4);
  });
});

describe("số phòng, cabin, % lãi theo số khách", () => {
  it("cabin đôi theo số phòng của đoàn, đủ cabin cho số khách", () => {
    const qty = (adults: number, rooms: number, singleGuests = 0) => {
      const c = autoCtx({ adults, children: 0, rooms, singleGuests }, 3, []);
      return [autoQty({ category: "CRUISE", unit: "PAX", perPax: 2 }, c).quantity, autoQty({ category: "HOTEL", unit: "ROOM_NIGHT" }, c).quantity];
    };
    expect(qty(2, 2)).toEqual([2, 2]);
    expect(qty(6, 4)).toEqual([4, 4]);
    expect(qty(5, 4, 2)).toEqual([3, 3]); // + 2 nửa cabin của khách phòng đơn = 4
    expect(qty(6, 2)).toEqual([3, 2]); // phòng gia đình 3 người, cabin vẫn 2 người
    expect(costCabins(3, 2)).toBe(1.5);
    const ops = opsServicesFromQuote([L({ category: "CRUISE", unit: "PAX", perPax: 2, quantity: 3, unitCost: 1 })], "2027-01-01", new Map(), new Map(), undefined, undefined, { beds: 5, rooms: 4, singles: 2 });
    expect(ops[0].quantity).toBe(4);
  });
  it("mọi cỡ đoàn 1–12: vốn tàu không thấp hơn số cabin thật", () => {
    for (let pax = 1; pax <= 12; pax++) for (let rooms = Math.ceil(pax / 2); rooms <= pax; rooms++) for (let singles = 0; singles <= Math.min(pax, 2 * rooms - pax); singles++) {
      const c = autoCtx({ adults: pax, children: 0, rooms, singleGuests: singles }, 3, []);
      const total = autoQty({ category: "CRUISE", unit: "PAX", perPax: 2 }, c).quantity + (c.singles ?? 0) / 2;
      const twin = rooms === Math.ceil(pax / 2);
      expect(total, `${pax} khách ${rooms} phòng ${singles} đơn`).toBeGreaterThanOrEqual(twin ? pax / 2 : rooms);
    }
  });
  it("đi 1 khách: không có phụ thu phòng đơn, không trừ nửa phòng", () => {
    const one = { adults: 1, children: 0, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000, singleSupplement: 1_000_000, singleGuests: 1 };
    expect(quoteTotals(one, [L({ unitCost: 1_000_000, times: 2 })]).totalCost).toBe(2_000_000);
  });
  it("khách ở phòng đơn chưa đặt mức phụ thu: vốn vẫn tính nửa phòng, tổng bán không cộng", () => {
    const three = { adults: 3, children: 0, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000, singleGuests: 1 };
    const t = quoteTotals(three, [L({ unitCost: 1_000_000, times: 2, quantity: 1.5 })]);
    expect([t.totalCost, t.singlePrice]).toEqual([4_000_000, 0]);
  });
  it("đổi số khách giữ phần sales thêm so với mức chuẩn", () => {
    const min = (n: number) => (n >= 10 ? 15 : 17);
    expect([shiftMargin(17, 2, 12, min), shiftMargin(20, 2, 12, min), shiftMargin(15, 12, 2, min)]).toEqual([15, 18, 17]);
    const of = (n: number) => ({ adults: n, children: 0 });
    expect([shiftRooms(1, of(2), of(5)), shiftRooms(3, of(4), of(6)), shiftRooms(2, of(6), of(9)), shiftRooms(0, of(2), of(4))]).toEqual([3, 4, 4, 0]);
  });
});

describe("nước, tips gắn 1 ngày", () => {
  it("đổi số ngày tour: chỉ dòng Cả tour đổi theo", () => {
    const c = (days: number) => ({ pax: 3, rooms: 2, days, guideDays: 0 });
    const water = { category: "WATER" as const, unit: "DAY" as const, quantity: 3 };
    expect(syncAuto([{ ...water, dayNo: null, times: 1 }, { ...water, dayNo: 1, times: 1 }], c(1), c(4)).map((l) => l.times)).toEqual([4, 1]);
  });
  it("dịch vụ đã có trong ngày / đã tính cả tour", () => {
    const ls = [L({ productId: "g", category: "GUIDE", unit: "DAY", dayNo: 2 }), L({ productId: "w", category: "WATER", unit: "DAY", dayNo: null }), L({ productId: "h", dayNo: 1, times: 2 })];
    expect([hasOnDay(ls, "g", 2, 4), hasOnDay(ls, "g", 3, 4), hasOnDay(ls, "w", 3, 4), hasOnDay(ls, "h", 2, 4), hasOnDay(ls, null, 2, 4)]).toEqual(["day", false, "whole", "day", false]);
  });
});
