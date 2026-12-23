import { describe, expect, it } from "vitest";
import { bookingPricesFromQuote, quoteTotals, toUsd, type QuoteLine } from "@/lib/domain/quote";
import { autoQty, costRooms, syncAuto } from "@/lib/domain/quote-auto";
import { programPriceRows } from "@/lib/domain/quote-price";
import { singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";

// Số liệu giả — chỉ để kiểm tra công thức giống Bảng tính giá trên sheet
const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q = { adults: 6, children: 0, marginLand: 20, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };
const land = [L({ unitCost: 10_000_000 })]; // bán 12.500.000 → 2.083.333,33 / khách

describe("làm tròn giá như sheet", () => {
  it("mọi báo giá làm tròn như sheet (bỏ kiểu lên 10.000đ, kể cả bản cũ ghi UP)", () => {
    const t = quoteTotals({ ...q, rounding: "UP" }, land);
    expect(t.pricePerPax).toBe(2_083_333);
    expect(t.totalPrice).toBe(12_500_000);
    expect(t.pricePerPaxUsd).toBe(83);
    expect(t.totalUsd).toBe(500);
  });
  it("SHEET: giá/khách = tổng ÷ khách, USD = ROUND, tổng USD = ROUND(tổng VND / tỉ giá)", () => {
    const t = quoteTotals({ ...q, rounding: "SHEET" }, land);
    expect(t.pricePerPax).toBe(2_083_333);
    expect(t.totalPrice).toBe(12_500_000);
    expect(t.pricePerPaxUsd).toBe(83);
    expect(t.totalUsd).toBe(500);
    expect(bookingPricesFromQuote({ ...q, rounding: "SHEET" }, land).total).toBe(12_500_000);
  });
  it("toUsd theo cách làm tròn", () => {
    expect(toUsd(2_510_000, 25_000)).toBe(100);
    expect(toUsd(2_510_000, 25_000, "SHEET")).toBe(100);
    expect(toUsd(100, 0)).toBe(0);
  });
  it("bảng giá gửi khách: tổng đoàn theo tổng USD của sheet", () => {
    const t = quoteTotals({ ...q, rounding: "SHEET" }, land);
    const rows = programPriceRows({ ...q, rounding: "SHEET", pricePerPaxUsd: t.pricePerPaxUsd }, land);
    expect(rows.at(-1)?.value).toBe("83 USD / person");
    expect(rows.at(-1)?.sub).toBe("500 USD for 6 pax");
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
  it("đi 1 khách hoặc sales tự đặt số phòng khác → đủ phòng", () => {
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
  it("giá bán theo cách làm tròn", () => {
    expect(singleSupplementSell(4_500_000, 20)).toBe(5_625_000);
    expect(singleSupplementSell(4_500_000, 20, "SHEET")).toBe(5_625_000);
  });
});
