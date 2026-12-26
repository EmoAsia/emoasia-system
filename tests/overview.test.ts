import { describe, expect, it } from "vitest";
import { changePct, monthFigures, requestFunnel, salesRowUsers } from "@/lib/domain/overview";
import { markCancelled } from "@/lib/domain/request-list";
import { monthPeriodKey, shiftMonth } from "@/lib/domain/period";

const v = (status: string, closedAt: string, month: string, price: number, profit: number) => ({
  booking: { status, closedAt },
  finance: { price, profit },
  commission: { month },
});

describe("overview", () => {
  it("monthFigures: chốt theo ngày chốt, kết thúc theo tháng hoa hồng, bỏ huỷ", () => {
    const f = monthFigures(
      [v("ACTIVE", "2026-12-03", "2027-01", 100, 20), v("ACTIVE", "2026-10-01", "2026-12", 50, 10), v("CANCELLED", "2026-12-05", "2026-12", 999, 99)],
      "2026-12",
    );
    expect(f).toEqual({ closedCount: 1, revenueClosed: 100, endingCount: 1, revenueEnding: 50, profitEnding: 10 });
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

describe("bảng theo sales", () => {
  it("người rời team Sales vẫn có dòng khi trong kỳ còn booking / request, không thì dòng Tổng thiếu", () => {
    const users = [{ id: "a", teams: ["SALES"] }, { id: "b", teams: [] }, { id: "c" }, { id: "d", teams: ["OPS"] }, { id: "e", teams: ["OPS"] }];
    expect(salesRowUsers(users, [{ salesId: "b", supportSalesId: "c" }], [{ salesId: "d" }, {}]).map((u) => u.id)).toEqual(["a", "b", "c", "d"]);
  });
});
