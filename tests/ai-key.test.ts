import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { leadKey } from "../src/lib/ai/lead-fill";
import { planKey } from "../src/lib/ai/quote-plan";
import { pricingKey } from "../src/lib/ai/quote-services";

describe("khoá dùng lại kết quả AI", () => {
  it("cùng model + chữ gửi + mã thật → cùng khoá; đổi một thứ → hỏi lại", () => {
    const k = leadKey("chat", "claude-haiku-5-5", ["a", "b"]);
    expect(leadKey("chat", "claude-haiku-5-5", ["a", "b"])).toBe(k);
    expect(leadKey("chat", "claude-sonnet-5-6", ["a", "b"])).not.toBe(k); // đổi model ở Quản trị › Tích hợp
    expect(leadKey("chat, thêm tin", "claude-haiku-5-5", ["a", "b"])).not.toBe(k);
    expect(leadKey("chat", "claude-haiku-5-5", ["b", "a"])).not.toBe(k); // T1 / T2 trỏ sang tour khác
  });
  it("lời dặn khác nhau → khoá khác nhau", () => {
    expect(planKey("x", "m", [])).not.toBe(pricingKey("x", "m"));
  });
});
