import { describe, expect, it } from "vitest";
import { parsePancakeConversationRef } from "@/lib/integrations/pancake";

describe("link / mã hội thoại Pancake", () => {
  it("link pancake.vn ?c_id=", () => {
    expect(parsePancakeConversationRef("https://pancake.vn/1234567890?c_id=1234567890_99887766")).toEqual({ pageId: "1234567890", conversationId: "1234567890_99887766" });
  });
  it("link có /conversations/<mã>", () => {
    expect(parsePancakeConversationRef("https://pages.fm/api/v1/pages/555666777/conversations/555666777_111")).toEqual({ pageId: "555666777", conversationId: "555666777_111" });
  });
  it("mã trần: trang = phần trước dấu _", () => {
    expect(parsePancakeConversationRef(" 1234567890_42 ")).toEqual({ pageId: "1234567890", conversationId: "1234567890_42" });
    expect(parsePancakeConversationRef("abcXYZ123")).toEqual({ pageId: undefined, conversationId: "abcXYZ123" });
  });
  it("không đọc được", () => {
    expect(parsePancakeConversationRef("")).toBeNull();
    expect(parsePancakeConversationRef("https://pancake.vn/123")).toBeNull();
    expect(parsePancakeConversationRef("có dấu cách và ký tự lạ!")).toBeNull();
  });
});
