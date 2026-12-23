import { expect, it } from "vitest";
import { numText, parseNumText } from "@/lib/num-text";

it("ô số nhận số nguyên, chấm nghìn, thập phân phẩy / chấm; trống → null", () => {
  expect(["10", "1.250", "1.250.000", "12,5", "17.5", "", "abc"].map(parseNumText)).toEqual([10, 1250, 1_250_000, 12.5, 17.5, null, null]);
  expect(parseNumText(numText(12.5))).toBe(12.5);
});
