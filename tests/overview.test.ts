import { describe, expect, it } from "vitest";
import { changePct, monthFigures, monthRows, requestFunnel, salesRowUsers, sourceRows } from "@/lib/domain/overview";
import { markCancelled } from "@/lib/domain/request-list";
import { monthPeriodKey, parseMonth, prevPeriod, shiftMonth } from "@/lib/domain/period";
import type { BookingFinance } from "@/lib/domain/finance";
import type { Booking } from "@/lib/domain/types";

const v = (b: object, price: number, profit: number, revenue = price) =>
  ({ booking: { status: "ACTIVE", opsStatus: "IN_PROGRESS", closedAt: "2026-10-01", endDate: "2026-12-20", ...b } as Booking, finance: { price, revenue, profit, cost: revenue - profit } as BookingFinance });

describe("overview", () => {
  it("monthFigures: chốt theo ngày chốt; tour kết thúc lấy đúng tập và số của Lãi tour (chưa gửi điều hành thì chưa tính, huỷ tính phí giữ lại vào tháng huỷ)", () => {
    const f = monthFigures([
      v({ closedAt: "2026-12-03", endDate: "2027-01-05" }, 100, 20),
      v({}, 50, 10),
      v({ opsStatus: "NOT_SENT" }, 70, 70),
      v({ opsStatus: "NOT_SENT", endDate: "2026-12-01" }, 30, 5), // đã về mà quên gửi: vẫn tính
      v({ status: "CANCELLED", closedAt: "2026-12-05", endDate: "2027-03-01", cancelledAt: "2026-12-10" }, 999, 7, 15),
      v({ opsStatus: "COMPLETED", closeSnapshot: { revenue: 40, cost: 30 } }, 40, 10),
    ], "2026-12", "2026-12-15");
    expect(f).toEqual({ closedCount: 1, revenueClosed: 100, endingCount: 4, revenueEnding: 50 + 30 + 15 + 40, profitEnding: 10 + 5 + 7 + 10, estimated: 3 });
  });

  it("requestFunnel: chỉ request nhận trong tháng, báo giá tính cả có báo giá đã gửi; booking huỷ không tính là chốt", () => {
    const reqs = [
      { id: "a", status: "NEW" as const, receivedAt: "2026-12-01" },
      { id: "b", status: "CONTACTED" as const, receivedAt: "2026-12-02" },
      { id: "c", status: "WON" as const, receivedAt: "2026-12-03" },
      { id: "d", status: "LOST" as const, receivedAt: "2026-12-04" },
      { id: "e", status: "WON" as const, receivedAt: "2026-11-30" },
      { id: "f", status: "WON" as const, receivedAt: "2026-12-05", bookingId: "x" },
    ];
    expect(requestFunnel(markCancelled(reqs, [{ id: "x", status: "CANCELLED" }]), "2026-12", new Set(["d"]))).toEqual({ received: 5, contacted: 4, quoted: 3, won: 1, lost: 1, cancelled: 1, open: 2, junk: 0, winRate: 20 });
  });

  it("requestFunnel: đang follow up mà chưa báo giá thì không tính Đã báo giá; trùng / spam bỏ khỏi mẫu số", () => {
    const r = (id: string, status: "FOLLOW_UP" | "LOST" | "WON", x: object = {}) => ({ id, status, receivedAt: "2026-12-01", ...x });
    const f = requestFunnel([r("a", "FOLLOW_UP"), r("b", "FOLLOW_UP", { quoteSentAt: "2026-12-02" }), r("c", "LOST", { lostCode: "JUNK" }), r("d", "WON"), r("e", "LOST", { lostCode: "PRICE" })], "2026-12");
    expect(f).toMatchObject({ received: 5, quoted: 2, junk: 1, lost: 2, winRate: 25 });
  });

  it("changePct + tháng", () => {
    expect(changePct(120, 100)).toBe(20);
    expect(changePct(5, 0)).toBeNull();
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(monthPeriodKey("2026-02")).toBe("custom:2026-02-01:2026-02-28");
  });
});

