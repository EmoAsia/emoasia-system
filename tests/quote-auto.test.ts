import { describe, expect, it } from "vitest";
import type { Product } from "../src/lib/domain/catalog";
import type { QuoteLine } from "../src/lib/domain/quote";
import {
  autoCtx, autoQty, defaultOption, groupProducts, guideCount, guideDays, hotelNightsWarning, staleLines, suggestedOption, swapVehicles, syncAuto, vehicleFor,
  type AutoCtx,
} from "../src/lib/domain/quote-auto";
import { catalogTier } from "../src/lib/domain/quote-tiers";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const P = (p: Partial<Product>): Product => ({ id: "p", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", active: true, ...p });
const ctx = (p: Partial<AutoCtx> = {}): AutoCtx => ({ pax: 4, rooms: 2, days: 5, guideDays: 0, ...p });

describe("xe & guide theo số khách (như sheet)", () => {
  it("loại xe và số xe", () => {
    expect([1, 3, 4, 9, 10, 17, 18, 28, 29, 40].map((n) => vehicleFor(n).seats)).toEqual([7, 7, 16, 16, 29, 29, 35, 35, 45, 45]);
    expect(vehicleFor(40).count).toBe(1);
    expect(vehicleFor(41)).toEqual({ seats: 35, count: 2 });
    expect(vehicleFor(60)).toEqual({ seats: 45, count: 2 });
    expect(vehicleFor(90)).toEqual({ seats: 45, count: 3 });
  });
  it("số guide", () => {
    expect([1, 40, 41, 89, 90].map(guideCount)).toEqual([1, 1, 2, 2, 3]);
  });
});

describe("autoQty", () => {
  it("theo nhóm / đơn vị", () => {
    expect(autoQty({ category: "TRANSPORT", unit: "VEHICLE_TRIP" }, ctx({ pax: 50 })).quantity).toBe(2);
    expect(autoQty({ category: "GUIDE", unit: "DAY" }, ctx({ pax: 95 })).quantity).toBe(3);
    expect(autoQty({ category: "JOIN_TOUR", unit: "PAX" }, ctx()).quantity).toBe(4);
    expect(autoQty({ category: "HOTEL", unit: "ROOM_NIGHT" }, ctx()).quantity).toBe(2);
    expect(autoQty({ category: "SURCHARGE", unit: "ITEM" }, ctx()).quantity).toBe(1);
  });
  it("nước = khách × ngày tour; tips = khách × ngày có guide", () => {
    expect(autoQty({ category: "WATER", unit: "DAY" }, ctx())).toEqual({ quantity: 4, times: 5 });
    expect(autoQty({ category: "TIPS", unit: "DAY" }, ctx({ guideDays: 3.5 }))).toEqual({ quantity: 4, times: 3.5 });
    expect(autoQty({ category: "TIPS", unit: "DAY" }, ctx({ guideDays: 0 })).times).toBe(5);
  });
  it("ngày guide: đón/tiễn ½, ngủ qua đêm / phụ thu 0", () => {
    const lines = [
      L({ category: "GUIDE", unit: "DAY", name: "HDV Tiếng Anh full day thường", times: 3 }),
      L({ category: "GUIDE", unit: "DAY", name: "HDV Tiếng Anh đón/tiễn bay", times: 2 }),
      L({ category: "GUIDE", unit: "DAY", name: "Ngủ qua đêm cho guide", times: 1 }),
      L({ category: "GUIDE", unit: "DAY", name: "Phụ thu Guide đưa đi ăn tối", times: 1 }),
    ];
    expect(guideDays(lines)).toBe(4);
    expect(autoCtx({ adults: 3, children: 1, rooms: 0 }, 0, lines)).toEqual({ pax: 4, rooms: 1, days: 1, guideDays: 4 });
  });
});

describe("syncAuto", () => {
  it("dòng đúng số tự tính cũ thì đổi, dòng sửa tay giữ nguyên", () => {
    const lines = [
      L({ category: "TICKET", unit: "TICKET", quantity: 4 }),
      L({ category: "TICKET", unit: "TICKET", quantity: 2 }), // sửa tay
      L({ category: "WATER", unit: "DAY", quantity: 4, times: 5 }),
      L({ category: "HOTEL", unit: "ROOM_NIGHT", quantity: 2, times: 3 }),
    ];
    const out = syncAuto(lines, ctx(), ctx({ pax: 6, rooms: 3, days: 7 }));
    expect(out.map((l) => [l.quantity, l.times])).toEqual([[6, 1], [2, 1], [6, 7], [3, 3]]);
  });
  it("không đổi gì → trả mảng cũ", () => {
    const lines = [L({ category: "TICKET", unit: "TICKET", quantity: 4 })];
    expect(syncAuto(lines, ctx(), ctx())).toBe(lines);
  });
});

describe("gộp lựa chọn", () => {
  const products = [
    P({ id: "a29", name: "Xe Ninh Bình", vehicle: "29 chỗ", region: "NORTH" }),
    P({ id: "a7", name: "Xe Ninh Bình", vehicle: "7 chỗ", region: "NORTH" }),
    P({ id: "aL", name: "Xe Ninh Bình", vehicle: "Limousine 9", region: "NORTH" }),
    P({ id: "a16", name: "Xe Ninh Bình", vehicle: "16 chỗ", region: "NORTH" }),
    P({ id: "c1", category: "CRUISE", unit: "PAX", name: "Tàu Mekong — 2 ngày 1 đêm" }),
    P({ id: "c2", category: "CRUISE", unit: "PAX", name: "Tàu Mekong — 3 ngày 2 đêm" }),
    P({ id: "x", name: "Xe Ninh Bình", vehicle: "7 chỗ", region: "CENTRAL" }),
    P({ id: "off", name: "Xe cũ", active: false }),
  ];
  const groups = groupProducts(products);
  it("cùng loại + miền + tên → 1 dịch vụ, xe xếp theo số chỗ", () => {
    expect(groups).toHaveLength(3);
    expect(groups[0].options.map((o) => o.label)).toEqual(["7 chỗ", "16 chỗ", "29 chỗ", "Limousine 9"]);
    expect(groups[1]).toMatchObject({ name: "Tàu Mekong", category: "CRUISE" });
    expect(groups[1].options.map((o) => o.label)).toEqual(["2 ngày 1 đêm", "3 ngày 2 đêm"]);
  });
  it("chọn xe theo số khách", () => {
    expect(defaultOption(groups[0], 6).product.id).toBe("a16");
    expect(suggestedOption(groups[0], 45)).toBeUndefined(); // không có 35 chỗ
    expect(defaultOption(groups[0], 45).product.id).toBe("a7");
    expect(defaultOption(groups[1], 6).product.id).toBe("c1");
  });
  it("đổi số khách → đổi loại xe nếu đang dùng loại gợi ý", () => {
    const byId = new Map(groups.flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
    const lines = [
      L({ productId: "a7", name: "Xe Ninh Bình · 7 chỗ", unitCost: 1 }),
      L({ productId: "aL", name: "Xe Ninh Bình · Limousine 9", unitCost: 5 }), // tự chọn limo → giữ
    ];
    const out = swapVehicles(lines, (id) => byId.get(id), 3, 8, (_l, p) => (p.id === "a16" ? 2 : undefined));
    expect(out[0]).toMatchObject({ productId: "a16", name: "Xe Ninh Bình · 16 chỗ", unitCost: 2 });
    expect(out[1]).toBe(lines[1]);
    expect(swapVehicles(lines, (id) => byId.get(id), 4, 8, () => 0)).toBe(lines);
  });
  it("giá theo cỡ nhóm cũng đổi số xe / loại xe", () => {
    const byId = new Map(groups.flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
    const q = { adults: 3, children: 0, rooms: 2, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };
    const r = catalogTier(q, [L({ productId: "a7", unitCost: 1_000_000 })], 8, {
      groupOf: (id) => byId.get(id),
      repick: (l) => (l.productId === "a16" ? 2_000_000 : undefined),
    });
    expect(r.totalCost).toBe(2_000_000);
  });
});

describe("kiểm tra", () => {
  it("tổng số đêm khách sạn = số ngày − 1", () => {
    expect(hotelNightsWarning([], 5)).toBeNull();
    const hotels = [L({ category: "HOTEL", unit: "ROOM_NIGHT", times: 2 }), L({ category: "HOTEL", unit: "ROOM_NIGHT", times: 2 })];
    expect(hotelNightsWarning(hotels, 5)).toBeNull();
    expect(hotelNightsWarning(hotels, 6)).toContain("cần 5 đêm");
  });
  it("đêm trên du thuyền / tàu ngủ đêm tính vào tổng số đêm", () => {
    const lines = [
      L({ category: "HOTEL", unit: "ROOM_NIGHT", times: 2 }),
      L({ category: "CRUISE", unit: "ROOM_NIGHT", times: 1 }),
      L({ category: "TRANSPORT", unit: "VEHICLE_TRIP", times: 3 }),
    ];
    expect(hotelNightsWarning(lines, 4)).toBeNull();
    expect(hotelNightsWarning(lines, 5)).toContain("khách sạn + du thuyền là 3");
    expect(hotelNightsWarning([L({ category: "CRUISE", unit: "ROOM_NIGHT", times: 1 })], 2)).toBeNull();
  });
  it("dòng lệch giá danh mục", () => {
    const lines = [L({ productId: "a", unitCost: 100 }), L({ productId: "b", unitCost: 100 }), L({ unitCost: 1 }), L({ productId: "c", unitCost: 5 })];
    const cur: Record<string, number> = { a: 100, b: 120 };
    expect(staleLines(lines, (l) => cur[l.productId!]).map((x) => [x.line.productId, x.catalog])).toEqual([["b", 120]]);
  });
});

describe("1 đơn vị / N khách", () => {
  it("số lượng = ceil(khách / N), đổi theo số khách; nước giữ số lần theo ngày", () => {
    expect(autoQty({ category: "TICKET", unit: "TICKET", perPax: 3 }, ctx({ pax: 7 })).quantity).toBe(3);
    expect(autoQty({ category: "WATER", unit: "DAY", perPax: 2 }, ctx({ pax: 5, days: 4 }))).toEqual({ quantity: 3, times: 4 });
    const lines = [L({ category: "TICKET", unit: "TICKET", perPax: 3, quantity: 2 })];
    expect(syncAuto(lines, ctx({ pax: 6 }), ctx({ pax: 10 }))[0].quantity).toBe(4);
  });
});
