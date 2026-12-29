import { describe, expect, it } from "vitest";
import { marginFromMarkup } from "@/lib/domain/finance";
import { dayDate, defaultMargins, defaultQuantity, marginForPrice, markupPct, quoteBadge, quoteTotals, type QuoteLine } from "@/lib/domain/quote";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q = { adults: 4, children: 0, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };

describe("báo giá", () => {
  it("giá bán = vốn × (1 + % lãi) theo nhóm như sheet, làm tròn giá/người", () => {
    const t = quoteTotals(q, [
      L({ unitCost: 3_200_000 }), // xe
      L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_350_000, quantity: 2, times: 3, dayNo: 1 }), // 8.1tr
      L({ category: "FLIGHT", unit: "PAX", unitCost: 2_000_000, quantity: 4 }), // 8tr
    ]);
    expect(t.cost).toEqual({ LAND: 11_300_000, FLIGHT: 8_000_000, OVERSEAS: 0 });
    // land 11.3tr × 1,17 = 13.221.000 ; vé 8tr × 1,08 = 8.640.000 ; tổng 21.861.000 / 4 = 5.465.250 → / 25.000 = 218,6 → 219 USD
    expect(t.pricePerPaxUsd).toBe(219);
    expect(t.totalUsd).toBe(219 * 4);
    expect(t.pricePerPax).toBe(219 * 25_000);
    expect(t.totalPrice).toBe(219 * 4 * 25_000);
    expect(t.profit).toBe(21_900_000 - 19_300_000);
    expect(t.byDay.get(1)).toBe(8_100_000);
  });
  it("cảnh báo margin thấp và dòng chưa có giá", () => {
    const t = quoteTotals({ ...q, marginLand: 10 }, [L({ unitCost: 1_000_000 }), L({ unitCost: 0 })], 17);
    expect(t.warnings).toHaveLength(2);
  });
  it("% trên vốn ↔ % trên giá bán; giữ giá đã thoả thuận kể cả lãi hơn gấp đôi vốn", () => {
    expect([17, 15, 100, 0].map((m) => Math.round(marginFromMarkup(m) * 100) / 100)).toEqual([14.53, 13.04, 50, 0]);
    const lines = [L({ unitCost: 10_000_000 })];
    for (const usd of [100, 117, 150, 230]) {
      const m = marginForPrice(q, lines, usd)!;
      expect(quoteTotals({ ...q, marginLand: m }, lines).per.total).toBe(usd);
    }
    expect(marginForPrice(q, lines, 99)).toBeUndefined(); // dưới vốn
    expect(markupPct(quoteTotals({ ...q, currency: "VND" }, lines))).toBeCloseTo(17);
  });
  it("mặc định theo số khách", () => {
    const s = { minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12 };
    expect(defaultMargins(4, s).marginLand).toBe(17);
    expect(defaultMargins(12, s).marginLand).toBe(15);
    expect(defaultMargins(25, s).marginLand).toBe(12);
    expect(defaultQuantity("PAX", { adults: 3, children: 1, rooms: 2 })).toBe(4);
    expect(defaultQuantity("ROOM_NIGHT", { adults: 3, children: 1, rooms: 2 })).toBe(2);
    expect(defaultQuantity("VEHICLE_TRIP", { adults: 3, children: 1, rooms: 2 })).toBe(1);
  });
  it("ngày tự tính theo ngày đến", () => expect(dayDate("2027-01-30", 3)).toBe("2027-02-01"));
});

describe("nhãn báo giá trên danh sách", () => {
  const q = (revision: number, status: "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED", extra: Record<string, unknown> = {}) => ({ id: `q${revision}`, revision, status, ...extra });
  it("chưa có / chỉ có bản không dùng", () => {
    expect(quoteBadge([])).toBeNull();
    expect(quoteBadge([q(1, "DECLINED")])).toBeNull();
  });
  it("nháp", () => expect(quoteBadge([q(1, "DRAFT")])).toMatchObject({ state: "DRAFT", label: "RV1 · nháp" }));
  it("đã gửi có link, khách chưa mở", () => expect(quoteBadge([q(1, "SENT", { shareToken: "x" })])).toMatchObject({ state: "SENT", tone: "amber" }));
  it("khách đã xem + đang soạn RV2 → mở bản nháp", () =>
    expect(quoteBadge([q(1, "SENT", { shareToken: "x", viewCount: 3 }), q(2, "DRAFT")])).toEqual({ quoteId: "q2", state: "VIEWED", label: "RV1 · khách xem 3 lần · đang soạn RV2", tone: "blue" }));
  it("khách đã xác nhận ưu tiên hơn bản mới hơn", () =>
    expect(quoteBadge([q(1, "ACCEPTED"), q(2, "DRAFT")])).toMatchObject({ quoteId: "q1", state: "ACCEPTED" }));
});
