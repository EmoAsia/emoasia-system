import { describe, expect, it } from "vitest";
import { groupFundsByHolder } from "@/components/fund-select";

describe("groupFundsByHolder", () => {
  it("gom theo người giữ, giữ thứ tự, quỹ chưa gán ở cuối", () => {
    const g = groupFundsByHolder([
      { id: "1", holder: "B" },
      { id: "2" },
      { id: "3", holder: "A" },
      { id: "4", holder: "B" },
    ]);
    expect(g.map((x) => [x.holder, x.funds.map((f) => f.id)])).toEqual([
      ["B", ["1", "4"]],
      ["A", ["3"]],
      [undefined, ["2"]],
    ]);
  });
});
