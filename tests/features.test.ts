import { describe, expect, it } from "vitest";
import { chatReplyEnabled, quotesEnabled, settlementEnabled } from "@/lib/features";

describe("feature flag", () => {
  it("mặc định tắt khi chưa đặt", () => {
    for (const f of [quotesEnabled, settlementEnabled, chatReplyEnabled]) {
      expect(f(undefined)).toBe(false);
      expect(f({ features: {} })).toBe(false);
    }
  });
  it("gửi tin Pancake từ app chỉ bật khi chatReply = true", () => {
    expect(chatReplyEnabled({ features: { chatReply: true } })).toBe(true);
    expect(chatReplyEnabled({ features: { chatReply: false, quotes: true } })).toBe(false);
  });
});
