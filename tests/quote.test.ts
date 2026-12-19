import { describe, expect, it } from "vitest";
import { dayDate, defaultMargins, markupFromMargin, defaultQuantity, insertDay, quoteBadge, quoteTotals, removeDay, type QuoteLine } from "@/lib/domain/quote";

const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TRANSPORT", name: "x", unit: "VEHICLE_TRIP", unitCost: 0, quantity: 1, times: 1, ...p });
const q = { adults: 4, children: 0, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_000 };

describe("báo giá", () => {
  it("giá bán = vốn / (1 − %LN) theo nhóm, làm tròn giá/người", () => {
    const t = quoteTotals(q, [
      L({ unitCost: 3_200_000 }), // xe
      L({ category: "HOTEL", unit: "ROOM_NIGHT", unitCost: 1_350_000, quantity: 2, times: 3, dayNo: 1 }), // 8.1tr
      L({ category: "FLIGHT", unit: "PAX", unitCost: 2_000_000, quantity: 4 }), // 8tr
    ]);
    expect(t.cost).toEqual({ LAND: 11_300_000, FLIGHT: 8_000_000, OVERSEAS: 0 });
    // land 11.3tr / 0.83 = 13.614.457,8 ; vé 8tr / 0.92 = 8.695.652,2 ; tổng 22.310.110 / 4 = 5.577.527,5 → 5.577.528 (làm tròn như sheet)
    expect(t.pricePerPax).toBe(5_577_528);
    expect(t.totalPrice).toBe(22_310_110);
    expect(t.pricePerPaxUsd).toBe(223); // 5.577.527,5 / 25.000 = 223,1 → 223
    expect(t.profit).toBe(22_310_110 - 19_300_000);
    expect(t.byDay.get(1)).toBe(8_100_000);
  });
  it("cảnh báo margin thấp và dòng chưa có giá", () => {
    const t = quoteTotals({ ...q, marginLand: 10 }, [L({ unitCost: 1_000_000 }), L({ unitCost: 0 })], 17);
    expect(t.warnings).toHaveLength(2);
  });
  it("quy đổi % trên giá bán sang % cộng lời trên vốn", () => {
    expect(markupFromMargin(17)!.toFixed(2)).toBe("20.48");
    expect(markupFromMargin(13.04)!.toFixed(1)).toBe("15.0");
    expect(markupFromMargin(0)).toBe(0);
    expect(markupFromMargin(100)).toBeNull();
    // gõ 13,04% trên giá bán ra đúng giá của bảng tính cũ "vốn × 1,15"
    expect(Math.round(40_000_000 / (1 - 0.1304))).toBe(45_998_160);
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
  it("ngày tự tính theo ngày đến; chèn / bỏ ngày dồn số ngày và dịch vụ", () => {
    expect(dayDate("2027-01-30", 3)).toBe("2027-02-01");
    const days = [1, 2, 3].map((n) => ({ dayNo: n, title: `D${n}` }));
    const lines = [L({ dayNo: 1 }), L({ dayNo: 2, name: "d2" }), L({ dayNo: 3, name: "d3" }), L({ dayNo: null, name: "all" })];
    const r = removeDay(days, lines, 2);
    expect(r.days.map((d) => d.title)).toEqual(["D1", "D3"]);
    expect(r.days.map((d) => d.dayNo)).toEqual([1, 2]);
    expect(r.lines.map((l) => [l.name, l.dayNo])).toEqual([["x", 1], ["d3", 2], ["all", null]]);
    const i = insertDay(days, lines, 1);
    expect(i.days.map((d) => [d.dayNo, d.title])).toEqual([[1, "D1"], [2, undefined], [3, "D2"], [4, "D3"]]);
    expect(i.lines.find((l) => l.name === "d3")?.dayNo).toBe(4);
  });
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
