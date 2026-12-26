import { describe, expect, it } from "vitest";
import { agingBucket, cashflowWeeks } from "@/lib/domain/cashflow";

const today = "2026-11-30"; // thứ Hai
describe("công nợ & dòng tiền", () => {
  it("tuổi nợ", () => {
    expect(agingBucket(0)).toBe("CURRENT");
    expect(agingBucket(30)).toBe("D1_30");
    expect(agingBucket(45)).toBe("D31_60");
    expect(agingBucket(61)).toBe("D60P");
  });
  it("dòng tiền theo tuần, quá hạn dồn tuần đầu", () => {
    const w = cashflowWeeks([{ dueDate: "2026-11-01", amount: 100 }, { dueDate: "2026-12-08", amount: 50 }], [{ dueDate: "2026-12-02", amount: 30 }], today, 3);
    expect(w.map((x) => [x.start, x.inflow, x.outflow, x.cumulative])).toEqual([
      ["2026-11-30", 100, 30, 70],
      ["2026-12-07", 50, 0, 120],
      ["2026-12-14", 0, 0, 120],
    ]);
    // Biết tiền đang có thì luỹ kế là số dư dự kiến
    expect(cashflowWeeks([], [{ dueDate: "2026-12-02", amount: 30 }], today, 2, 20).map((x) => x.cumulative)).toEqual([-10, -10]);
  });
});
