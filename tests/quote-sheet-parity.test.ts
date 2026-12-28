import { describe, expect, it } from "vitest";
import { bookingPricesFromQuote, lineAmount, quoteTotals, toUsd, type QuoteLine } from "@/lib/domain/quote";
import { autoCtx, autoQty, costRooms, guestsPerUnit, syncAuto } from "@/lib/domain/quote-auto";
import { programPriceRows } from "@/lib/domain/quote-price";
import { singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";

// Số liệu giả — chỉ để kiểm tra công thức giống Bảng tính giá trên sheet
const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q = { adults: 6, children: 0, marginLand: 20, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };
const land = [L({ unitCost: 10_000_000 })]; // bán 12.500.000 → 2.083.333,33 / khách

describe("làm tròn giá", () => {
  it("USD: giá / khách = ROUND như sheet; mọi tổng = giá / khách đã làm tròn × số khách", () => {
    const t = quoteTotals(q, land);
    expect(t.pricePerPaxUsd).toBe(83);
    expect(t).toMatchObject({ clientTotal: 498, totalUsd: 498, totalPrice: 498 * 25_000, pricePerPax: 83 * 25_000 });
    expect(bookingPricesFromQuote(q, land).total).toBe(498 * 25_000);
    const row = programPriceRows(q, land).at(-1);
    expect([row?.value, row?.sub]).toEqual(["83 USD / person", "498 USD for 6 pax"]);
  });
  it("VND: làm tròn đến đồng", () => {
    const t = quoteTotals({ ...q, currency: "VND" }, land);
    expect(t).toMatchObject({ pricePerPax: 2_083_333, totalPrice: 2_083_333 * 6, pricePerPaxUsd: 83 });
  });
  it("chưa có tỷ giá: tính VND, không chia cho 0", () => expect(quoteTotals({ ...q, usdRate: 0 }, land)).toMatchObject({ pricePerPax: 2_083_333, pricePerPaxUsd: 0 }));
  it("toUsd", () => {
    expect(toUsd(2_510_000, 25_000)).toBe(100);
    expect(toUsd(100, 0)).toBe(0);
  });
});

describe("số lượng tự tính: vé xe / tàu theo khách", () => {
  const ctx = { pax: 6, rooms: 3, days: 5, guideDays: 0 };
  it("xe giường nằm tính theo khách → số khách; xe riêng → số xe", () => {
    expect(autoQty({ category: "TRANSPORT", unit: "PAX" }, ctx).quantity).toBe(6);
    expect(autoQty({ category: "TRANSPORT", unit: "TICKET" }, ctx).quantity).toBe(6);
    expect(autoQty({ category: "TRANSPORT", unit: "VEHICLE_TRIP" }, ctx).quantity).toBe(1);
  });
});

describe("đoàn lẻ khách như sheet", () => {
  const ctx = { pax: 3, rooms: 2, days: 5, guideDays: 0 };
  it("phòng: 3 khách / 2 phòng tính 1,5 phòng (giá/2 × số khách)", () => {
    expect(autoQty({ category: "HOTEL", unit: "ROOM_NIGHT" }, ctx).quantity).toBe(1.5);
    expect(costRooms(4, 2)).toBe(2);
  });
  it("đi 1 khách, hoặc thêm phòng vì trẻ ngủ chung → đủ phòng", () => {
    expect(costRooms(1, 1)).toBe(1);
    expect(costRooms(3, 3)).toBe(3);
    expect(costRooms(5, 2)).toBe(2);
  });
  it("thuyền 2 khách / chiếc làm tròn lên, đổi số khách thì đổi theo", () => {
    const boat = { category: "TICKET" as const, unit: "ITEM" as const, perPax: 2 };
    expect(autoQty(boat, ctx).quantity).toBe(2);
    const out = syncAuto([{ ...boat, quantity: 2, times: 1 }], ctx, { ...ctx, pax: 5, rooms: 3 });
    expect(out[0].quantity).toBe(3);
  });
});

describe("khách sạn theo đầu người như sheet: giá phòng ÷ 2 × số đêm × số khách", () => {
  const room = { category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, name: "x", unitCost: 1_020_000, times: 4 };
  const at = (adults: number, singleGuests = 0) => {
    const c = autoCtx({ adults, children: 0, singleGuests }, 5, []), quantity = autoQty(room, c).quantity;
    return { cost: lineAmount({ ...room, quantity }), guests: quantity * guestsPerUnit(room, c) };
  };
  it("mọi cỡ đoàn 2–30, có hay không có khách ở phòng đơn", () => {
    for (let n = 2; n <= 30; n++) for (const singles of [0, 1, 2]) expect(at(n, singles)).toEqual({ cost: (1_020_000 / 2) * 4 * n, guests: n });
  });
  it("đi 1 khách: đủ phòng (sheet cộng nửa còn lại ở ô Giá khách single)", () => expect(at(1)).toEqual({ cost: 1_020_000 * 4, guests: 1 }));
  it("chỉ phòng / cabin đôi hiện theo khách; xe, vé, tàu giá theo khách giữ nguyên", () => {
    const c = { pax: 4 };
    expect(guestsPerUnit({ category: "CRUISE", unit: "PAX", perPax: 2 }, c)).toBe(2);
    expect(guestsPerUnit({ category: "CRUISE", unit: "PAX" }, c)).toBe(1);
    expect(guestsPerUnit({ category: "TRANSPORT", unit: "VEHICLE_TRIP" }, c)).toBe(1);
  });
});

describe("phụ thu phòng đơn gồm du thuyền", () => {
  const lines = [
    L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_000_000, times: 2 }), // 1.000.000
    L({ category: "CRUISE", unit: "ROOM_NIGHT", unitCost: 3_000_000, times: 1 }), // 1.500.000
    L({ category: "CRUISE", unit: "PAX", unitCost: 2_000_000, times: 1 }), // giá / khách cabin đôi → 2.000.000
    L({ category: "TICKET", unit: "TICKET", unitCost: 500_000 }),
  ];
  it("giá vốn = phòng ÷ 2 × đêm; du thuyền theo khách = 1 suất", () => {
    expect(singleSupplementCost(lines)).toBe(4_500_000);
  });
  it("giá bán cộng % lãi land", () => expect(singleSupplementSell(4_500_000, 20)).toBe(5_625_000));
});
