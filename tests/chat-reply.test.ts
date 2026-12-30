import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { replyKey } from "../src/lib/ai/chat-reply";
import { cleanDraft, contactInChat, draftWarnings, missingFacts, replyAiInput, replyFacts, type ReplyInput } from "../src/lib/domain/chat-reply";

const base: ReplyInput = {
  transcript: "[2026-12-20]\nKhách: Is October rainy?", comment: false, customerName: "Mr. Liam Walker", quietDays: 0,
  tours: [{ id: "a", name: "North 4D3N", durationDays: 4, active: true }, { id: "b", name: "Old tour", durationDays: 5, active: false }, { id: "c", name: "Day trip", durationDays: 1, active: true }],
  templates: [
    { name: "First", stage: "LEAD", body: "Hi {{first_name}}, thanks!", active: true },
    { name: "Deposit", stage: "WON", body: "Booking {{booking_no}} confirmed", active: true },
  ],
};

describe("replyAiInput", () => {
  it("chỉ tour nhiều ngày đang bán; chưa chốt thì chỉ mẫu trước chốt, biến thành dấu …", () => {
    const t = replyAiInput(base);
    expect(t).toContain("North 4D3N (4 days)");
    expect(t).not.toMatch(/Old tour|Day trip/);
    expect(t).toContain("Hi …, thanks!");
    expect(t).not.toContain("confirmed");
    expect(t).toContain("Customer's first name: Liam");
    expect(t).not.toMatch(/previous_draft|Days since/);
  });
  it("đã chốt: mẫu sau chốt; có tour đang chọn thì kèm tiêu đề ngày; bấm lại gửi nháp cũ", () => {
    const t = replyAiInput({ ...base, quietDays: 4, trip: { pax: "2", days: 4, booked: true }, chosen: { id: "a", days: [{ dayNo: 1, title: "Hanoi" }, { dayNo: 2 }] }, previous: "Hello" });
    expect(t).toContain("confirmed");
    expect(t).toContain("already booked");
    expect(t).toContain("Tour discussed: North 4D3N\nDay 1: Hanoi\n</context>");
    expect(t).toContain("Days since the last message: 4");
    expect(t).toContain("<previous_draft>\nHello");
  });
  it("comment công khai được nói rõ", () => expect(replyAiInput({ ...base, comment: true })).toContain("public comment"));
});

describe("thông tin lọc khách", () => {
  it("liên hệ: chỉ tính chỗ che ở tin của khách, không tính email của trang", () => {
    expect(contactInChat("[2026-12-20]\nKhách: my mail is [email ẩn]")).toBe(true);
    expect(contactInChat("[2026-12-20]\nTrang: write to [email ẩn]\nKhách: ok")).toBe(false);
  });
  it("báo cho AI đã có liên hệ hay chưa; đã chốt thì không nhắc", () => {
    expect(replyAiInput(base)).toContain("Contact: missing");
    expect(replyAiInput({ ...base, hasContact: true })).toContain("Contact: known");
    expect(replyAiInput({ ...base, trip: { booked: true } })).not.toContain("Contact:");
  });
  it("request có sẵn thì hơn bản AI đọc; còn thiếu theo thứ tự ưu tiên", () => {
    expect(replyFacts({ dates: "April", pax: " 4 people ", flights: null }, false, { dates: "2027-04-02", days: 6 })).toEqual({ dates: "2027-04-02", days: "6 ngày", pax: "4 people", flights: undefined, contact: false });
    expect(missingFacts({ contact: false })).toEqual(["Ngày đến", "Số ngày", "Số khách", "Vé máy bay", "Email / WhatsApp"]);
    expect(missingFacts({ dates: "April", days: "5 days", pax: "4", flights: "not_booked", contact: true })).toEqual([]);
  });
});

describe("draftWarnings", () => {
  it("số tiền, phần trăm, link không có trong dữ liệu → báo", () => {
    expect(draftWarnings("Only USD 999 per person, 30% deposit: https://x.com/a", "chat")).toEqual(["USD 999", "30%", "https://x.com/a"]);
    expect(draftWarnings("Giá 5 triệu / khách", "chat")).toEqual(["5 triệu"]);
  });
  it("đã có trong chat (viết khác kiểu) thì không báo; ngày, số khách, giờ không phải tiền", () => {
    expect(draftWarnings("Yes, $1,200 for you", "Trang: 1200 USD")).toEqual([]);
    expect(draftWarnings("See https://a.com/x.", "Trang: https://a.com/x")).toEqual([]);
    expect(draftWarnings("2 adults on 12 October, 4 days, pickup 8:30", "")).toEqual([]);
    expect(draftWarnings("Đoàn 4 đi 5 ngày, 2 đêm ở Huế", "")).toEqual([]);
  });
  it("chỗ che liên hệ và biến mẫu còn sót", () => expect(draftWarnings("Mail [email ẩn], {{sales}}", "[email ẩn]")).toEqual(["[email ẩn]", "{{sales}}"]));
});

it("cleanDraft: bỏ ngoặc bao, dòng trống thừa, tối đa 2000", () => {
  expect(cleanDraft('"Hi\n\n\n\nthere"')).toBe("Hi\n\nthere");
  expect(cleanDraft("x".repeat(3000))).toHaveLength(2000);
  expect(cleanDraft(null)).toBe("");
});

it("replyKey đổi theo model và nội dung", () => {
  expect(replyKey("a", "m1")).toBe(replyKey("a", "m1"));
  expect(new Set([replyKey("a", "m1"), replyKey("a", "m2"), replyKey("b", "m1")]).size).toBe(3);
});
