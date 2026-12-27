import { describe, expect, it } from "vitest";
import { chatReplyEnabled, mcpEnabled, quotesEnabled, financeEnabled, tasksEnabled } from "@/lib/features";

describe("feature flag", () => {
  it("mặc định tắt khi chưa đặt", () => {
    for (const f of [quotesEnabled, financeEnabled, chatReplyEnabled, mcpEnabled, tasksEnabled]) {
      expect(f(undefined)).toBe(false);
      expect(f({ features: {} })).toBe(false);
    }
  });
  it("gửi tin Pancake từ app chỉ bật khi chatReply = true", () => {
    expect(chatReplyEnabled({ features: { chatReply: true } })).toBe(true);
    expect(chatReplyEnabled({ features: { chatReply: false, quotes: true } })).toBe(false);
  });
  it("MCP chỉ bật khi mcp = true", () => {
    expect(mcpEnabled({ features: { mcp: true } })).toBe(true);
    expect(mcpEnabled({ features: { quotes: true, chatReply: true } })).toBe(false);
  });
});
