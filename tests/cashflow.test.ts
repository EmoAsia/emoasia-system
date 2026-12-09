import { describe, expect, it } from "vitest";
import { agingBucket, cashflowWeeks, receivables } from "@/lib/domain/cashflow";

const today = "2026-11-30"; // thứ Hai
describe("công nợ & dòng tiền", () => {
  it("tuổi nợ", () => {
    expect(agingBucket(0)).toBe("CURRENT");
    expect(agingBucket(30)).toBe("D1_30");
    expect(agingBucket(45)).toBe("D31_60");
    expect(agingBucket(61)).toBe("D60P");
  });
  it("phải thu theo lịch; phần chưa lên lịch tính hạn ngày khởi hành", () => {
    const r = receivables({ id: "b", status: "RECEIVED", startDate: "2027-01-10" }, 100, 10, [
      { id: "d1", bookingId: "b", label: "Cọc", dueDate: "2026-11-10", amount: 30 },
      { id: "d2", bookingId: "b", label: "Còn lại", dueDate: "2027-01-10", amount: 50 },
    ], today);
    expect(r.map((x) => [x.label, x.amount, x.bucket])).toEqual([
      ["Cọc", 20, "D1_30"],
      ["Còn lại", 50, "CURRENT"],
      ["Chưa lên lịch", 20, "CURRENT"],
    ]);
    expect(receivables({ id: "b", status: "CANCELLED", startDate: today }, 100, 0, [], today)).toEqual([]);
  });
  it("dòng tiền theo tuần, quá hạn dồn tuần đầu", () => {
    const w = cashflowWeeks([{ dueDate: "2026-11-01", amount: 100 }, { dueDate: "2026-12-08", amount: 50 }], [{ dueDate: "2026-12-02", amount: 30 }], today, 3);
    expect(w.map((x) => [x.start, x.inflow, x.outflow, x.cumulative])).toEqual([
      ["2026-11-30", 100, 30, 70],
      ["2026-12-07", 50, 0, 120],
      ["2026-12-14", 0, 0, 120],
    ]);
  });
});
