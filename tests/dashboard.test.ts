import { describe, expect, it } from "vitest";
import { bySales, mySalesFigures, opsFigures, overdueDues, salesFigures, type DashView } from "@/lib/domain/dashboard";

const v = (o: Partial<DashView["booking"]> & { price?: number; receivable?: number; paid?: number; pending?: number }): DashView => ({
  booking: { id: o.id ?? "b", status: o.status ?? "CONFIRMED", salesId: o.salesId ?? "s1", supportSalesId: undefined, opsStatus: o.opsStatus, closedAt: o.closedAt ?? "2026-12-03", startDate: o.startDate ?? "2027-01-10", endDate: o.endDate ?? "2027-01-15", cutOffDate: o.cutOffDate } as DashView["booking"],
  finance: { price: o.price ?? 100, receivable: o.receivable ?? 0, paid: o.paid ?? 0, pendingServices: o.pending ?? 0 },
});

describe("dashboard", () => {
  it("doanh thu tháng chỉ tính booking chốt trong tháng, bỏ booking huỷ, so tháng trước", () => {
    const f = salesFigures([v({ price: 100 }), v({ price: 50, closedAt: "2026-11-20" }), v({ price: 999, status: "CANCELLED" })], [], "2026-12");
    expect(f.revenue).toBe(100);
    expect(f.revenuePrev).toBe(50);
    expect(f.closed).toBe(1);
  });

  it("số của sales chỉ tính theo sales chính", () => {
    const views = [v({ salesId: "s1", price: 100 }), { ...v({ salesId: "s2", price: 70 }), booking: { ...v({ salesId: "s2" }).booking, supportSalesId: "s1" } as DashView["booking"] }];
    expect(mySalesFigures(views, [], "s1", "2026-12").revenue).toBe(100);
    expect(mySalesFigures(views, [], "s2", "2026-12").revenue).toBe(70);
  });

  it("tỷ lệ chốt theo request nhận trong tháng", () => {
    const reqs = [{ salesId: "s1", status: "WON", receivedAt: "2026-12-01" }, { salesId: "s1", status: "NEW", receivedAt: "2026-12-02" }, { salesId: "s1", status: "WON", receivedAt: "2026-11-02" }];
    const f = mySalesFigures([], reqs, "s1", "2026-12");
    expect(f.received).toBe(2);
    expect(f.won).toBe(1);
    expect(f.winRate).toBe(50);
    expect(mySalesFigures([], [], "s1", "2026-12").winRate).toBeNull();
  });

  it("bảng theo sales sắp theo doanh thu, bỏ người không có số", () => {
    const rows = bySales([v({ salesId: "a", price: 10 }), v({ salesId: "b", price: 30 })], [], ["a", "b", "c"], "2026-12");
    expect(rows.map((r) => r.salesId)).toEqual(["b", "a"]);
  });

  it("số điều hành", () => {
    const today = "2026-12-15";
    const f = opsFigures([
      v({ startDate: "2026-12-20", endDate: "2026-12-25", pending: 2 }),
      v({ startDate: "2027-02-01", endDate: "2027-02-05" }),
      v({ startDate: "2026-12-10", endDate: "2026-12-18", cutOffDate: "2026-12-01", pending: 1 }),
      v({ startDate: "2026-12-01", endDate: "2026-12-05", opsStatus: "IN_PROGRESS" }),
      v({ startDate: "2026-11-01", endDate: "2026-11-05", opsStatus: "COMPLETED" }),
    ], today);
    expect(f).toEqual({ departing: 1, departingPending: 2, running: 1, cutoffLate: 1, toComplete: 1 });
  });

  const M = 1_000_000;
  it("đợt thu quá hạn", () => {
    const views = [v({ id: "x", receivable: 80 * M, paid: 20 * M }), v({ id: "y", receivable: 50 * M })];
    const dues = [
      { id: "1", bookingId: "x", label: "Cọc", dueDate: "2026-12-01", amount: 50 * M },
      { id: "2", bookingId: "x", label: "Còn lại", dueDate: "2027-01-01", amount: 50 * M },
      { id: "3", bookingId: "y", label: "Cọc", dueDate: "2026-12-30", amount: 50 * M },
    ];
    expect(overdueDues(views, dues, "2026-12-15")).toEqual({ count: 1, amount: 30 * M });
  });

  it("đợt đã thu chỉ còn thiếu vài nghìn (làm tròn USD ↔ VND) không báo quá hạn; chưa thu đồng nào thì vẫn báo", () => {
    const due = (bookingId: string, amount: number) => ({ id: bookingId, bookingId, label: "Cọc", dueDate: "2026-08-01", amount });
    const views = [v({ id: "x", receivable: 4_000, paid: 9_996_000 }), v({ id: "y", receivable: 15_000, paid: 9_985_000 }), v({ id: "z", receivable: 5_000, paid: 0 })];
    expect(overdueDues(views, [due("x", 10 * M), due("y", 10 * M), due("z", 5_000)], "2026-12-15")).toEqual({ count: 2, amount: 20_000 });
  });
});
