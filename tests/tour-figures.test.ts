import { describe, expect, it } from "vitest";
import { monthRows, monthsLabel, monthsRange, tourFigures, type FigureView } from "@/lib/domain/tour-figures";

const T = "2026-12-15";
/** `profit` null = chưa có chi phí */
const v = (b: object, price: number, profit: number | null, fin: object = {}, com = 0, support?: number): FigureView => ({
  booking: { status: "ACTIVE", salesId: "a", adults: 2, children: 1, startDate: "2026-12-01", endDate: "2026-12-10", closedAt: "2026-10-01", ...b },
  finance: { price, profit: profit ?? price, cost: profit === null ? 0 : price - profit, supplierPaid: 0, supplierDue: 0, receivable: 0, ...fin },
  commission: { noCost: profit === null || undefined, main: { userId: "a", rate: 0.1, amount: com }, support: support === undefined ? undefined : { userId: "b", rate: 0.05, amount: support } },
}) as unknown as FigureView;
const soon = { startDate: "2026-12-18", endDate: "2026-12-22" };
const views = [
  v({}, 1000, 300, { supplierDue: 50, receivable: 10 }, 30, 15),
  v({ ...soon, salesId: "b" }, 3000, 300, { supplierPaid: 700, receivable: 2000 }, 30),
  v({ ...soon, endDate: "2026-12-31" }, 6000, null, { supplierPaid: 100, receivable: 6000 }, 0, 0),
  v({ status: "CANCELLED" }, 999, 99), v({ holdUntil: "2026-12-18" }, 999, 99),
  v({ startDate: "2026-12-28", endDate: "2027-01-02" }, 500, 100, {}, 10),
];
const dec = { months: { endDate: ["2026-12"] } };

describe("bộ số doanh thu, lợi nhuận", () => {
  it("gồm tour chưa đi, bỏ huỷ và giữ chỗ; biên chia trên booking đã có chi phí, không lấy trung bình %", () => {
    expect(tourFigures(views, dec, T)).toEqual({ bookings: 3, pax: 9, revenue: 10000, upcoming: 2, estimated: 0, noCost: 1, gross: 600, marginPct: 15, commission: 75, net: 525, months: 1 });
  });
  it("biên ước tính: thay số cho tour chưa đi và booking chưa có chi phí, tour đã đi giữ số thật", () => {
    const f = tourFigures(views, { ...dec, marginPct: 20 }, T);
    expect([f.gross, f.marginPct, f.estimated, f.noCost]).toEqual([300 + 600 + 1200, 21, 2, 0]);
    expect(f.commission).toBeCloseTo(45 + 600 * 0.1 + 1200 * 0.15);
    expect(tourFigures([v({}, 1000, null)], { ...dec, marginPct: 20 }, T).gross).toBe(200);
    expect(tourFigures(views, { ...dec, marginPct: 0 }, T).gross).toBe(300);
  });
  it("chọn nhiều tháng, nhiều loại ngày (phải khớp hết), nhiều sales; chi phí nhân số tháng đã chọn", () => {
    const q = { months: { endDate: ["2026-12", "2027-01"] }, monthlyCost: 100 };
    expect(tourFigures(views, q, T)).toMatchObject({ bookings: 4, months: 2, net: 700 - 85 - 200 });
    expect(tourFigures(views, { ...q, deductCommission: false }, T).net).toBe(500);
    expect(tourFigures(views, { months: { startDate: ["2026-12"], endDate: ["2027-01"] } }, T).revenue).toBe(500);
    expect(tourFigures(views, { months: { closedAt: ["2026-10"] } }, T).bookings).toBe(4);
    expect(tourFigures(views, { ...dec, salesIds: ["b"] }, T).revenue).toBe(3000);
    expect(tourFigures(views, { ...dec, salesIds: ["a", "b"] }, T).bookings).toBe(3);
    expect(tourFigures([], dec, T)).toMatchObject({ bookings: 0, marginPct: null, net: 0 });
  });
  it("dự kiến theo tháng: còn chi = chi phí trừ đã trả; có biên ước tính thì theo giá bán trừ lợi nhuận", () => {
    const at = (o: object, m = "2026-12") => monthRows(views, T, o).find((r) => r.month === m)!;
    expect(monthRows(views, T).map((r) => r.month)).toHaveLength(12);
    expect(at({})).toEqual({ month: "2026-12", tours: 3, pax: 9, revenue: 10000, estimated: 0, noCost: 1, profit: 600, cashIn: 8010, cashOut: 50 + 2000 });
    expect(at({ marginPct: 20 })).toMatchObject({ estimated: 2, noCost: 0, profit: 2100, cashOut: 50 + (2400 - 700) + (4800 - 100) });
    expect(at({ by: "startDate" })).toMatchObject({ tours: 4 });
    expect(at({ by: "closedAt" }, "2026-10")).toMatchObject({ tours: 4, revenue: 10500 });
    expect(at({}, "2027-03").profit).toBeNull();
  });
  it("tháng viết gọn và khoảng ngày", () => {
    const y = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
    expect([monthsLabel(["2026-12"]), monthsLabel(["2026-12", "2026-10", "2026-11"]), monthsLabel(y), monthsLabel(["2026-12", "2027-01"]), monthsLabel(["2026-03", "2026-12"])]).toEqual(["12/2026", "10–12/2026", "năm 2026", "12/2026–01/2027", "03/2026, 12/2026"]);
    expect(monthsRange(["2027-02", "2027-01"])).toEqual(["2027-01-01", "2027-02-28"]);
    expect(monthsRange(["2027-03", "2027-01"])).toBeUndefined();
  });
});
