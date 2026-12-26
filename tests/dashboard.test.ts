import { describe, expect, it } from "vitest";
import { bySales, mySalesFigures, opsFigures, overdueDues, salesFigures, type DashView } from "@/lib/domain/dashboard";

const v = (o: Partial<DashView["booking"]> & { price?: number; receivable?: number; overdue?: number; paid?: number; pending?: number }): DashView => ({
  booking: { id: o.id ?? "b", status: o.status ?? "ACTIVE", salesId: o.salesId ?? "s1", supportSalesId: undefined, opsStatus: o.opsStatus, opsOwnerId: o.opsOwnerId, closedAt: o.closedAt ?? "2026-12-03", startDate: o.startDate ?? "2027-01-10", endDate: o.endDate ?? "2027-01-15", cutOffDate: o.cutOffDate } as DashView["booking"],
  finance: { price: o.price ?? 100, receivable: o.receivable ?? 0, overdue: o.overdue ?? 0, paid: o.paid ?? 0, pendingServices: o.pending ?? 0 },
});

describe("dashboard", () => {
  it("doanh thu tháng chỉ tính booking chốt trong tháng, bỏ booking huỷ, so tháng trước", () => {
    const f = salesFigures([v({ price: 100 }), v({ price: 50, closedAt: "2026-11-20" }), v({ price: 999, status: "CANCELLED" })], [], "2026-12", "2026-12-31");
    expect(f.revenue).toBe(100);
    expect(f.prev).toEqual({ revenue: 50, label: "T11" });
    expect(f.closed).toBe(1);
  });

  it("số của sales chỉ tính theo sales chính", () => {
    const views = [v({ salesId: "s1", price: 100 }), { ...v({ salesId: "s2", price: 70 }), booking: { ...v({ salesId: "s2" }).booking, supportSalesId: "s1" } as DashView["booking"] }];
    expect(mySalesFigures(views, [], "s1", "2026-12", "2026-12-31").revenue).toBe(100);
    expect(mySalesFigures(views, [], "s2", "2026-12", "2026-12-31").revenue).toBe(70);
  });

  it("tỷ lệ chốt theo request nhận trong tháng", () => {
    const reqs = [{ salesId: "s1", status: "WON", receivedAt: "2026-12-01" }, { salesId: "s1", status: "NEW", receivedAt: "2026-12-02" }, { salesId: "s1", status: "WON", receivedAt: "2026-11-02" }];
    const f = mySalesFigures([], reqs, "s1", "2026-12", "2026-12-31");
    expect(f.received).toBe(2);
    expect(f.won).toBe(1);
    expect(f.winRate).toBe(50);
    expect(mySalesFigures([], [], "s1", "2026-12", "2026-12-31").winRate).toBeNull();
  });

  it("tháng đang chạy so tới cùng ngày tháng trước, không so với trọn tháng", () => {
    const daily = (m: string) => Array.from({ length: 30 }, (_, i) => v({ price: 10, closedAt: `${m}-${String(i + 1).padStart(2, "0")}` }));
    const f = salesFigures([...daily("2026-11"), ...daily("2026-12").slice(0, 3)], [], "2026-12", "2026-12-03");
    expect([f.revenue, f.prev]).toEqual([30, { revenue: 30, label: "1–3/11" }]);
    expect(salesFigures([], [], "2027-01", "2026-12-03").prev).toBeNull();
  });

  it("bảng theo sales: doanh thu giảm dần, bỏ người không có số, chưa chia sales ở cuối; cộng các dòng = số cả công ty", () => {
    const views = [v({ salesId: "a", price: 10 }), v({ salesId: "b", price: 30, receivable: 5 }), v({ salesId: "c", price: 7, closedAt: "2026-01-01" })];
    const reqs = [{ salesId: "a", status: "WON", receivedAt: "2026-12-01" }, { status: "NEW", receivedAt: "2026-12-02" }, { salesId: "nghi", status: "NEW", receivedAt: "2026-12-02" }];
    const rows = bySales(views, reqs, "2026-12", "2026-12-31"), all = salesFigures(views, reqs, "2026-12", "2026-12-31");
    expect(rows.map((r) => r.salesId)).toEqual(["b", "a", "nghi", ""]);
    for (const k of ["revenue", "received", "closed", "receivable", "won"] as const) expect(rows.reduce((t, r) => t + r[k], 0), k).toBe(all[k]);
  });

  it("số điều hành: hết ngày về mới là đã về; dịch vụ của booking chưa gửi không phải việc của điều hành", () => {
    const today = "2026-12-15", op = { opsStatus: "IN_PROGRESS", opsOwnerId: "o" };
    const f = opsFigures([
      v({ ...op, startDate: "2026-12-20", endDate: "2026-12-25", pending: 2 }),
      v({ ...op, startDate: "2027-02-01", endDate: "2027-02-05" }),
      v({ ...op, startDate: "2026-12-10", endDate: "2026-12-18", cutOffDate: "2026-12-01", pending: 1 }),
      v({ ...op, startDate: "2026-12-15", endDate: "2026-12-15", cutOffDate: "2026-12-10", pending: 1 }), // tour 1 ngày hôm nay
      v({ ...op, startDate: "2026-12-01", endDate: "2026-12-14" }),
      v({ ...op, startDate: "2026-11-01", endDate: "2026-11-05", opsStatus: "COMPLETED" }),
      v({ startDate: "2026-12-17", endDate: "2026-12-19", opsStatus: "NOT_SENT", cutOffDate: "2026-12-01", pending: 3 }),
      v({ startDate: "2027-02-17", endDate: "2027-02-19", opsStatus: "NOT_SENT", pending: 3 }),
      v({ startDate: "2027-02-17", endDate: "2027-02-19", opsStatus: "IN_PROGRESS" }),
    ], today);
    expect(f).toEqual({ departing: 3, departingPending: 3, running: 2, cutoffLate: 2, toComplete: 1, unassigned: 1, notSentSoon: 1 });
  });

  it("khách nợ quá hạn: đếm booking, cộng phần quá hạn, bỏ booking huỷ", () => {
    expect(overdueDues([v({ overdue: 30 }), v({ overdue: 20 }), v({ receivable: 50 }), v({ overdue: 99, status: "CANCELLED" })])).toEqual({ count: 2, amount: 50 });
  });
});
