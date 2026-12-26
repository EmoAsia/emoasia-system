import { expect, it } from "vitest";
import { numText, parseNumText, readNum, readNumber, showNum } from "@/lib/num-text";

it("đọc số kiểu Việt, kiểu Mỹ, ô dán từ Excel và viết tắt — mọi ô cùng một kết quả", () => {
  const cases: [string, number | null | undefined][] = [
    ["1250000", 1_250_000], ["1.250.000", 1_250_000], ["1,250,000", 1_250_000], ["1 250 000", 1_250_000], ["1,350,000.00", 1_350_000], ["1.250.000,00", 1_250_000],
    ["760.000", 760_000], ["760,000đ", 760_000], ["950k", 950_000], ["850 K", 850_000], ["1,2tr", 1_200_000], ["1.35 triệu", 1_350_000], ["2,3tr", 2_300_000], ["1tr2", 1_200_000], ["1tr250", 1_250_000], ["1tr50k", 1_050_000], ["2 tỷ", 2e9],
    ["97,5", 97.5], ["97.5", 97.5], ["$1,250.50", 1250.5], ["45.5 USD", 45.5], ["80,5", 80.5], ["0.125", 0.125],
    ["", null], ["   ", null],
    ["abc", undefined], ["1.23.456", undefined], ["10000.000", undefined], ["1,2,3", undefined], ["-5", undefined], ["1.200 - 1.500", undefined], ["đ", undefined], ["k", undefined], ["1.2tr5", undefined],
  ];
  for (const [t, n] of cases) expect([t, readNumber(t)]).toEqual([t, n]);
});
it("theo loại ô: VND nguyên, USD 2 số lẻ, km 1 số lẻ", () => {
  expect([readNum("97,5", "VND"), readNum("97,5", "USD"), readNum("12.345,678", "USD"), readNum("80,55", "KM"), readNum("2,5", "INT")]).toEqual([undefined, 97.5, 12345.68, 80.6, undefined]);
});
it("hiện ra rồi đọc lại vẫn là số đó", () => {
  for (const [n, k] of [[1_250_000, "VND"], [1250.5, "USD"], [97.5, "USD"], [80.5, "KM"], [1250, "KM"], [30, "PCT"]] as const) expect(readNum(showNum(n, k), k)).toBe(n);
  expect(showNum(null, "VND")).toBe("");
});
it("ô số ở báo giá: trống / không phải số → null", () => {
  expect(["10", "1.250", "1.250.000", "12,5", "17.5", "", "abc"].map(parseNumText)).toEqual([10, 1250, 1_250_000, 12.5, 17.5, null, null]);
  expect(parseNumText(numText(12.5))).toBe(12.5);
});