describe("tháng trên địa chỉ, kỳ trước", () => {
  it("gõ sai dạng hoặc tháng 13 thì về tháng này", () => {
    expect(["2026-02", "abc", "2026-1", "2026-13", undefined, ["2026-02"]].map((m) => parseMonth(m, "2026-12"))).toEqual(["2026-02", "2026-12", "2026-12", "2026-12", "2026-12", "2026-12"]);
  });
  it("tháng đang chạy so cùng số ngày, tháng đã qua so trọn tháng, tháng tương lai không so", () => {
    expect(prevPeriod("2026-12", "2026-12-25")).toEqual({ range: ["2026-11-01", "2026-11-25"], label: "1–25/11" });
    expect(prevPeriod("2026-12", "2026-12-31")).toEqual({ range: ["2026-11-01", "2026-11-30"], label: "T11" });
    expect(prevPeriod("2027-03", "2027-03-30")).toEqual({ range: ["2027-02-01", "2027-02-28"], label: "T2" });
    expect(prevPeriod("2027-01", "2027-02-03")).toEqual({ range: ["2026-12-01", "2026-12-31"], label: "T12" });
    expect(prevPeriod("2027-03", "2027-02-03")).toBeNull();
  });
});

describe("request theo nguồn", () => {
  it("cộng các nguồn bằng phễu; doanh thu chỉ của booking đã chốt không huỷ; không ghi nguồn là một dòng", () => {
    const r = (id: string, status: string, x: { source?: string; bookingId?: string; lostCode?: string; receivedAt?: string } = {}) => ({ id, status: status as "NEW", receivedAt: "2026-12-05", ...x });
    const reqs = markCancelled([
      r("a", "WON", { source: "Facebook", bookingId: "b1" }), r("b", "WON", { source: "Facebook", bookingId: "b2" }), r("c", "LOST", { source: "Facebook", lostCode: "JUNK" }),
      r("d", "QUOTED", { source: "Web" }), r("e", "NEW"), r("f", "NEW", { source: "Web", receivedAt: "2026-11-05" }),
    ], [{ id: "b1", status: "ACTIVE" }, { id: "b2", status: "CANCELLED" }]);
    const rows = sourceRows(reqs, "2026-12", new Set(), new Map([["b1", 100], ["b2", 999]]));
    expect(rows).toEqual([
      { source: "Facebook", received: 3, junk: 1, quoted: 2, won: 1, winRate: 50, revenue: 100 },
      { source: "Web", received: 1, junk: 0, quoted: 1, won: 0, winRate: 0, revenue: 0 },
      { source: "", received: 1, junk: 0, quoted: 0, won: 0, winRate: 0, revenue: 0 },
    ]);
    const f = requestFunnel(reqs, "2026-12");
    for (const k of ["received", "junk", "quoted", "won"] as const) expect(rows.reduce((t, x) => t + x[k], 0), k).toBe(f[k]);
  });
});

describe("doanh thu theo tháng về", () => {
  it("booking chưa gửi điều hành cộng vào doanh thu và ghi riêng, lãi đúng bằng Lãi tour; huỷ tính phí giữ lại vào tháng huỷ", () => {
    const pax = { adults: 2, children: 1 }, today = "2026-12-15";
    const views = [
      v({ ...pax, endDate: "2027-02-03" }, 100, 20), v({ ...pax, endDate: "2027-02-10", opsStatus: "NOT_SENT" }, 60, 60),
      v({ ...pax, status: "CANCELLED", cancelledAt: "2026-12-01", endDate: "2027-02-10" }, 500, 8, 8), v({ ...pax, status: "CANCELLED", cancelledAt: "2026-12-02" }, 500, 0, 0),
      v({ ...pax, endDate: "2028-01-01" }, 1, 1),
    ].map((x) => ({ ...x, finance: { ...x.finance, receivable: 10 } as BookingFinance }));
    const rows = monthRows(views, today), at = (m: string) => rows.find((r) => r.month === m)!;
    expect([rows.length, rows[0].month, rows[11].month]).toEqual([12, "2026-07", "2027-06"]);
    expect(at("2027-02")).toEqual({ month: "2027-02", tours: 2, pax: 6, revenue: 160, unsent: { n: 1, revenue: 60 }, profit: 20, receivable: 20 });
    expect(at("2027-02").profit).toBe(monthFigures(views, "2027-02", today).profitEnding);
    expect(at("2026-12")).toMatchObject({ tours: 1, pax: 0, revenue: 8, profit: 8, receivable: 0 });
    expect(at("2027-03").profit).toBeNull();
  });
});

describe("bảng theo sales", () => {
  it("người rời team Sales vẫn có dòng khi trong kỳ còn booking / request, không thì dòng Tổng thiếu", () => {
    const users = [{ id: "a", teams: ["SALES"] }, { id: "b", teams: [] }, { id: "c" }, { id: "d", teams: ["OPS"] }, { id: "e", teams: ["OPS"] }];
    expect(salesRowUsers(users, [{ salesId: "b", supportSalesId: "c" }], [{ salesId: "d" }, {}]).map((u) => u.id)).toEqual(["a", "b", "c", "d"]);
  });
});
