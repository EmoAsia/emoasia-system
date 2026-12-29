import { describe, expect, it } from "vitest";
import { spreadTimes, wholeKind } from "@/lib/domain/tick-grid";

describe("dòng không gắn ngày", () => {
  it("nước, tips theo ngày; bảo hiểm, eVisa thu 1 lần; bữa ăn, vé, guide phải chọn ngày", () => {
    expect((["WATER", "TIPS"] as const).map(wholeKind)).toEqual(["daily", "daily"]);
    expect((["INSURANCE", "EVISA", "SURCHARGE", "FLIGHT", "OVERSEAS_TOUR"] as const).every((c) => wholeKind(c) === "once")).toBe(true);
    expect((["MEAL", "TICKET", "GUIDE", "TRANSPORT", "JOIN_TOUR", "HOTEL", "CRUISE"] as const).every((c) => wholeKind(c) === "dated")).toBe(true);
  });
  it("chia số bữa cho các ngày, tổng không đổi", () => {
    expect(spreadTimes(3, 3)).toEqual([1, 1, 1]);
    expect(spreadTimes(7, 5)).toEqual([2, 2, 1, 1, 1]);
    for (let k = 1; k <= 20; k++) for (let d = 1; d <= k; d++) expect(spreadTimes(k, d).reduce((a, b) => a + b, 0)).toBe(k);
  });
});
