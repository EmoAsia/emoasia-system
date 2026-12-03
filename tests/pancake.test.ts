import { describe, expect, it } from "vitest";
import { clientIp, pancakeCheckUrl, parsePancakeEvent, redactToken } from "@/lib/integrations/pancake";

describe("webhook Pancake", () => {
  it("đọc sự kiện tin nhắn (theo ví dụ trong tài liệu)", () => {
    const e = parsePancakeEvent({
      page_id: "123", event_type: "messaging",
      data: { conversation: { id: "c1" }, message: { id: "m1", inserted_at: "2026-12-03T10:00:00" } },
    })!;
    expect(e.pageId).toBe("123");
    expect(e.eventType).toBe("messaging");
    expect(e.dedupeKey).toBe("messaging:msg:m1:2026-12-03T10:00:00");
  });
  it("ưu tiên request_id để chống trùng", () => {
    expect(parsePancakeEvent({ page_id: "1", event_type: "conversation", request_id: "r-9", data: { conversation: { id: "c" } } })!.dedupeKey).toBe("conversation:r-9");
  });
  it("bỏ dữ liệu không đúng dạng", () => {
    expect(parsePancakeEvent(null)).toBeNull();
    expect(parsePancakeEvent({ data: {} })).toBeNull();
    expect(parsePancakeEvent({ event_type: "messaging", data: {} })).toBeNull();
  });
  it("IP người gọi + URL kiểm tra + che token", () => {
    expect(clientIp("203.171.22.6, 10.0.0.1", null)).toBe("203.171.22.6");
    expect(clientIp(null, "1.2.3.4")).toBe("1.2.3.4");
    const u = pancakeCheckUrl("p1", "TOK", 1_000_000);
    expect(u).toContain("/public_api/v2/pages/p1/conversations?page_access_token=TOK&since=999940&until=1000000");
    expect(redactToken("bad TOK here", "TOK")).toBe("bad ••• here");
  });
});
