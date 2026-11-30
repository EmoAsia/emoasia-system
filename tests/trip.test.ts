import { describe, expect, it } from "vitest";
import { findCustomer, phoneKey } from "@/lib/domain/customer";
import { addDays } from "@/lib/domain/dates";
import { scheduleStatus, suggestSchedule } from "@/lib/domain/schedule";
import { nextStep, tripStage } from "@/lib/domain/trip";
import type { Booking, Lead } from "@/lib/domain/types";

const lead = (p: Partial<Lead> = {}): Lead => ({ id: "r", customerName: "A", receivedAt: "2026-11-01", status: "NEW", ...p });
const bk = (p: Partial<Booking> = {}): Booking => ({
  id: "b", code: "X", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2026-11-01",
  startDate: "2026-12-10", endDate: "2026-12-15", status: "RECEIVED", landTourVN: 0, landTourIntl: 0, airfare: 0,
  opsStatus: "NOT_SENT", ...p,
});

describe("giai đoạn chuyến đi", () => {
  const today = "2026-11-30";
  it("theo request khi chưa có booking", () => {
    expect(tripStage(lead(), undefined, today)).toBe("LEAD");
    expect(tripStage(lead({ status: "CONTACTED" }), undefined, today)).toBe("LEAD");
    expect(tripStage(lead({ status: "QUOTED" }), undefined, today)).toBe("QUOTE");
    expect(tripStage(lead({ status: "FOLLOW_UP" }), undefined, today)).toBe("QUOTE");
    expect(tripStage(lead({ status: "LOST" }), undefined, today)).toBe("LOST");
  });
  it("theo booking, điều hành và ngày đi", () => {
    expect(tripStage(lead(), bk(), today)).toBe("WON");
    expect(tripStage(lead(), bk({ opsStatus: "IN_PROGRESS" }), today)).toBe("OPS");
    expect(tripStage(lead(), bk({ startDate: "2026-11-28", endDate: "2026-12-02" }), today)).toBe("TRAVELING");
    expect(tripStage(lead(), bk({ startDate: "2026-11-20", endDate: "2026-11-29" }), today)).toBe("DONE");
    expect(tripStage(lead(), bk({ status: "CANCELLED" }), today)).toBe("CANCELLED");
  });
  it("bước tiếp theo", () => {
    expect(nextStep("WON").kind).toBe("send_to_ops");
    expect(nextStep("TRAVELING", { receivable: 1000 }).kind).toBe("payment");
    expect(nextStep("DONE").kind).toBe("review");
  });
});

describe("khách hàng", () => {
  it("chuẩn hoá SĐT", () => {
    expect(phoneKey("+63 917 123 3888")).toBe("171233888");
    expect(phoneKey("0917-123-3888")).toBe("171233888");
    expect(phoneKey("123")).toBeUndefined();
  });
  it("tìm trùng theo SĐT rồi email", () => {
    const cs = [
      { id: "1", name: "A", phone: "+63 917 123 3888" },
      { id: "2", name: "B", email: "b@x.com" },
    ];
    expect(findCustomer(cs, { phone: "0917 123 3888" })?.id).toBe("1");
    expect(findCustomer(cs, { email: " B@X.com " })?.id).toBe("2");
    expect(findCustomer(cs, { phone: "0999 999 999", email: "c@x.com" })).toBeUndefined();
  });
});

describe("lịch thanh toán", () => {
  const dues = [
    { id: "1", bookingId: "b", label: "Cọc", dueDate: "2026-11-05", amount: 30 },
    { id: "2", bookingId: "b", label: "Còn lại", dueDate: "2026-12-10", amount: 70 },
  ];
  it("phân bổ tiền đã thu theo hạn", () => {
    const s = scheduleStatus(dues, 50, "2026-11-30");
    expect(s[0]).toMatchObject({ state: "PAID", covered: 30 });
    expect(s[1]).toMatchObject({ state: "PARTIAL", covered: 20, remaining: 50 });
  });
  it("quá hạn / sắp đến hạn", () => {
    expect(scheduleStatus(dues, 0, "2026-11-30")[0].state).toBe("OVERDUE");
    expect(scheduleStatus(dues, 30, "2026-12-05")[1].state).toBe("DUE_SOON");
  });
  it("gợi ý lịch: cọc 30% land + 100% vé MB, còn lại ngày đến", () => {
    const s = suggestSchedule({ landTourVN: 40_000_000, landTourIntl: 0, airfare: 20_000_000, closedAt: "2026-11-30", startDate: "2026-12-20" }, 30, addDays);
    expect(s).toEqual([
      { label: "Cọc", dueDate: "2026-12-03", amount: 32_000_000 },
      { label: "Còn lại", dueDate: "2026-12-20", amount: 28_000_000 },
    ]);
  });
});
