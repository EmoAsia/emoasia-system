import { describe, expect, it } from "vitest";
import { coverage, nightsInName, setRowDays, sleepNights, tripNights, type GridRow } from "@/lib/domain/tick-grid";
import type { QuoteLine } from "@/lib/domain/quote";

type L = Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "productId" | "sort"> & { key: string };
const cabin = (name: string, dayNo: number | null, o: Partial<L> = {}): L => ({ key: `${name}${dayNo}`, category: "CRUISE", unit: "PAX", name, dayNo, times: 1, sort: 0, productId: "c", ...o }) as L;
const row = (l: L) => ({ key: "r", lines: [l], days: l.dayNo ? [l.dayNo] : [], whole: !l.dayNo }) as unknown as GridRow<L>;
const days = (name: string, ds: number[]) => setRowDays(row(cabin(name, ds[0])), ds, false, (d) => cabin(name, d)).map((l) => l.dayNo);

describe("du thuyền giá trọn chuyến", () => {
  it("đọc số đêm trong tên", () => {
    expect(["Junior Suite – 3N2Đ", "Suite 2N1Đ – Single", "2 ngày 1 đêm", "Cabin 4D3N", "Deluxe", "Suite 120N", "Tàu 2N1Đ — Suite 3N2Đ", "Suite 3N2D", "Suite 2 đêm", "3 days 2 nights"].map(nightsInName)).toEqual([2, 1, 1, 3, undefined, undefined, 2, 2, 2, 2])
    expect(tripNights({ category: "CRUISE", unit: "PAX", name: "Du thuyền ăn tối sông Sài Gòn" })).toBe(0);
    expect(tripNights({ category: "CRUISE", unit: "PAX", name: "Deluxe" })).toBe(1);
    expect(tripNights({ category: "CRUISE", unit: "ROOM_NIGHT", name: "Deluxe 3N2Đ" })).toBe(0);
    expect(tripNights({ category: "HOTEL", unit: "ROOM_NIGHT", name: "Deluxe 3N2Đ" })).toBe(0);
  });
  it("chọn mọi ngày trên tàu vẫn là một chuyến; cách xa nhau là hai chuyến", () => {
    expect(days("Suite – 3N2Đ", [3, 4])).toEqual([3]);
    expect(days("Suite – 3N2Đ", [3, 4, 5])).toEqual([3]);
    expect(days("Suite – 2N1Đ", [3, 4])).toEqual([3]);
    expect(days("Suite – 2N1Đ", [2, 6])).toEqual([2, 6]);
  });
  it("dịch vụ theo ngày khác không bị gộp", () => {
    const g = cabin("Guide", 1, { category: "GUIDE", unit: "DAY" });
    expect(setRowDays(row(g), [1, 2, 3], false, (d) => ({ ...g, key: `g${d}`, dayNo: d }))).toHaveLength(3);
  });
  it("đêm ngủ trên tàu không còn bị báo thiếu khách sạn", () => {
    const prog = [1, 2, 3, 4, 5].map((dayNo) => ({ dayNo, cityId: dayNo === 2 || dayNo === 3 ? "ha-long" : "ha-noi", meals: "B" }));
    const l = cabin("Suite – 3N2Đ", 2);
    expect(sleepNights(l, 5)).toEqual([2, 3]);
    expect(coverage(prog as never, [l]).hotel.slice(0, 5)).toEqual(["gap", "inc", "inc", "gap", "none"]);
    expect(coverage(prog as never, []).hotel.slice(0, 5)).toEqual(["gap", "gap", "gap", "gap", "none"]);
  });
});
