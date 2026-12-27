import { describe, expect, it } from "vitest";
import { figurePeriod, tourFigures, type FigureView } from "@/lib/domain/tour-figures";

const T = "2026-12-15";
const v = (b: object, price: number, profit: number | null, com = 0, support?: number): FigureView => ({
  booking: { status: "ACTIVE", salesId: "a", adults: 2, children: 1, startDate: "2026-11-28", endDate: "2026-12-10", closedAt: "2026-10-01", ...b },
  finance: { price, profit: profit ?? price },
  commission: { noCost: profit === null || undefined, main: { userId: "a", rate: 0.1, amount: com }, support: support === undefined ? undefined : { userId: "b", rate: 0.05, amount: support } },
}) as unknown as FigureView;
const views = [
  v({}, 1000, 300, 30, 15),
  v({ endDate: "2026-12-20", salesId: "b" }, 3000, 300, 30),
  v({ endDate: "2026-12-31" }, 6000, null, 0, 0),
  v({ status: "CANCELLED" }, 999, 99, 9), v({ holdUntil: "2026-12-18" }, 999, 99, 9),
  v({ endDate: "2027-01-02" }, 500, 100, 10),
];
const dec = { range: figurePeriod("m", "2026-12").range, by: "endDate" as const };

describe("bộ số doanh thu, lợi nhuận", () => {
  it("gồm tour chưa đi, bỏ huỷ và giữ chỗ; biên chia trên booking đã có chi phí, không lấy trung bình %", () => {
    expect(tourFigures(views, dec, T)).toEqual({ bookings: 3, pax: 9, revenue: 10000, upcoming: 2, noCost: { n: 1, revenue: 6000 }, gross: 600, marginPct: 15, commission: 75, net: 525, months: 1 });
  });
  it("biên ước tính chỉ áp cho booking chưa có chi phí, hoa hồng của chúng theo tỷ lệ chính + hỗ trợ", () => {
    const f = tourFigures(views, { ...dec, marginPct: 20 }, T);
    expect([f.gross, f.marginPct, f.noCost.n]).toEqual([1800, 18, 1]);
    expect(f.commission).toBeCloseTo(75 + 1200 * 0.15);
  });
  it("chi phí ước tính nhân số tháng có booking; bỏ trừ hoa hồng; lọc sales chính; tính theo ngày khác", () => {
    const q = { ...dec, range: ["2026-12-01", "2027-02-28"] as [string, string], monthlyCost: 100 };
    expect(tourFigures(views, q, T)).toMatchObject({ months: 2, net: 700 - 85 - 200 });
    expect(tourFigures(views, { ...q, deductCommission: false }, T).net).toBe(500);
    expect(tourFigures(views, { ...dec, salesId: "b" }, T).revenue).toBe(3000);
    expect(tourFigures(views, { ...dec, by: "closedAt" }, T).bookings).toBe(0);
    expect(tourFigures([], dec, T)).toMatchObject({ bookings: 0, marginPct: null, net: 0 });
  });
  it("kỳ: tháng, quý, năm, tuỳ chọn", () => {
    expect(figurePeriod("m", "2026-01")).toEqual({ range: ["2026-01-01", "2026-01-31"], label: "Tháng 01/2026", prev: { range: ["2025-12-01", "2025-12-31"], label: "T12" } });
    expect(figurePeriod("q", "2026-02")).toEqual({ range: ["2026-01-01", "2026-03-31"], label: "Quý 1/2026", prev: { range: ["2025-10-01", "2025-12-31"], label: "Q4" } });
    expect(figurePeriod("y", "2026-05").range).toEqual(["2026-01-01", "2026-12-31"]);
    expect(figurePeriod("c", "2026-02", "2026-05-09", "2026-03-01").range).toEqual(["2026-03-01", "2026-05-09"]);
    expect(figurePeriod("c", "2026-02", "abc", undefined).range).toEqual(["2026-02-01", "2026-02-28"]);
  });
});
