import { describe, expect, it } from "vitest";
import { daysFromTag, refFromTags, pancakeTagsUrl, parseChatEvent, parseTagsResponse, tagIdList } from "@/lib/integrations/pancake";

describe("tag Pancake", () => {
  it("mã tag từ webhook (số) và API hội thoại (object), bỏ null / trùng", () => {
    expect(tagIdList([3, 25, 3, null, "7", { id: 9 }, { id: null }, "x", -1])).toEqual([3, 25, 7, 9]);
  });

  it("webhook: có mảng tags → tagIds; không có → undefined (giữ giá trị cũ)", () => {
    expect(parseChatEvent({ page_id: "p", event_type: "conversation", data: { conversation: { id: "c1", tags: [2, 3] } } })!.conversation.tagIds).toEqual([2, 3]);
    expect(parseChatEvent({ page_id: "p", event_type: "conversation", data: { conversation: { id: "c1", tags: [] } } })!.conversation.tagIds).toEqual([]);
    expect(parseChatEvent({ page_id: "p", event_type: "conversation", data: { conversation: { id: "c1" } } })!.conversation.tagIds).toBeUndefined();
  });

  it("đọc danh sách tag của trang", () => {
    expect(parseTagsResponse({ tags: [{ id: 3, text: " 7D6N ", color: "#4b5577" }, { id: 4, text: "" }, { id: 5, text: "Hỏi giá", color: "red" }] })).toEqual([
      { id: 3, text: "7D6N", color: "#4b5577" },
      { id: 5, text: "Hỏi giá", color: undefined },
    ]);
    expect(parseTagsResponse({ data: [{ id: "8", text: "VIP" }] })).toEqual([{ id: 8, text: "VIP", color: undefined }]);
    expect(parseTagsResponse({ success: false })).toBeNull();
  });

  it("URL lấy tag (v1)", () => {
    expect(pancakeTagsUrl("123", "tok")).toBe("https://pages.fm/api/public_api/v1/pages/123/tags?page_access_token=tok");
  });

  it("số ngày từ tag dạng 7D6N", () => {
    expect(daysFromTag("7D6N")).toBe(7);
    expect(daysFromTag("10d 9n")).toBe(10);
    expect(daysFromTag("5N4Đ")).toBe(5);
    expect(daysFromTag("3D3N")).toBe(3);
    expect(daysFromTag("7D2N")).toBeUndefined();
    expect(daysFromTag("Hỏi giá")).toBeUndefined();
    expect(daysFromTag("0D0N")).toBeUndefined();
  });

  it("tag thật trên trang: kèm điểm đến, tag VIP; không nhầm tag follow-up", () => {
    expect(["7D6N - NC", "5D4N - SP", "5D4N - ĐN", "6D5N - NOR", "VIP - 10D"].map(daysFromTag)).toEqual([7, 5, 5, 6, 10]);
    for (const t of ["FO5", "FO30-Last", "FO1-HOT LEADS", "B2B", "Add FB", "Booked", "Lost - NoReply", "5D4NX", "VMB-Ưu tiên"]) expect(daysFromTag(t)).toBeUndefined();
  });

  it("điền Ref package từ tag; hai chương trình khác nhau thì không đoán", () => {
    expect(refFromTags(["Đã gửi báo giá", "7D6N - NC", "FO5"])).toBe("7D6N - NC");
    expect(refFromTags(["5d 4n -  đn"])).toBe("5D4N - ĐN");
    expect(refFromTags(["5D4N - SP", "5D4N - ĐN"])).toBeUndefined();
    expect(refFromTags(["FO5"])).toBeUndefined();
  });
});
