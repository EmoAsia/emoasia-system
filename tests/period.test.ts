import { describe, expect, it } from "vitest";
import { inPeriod, periodCounts, periodRange } from "@/lib/domain/period";

describe("periodRange", () => {
  const today = "2026-12-10";
  it("khoảng nhanh", () => {
    expect(periodRange("today", today)).toEqual(["2026-12-10", "2026-12-10"]);
    expect(periodRange("7d", today)).toEqual(["2026-12-04", "2026-12-10"]);
    expect(periodRange("7d", today, "future")).toEqual(["2026-12-10", "2026-12-16"]);
    expect(periodRange("month", today)).toEqual(["2026-12-01", "2026-12-31"]);
    expect(periodRange("prevMonth", today)).toEqual(["2026-11-01", "2026-11-30"]);
    expect(periodRange("nextMonth", today)).toEqual(["2027-01-01", "2027-01-31"]);
    expect(periodRange("prevMonth", "2026-03-15")).toEqual(["2026-02-01", "2026-02-28"]);
  });
  it("tuỳ chọn", () => {
    expect(periodRange("custom:2026-12-01:2026-12-05", today)).toEqual(["2026-12-01", "2026-12-05"]);
    expect(periodRange("custom:2026-12-01:", today)).toEqual(["2026-12-01", "9999-12-31"]);
    expect(periodRange("custom::", today)).toBeUndefined();
    expect(periodRange(undefined, today)).toBeUndefined();
  });
  it("inPeriod + đếm", () => {
    expect(inPeriod("2026-12-10 09:00", ["2026-12-10", "2026-12-10"])).toBe(true);
    expect(inPeriod(undefined, ["2026-12-10", "2026-12-10"])).toBe(false);
    expect(inPeriod(undefined, undefined)).toBe(true);
    const rows = ["2026-12-10", "2026-12-08", "2026-12-01", "2026-11-30"];
    expect(periodCounts(rows, (x) => x, today)).toEqual({ today: 1, week: 2, month: 3 });
  });
});
