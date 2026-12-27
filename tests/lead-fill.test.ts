import { describe, expect, it } from "vitest";
import { leadTranscript, mergeLeadFill, normalizeLeadFill, type RawLeadFill } from "../src/lib/domain/lead-fill";

const none: RawLeadFill = { customerName: null, nationality: null, pax: null, travelStart: null, travelDateText: null, days: null, customerNotes: null };
const empty = { customerName: "", nationality: "", pax: "", travelStart: "", travelDateText: "", days: "", customerNotes: "", defaultNotes: "" };

describe("leadTranscript", () => {
  it("ghi người nói + giờ Việt Nam, che email / SĐT, giữ ngày", () => {
    const t = leadTranscript([
      { fromCustomer: true, body: "Hi, 2 adults, arriving 2027-03-10. Mail me at jane@example.com or +61 412 345 678", sentAt: "2026-12-20T02:15:00Z" },
      { fromCustomer: false, body: "Thanks!", sentAt: "2026-12-20T02:20:00Z" },
      { fromCustomer: true, attachments: [{}], sentAt: "2026-12-20T02:21:00Z" },
    ]);
    expect(t).toBe(
      "[2026-12-20 09:15] Khách: Hi, 2 adults, arriving 2027-03-10. Mail me at [email ẩn] or [SĐT ẩn]\n" +
        "[2026-12-20 09:20] Trang: Thanks!\n" +
        "[2026-12-20 09:21] Khách: [tệp đính kèm]",
    );
  });

  it("quá dài thì bỏ tin cũ, giữ tin mới nhất", () => {
    const msgs = Array.from({ length: 50 }, (_, i) => ({ fromCustomer: true, body: `message number ${i} `.repeat(5), sentAt: "2026-12-20T00:00:00Z" }));
    const t = leadTranscript(msgs, 500);
    expect(t.length).toBeLessThanOrEqual(500);
    expect(t).toContain("message number 49");
    expect(t).not.toContain("message number 0 ");
  });
});

describe("normalizeLeadFill", () => {
  const today = "2026-12-20";
  it("giữ ô đúng dạng, chuẩn hoá quốc tịch", () => {
    expect(normalizeLeadFill({ ...none, customerName: " Jane Doe ", nationality: "australian", pax: "4 – 6", travelStart: "2027-03-10", days: 12, customerNotes: "- Ha Long\n- 4* hotels" }, today)).toEqual({
      customerName: "Jane Doe", nationality: "Australia", pax: "4-6", travelStart: "2027-03-10", days: 12, customerNotes: "- Ha Long\n- 4* hotels",
    });
  });
  it("bỏ ô sai: số khách không hiểu, ngày sai, số ngày vô lý, quốc tịch lạ", () => {
    expect(normalizeLeadFill({ ...none, pax: "a few", travelStart: "2027-02-30", days: 0, nationality: "Atlantis" }, today)).toEqual({});
    expect(normalizeLeadFill({ ...none, pax: "0", days: 200 }, today)).toEqual({});
  });
  it("ngày đến đã qua → chuyển sang ô Khoảng thời gian", () => {
    expect(normalizeLeadFill({ ...none, travelStart: "2026-11-01" }, today)).toEqual({ travelDateText: "2026-11-01" });
    expect(normalizeLeadFill({ ...none, travelStart: "2026-11-01", travelDateText: "early Nov" }, today)).toEqual({ travelDateText: "early Nov" });
  });
});

describe("mergeLeadFill", () => {
  it("chỉ điền ô trống", () => {
    const { patch, filled } = mergeLeadFill({ ...empty, customerName: "Jane FB", pax: "3" }, { customerName: "Jane Doe", pax: "2", days: 10, nationality: "Australia" });
    expect(patch).toEqual({ days: "10", nationality: "Australia" });
    expect(filled).toEqual(["quốc tịch", "số ngày"]);
  });
  it("notes: thay bản chép từ chat khi chưa sửa, giữ khi người dùng đã sửa", () => {
    expect(mergeLeadFill({ ...empty, customerNotes: "raw text", defaultNotes: "raw text" }, { customerNotes: "- tóm tắt" }).patch).toEqual({ customerNotes: "- tóm tắt" });
    expect(mergeLeadFill({ ...empty, customerNotes: "đã sửa", defaultNotes: "raw text" }, { customerNotes: "- tóm tắt" }).patch).toEqual({});
  });
  it("không có gì mới → rỗng", () => {
    expect(mergeLeadFill(empty, {})).toEqual({ patch: {}, filled: [] });
  });
});
