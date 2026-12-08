import { describe, expect, it } from "vitest";
import { bookingPricesFromQuote, quoteTotals, toUsd, type QuoteLine } from "@/lib/domain/quote";
import { autoQty } from "@/lib/domain/quote-auto";
import { bookingPricesFromManual, fmtMoney, manualTotals, programPriceRows } from "@/lib/domain/quote-price";
import { tierBookingPrices } from "@/lib/domain/quote-tiers";
import { singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";

// Số liệu giả — chỉ để kiểm tra công thức giống Bảng tính giá trên sheet
const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q = { adults: 6, children: 0, marginLand: 20, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };
const land = [L({ unitCost: 10_000_000 })]; // bán 12.500.000 → 2.083.333,33 / khách

describe("làm tròn giá như sheet", () => {
  it("UP (mặc định): lên 10.000đ, USD lên, tổng = giá/khách × số khách", () => {
    const t = quoteTotals(q, land);
    expect(t.pricePerPax).toBe(2_090_000);
    expect(t.totalPrice).toBe(12_540_000);
    expect(t.pricePerPaxUsd).toBe(84);
    expect(t.totalUsd).toBe(84 * 6);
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
    expect(toUsd(2_510_000, 25_000)).toBe(101);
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
    expect(singleSupplementSell(4_500_000, 20)).toBe(5_630_000);
    expect(singleSupplementSell(4_500_000, 20, "SHEET")).toBe(5_625_000);
  });
});

describe("giá tay bằng INR", () => {
  const mq = { adults: 2, children: 0, usdRate: 25_000, currency: "INR" as const, fxRate: 300 };
  const pl = [{ category: "LAND_VN" as const, price: 50_000, per: "PAX" as const, quantity: 2 }];
  it("quy VND theo tỉ giá INR của báo giá", () => {
    const t = manualTotals(mq, pl);
    expect(t.total).toBe(100_000);
    expect(t.totalPrice).toBe(30_000_000);
    expect(t.pricePerPax).toBe(15_000_000);
    expect(t.pricePerPaxUsd).toBe(600);
    expect(bookingPricesFromManual(mq, pl).landTourVN).toBe(30_000_000);
  });
  it("chưa có tỉ giá → 0 (server bắt nhập)", () => {
    expect(manualTotals({ ...mq, fxRate: undefined }, pl).totalPrice).toBe(0);
  });
  it("hiển thị INR; giá theo cỡ nhóm quy VND bằng tỉ giá INR", () => {
    expect(fmtMoney(1234.4, "INR")).toBe("1,234 INR");
    const tiers = tierBookingPrices(
      { ...mq, rooms: 1, marginLand: 0, marginFlight: 0, marginOverseas: 0, pricePerPaxUsd: 0, pricingMode: "MANUAL", paxTiers: [{ pax: 4, price: 40_000 }] },
      { landTourVN: 30_000_000, landTourIntl: 0, airfare: 0 },
    );
    expect(tiers[0].landTourVN).toBe(48_000_000);
  });
});
