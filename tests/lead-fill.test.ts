import { describe, expect, it } from "vitest";
import { leadAiInput, leadTranscript, mergeLeadFill, normalizeLeadFill, notesWithRaw, onlyOne, refDaysOf, type RawLeadFill } from "../src/lib/domain/lead-fill";

const none: RawLeadFill = { customerName: null, nationality: null, pax: null, travelStart: null, travelDateText: null, days: null, customerNotes: null };
const empty = { customerName: "", nationality: "", pax: "", travelStart: "", travelDateText: "", days: "", customerNotes: "", defaultNotes: "", defaultName: "", phone: "", email: "", source: "", defaultSource: "", fromAd: false, note: "" };

describe("leadTranscript", () => {
  it("ngày ghi một lần mỗi ngày (giờ Việt Nam), che email / SĐT, giữ ngày trong tin", () => {
    const t = leadTranscript([
      { fromCustomer: true, body: "Hi, 2 adults, arriving 2027-03-10. Mail me at jane@example.com or +61 412 345 678", sentAt: "2026-12-20T02:15:00Z" },
      { fromCustomer: false, body: "Thanks!", sentAt: "2026-12-20T02:20:00Z" },
      { fromCustomer: true, attachments: [{}], sentAt: "2026-12-20T18:21:00Z" },
    ]);
    expect(t).toBe(
      "[2026-12-20]\nKhách: Hi, 2 adults, arriving 2027-03-10. Mail me at [email ẩn] or [SĐT ẩn]\n" +
        "Trang: Thanks!\n" +
        "[2026-12-21]\nKhách: [tệp đính kèm]",
    );
  });
  it("tin dài của trang cắt ngắn, tin dài của khách giữ nguyên", () => {
    const long = "x".repeat(900);
    const t = leadTranscript([{ fromCustomer: false, body: long, sentAt: "2026-12-20T00:00:00Z" }, { fromCustomer: true, body: long, sentAt: "2026-12-20T00:01:00Z" }]);
    expect(t).toContain(`Khách: ${long}`);
    expect(t).toContain(`Trang: ${"x".repeat(400)}…`);
  });
  it("quá dài: bỏ tin của trang trước, giữ nhu cầu khách nói từ đầu", () => {
    const msgs = [
      { fromCustomer: true, body: "10 days, honeymoon, Hanoi to Phu Quoc", sentAt: "2026-12-20T00:00:00Z" },
      ...Array.from({ length: 40 }, (_, i) => ({ fromCustomer: false, body: `page message ${i} `.repeat(5), sentAt: "2026-12-20T00:01:00Z" })),
    ];
    const t = leadTranscript(msgs, 500);
    expect(t.length).toBeLessThanOrEqual(500);
    expect(t).toContain("honeymoon");
    expect(t).toContain("page message 39");
    expect(t).not.toContain("page message 0 ");
  });
  it("một tin của khách dài hơn cả giới hạn → cắt, không bỏ trống", () => {
    const t = leadTranscript([{ fromCustomer: true, body: "a".repeat(2000), sentAt: "2026-12-20T00:00:00Z" }], 500);
    expect(t.length).toBeLessThanOrEqual(500);
    expect(t).toContain("Khách: aaa");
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
    // Không có ô tuổi trẻ em: tuổi AI đọc được nằm trong Notes
    expect(mergeLeadFill(empty, { customerNotes: "- Sapa", childAges: "8, 5" }).patch).toEqual({ customerNotes: "- Sapa\n- Children ages: 8, 5" });
  });
});

describe("tour mẫu", () => {
  const tours = [
    { id: "uuid-hl", code: "HL2", name: "Ha Long overnight cruise", durationDays: 2, active: true },
    { id: "uuid-day", name: "Hanoi street food", durationDays: 1, active: true },
    { id: "uuid-old", name: "Old tour", durationDays: 5, active: false },
  ];
  it("chỉ gửi tour nhiều ngày đang dùng, bằng mã ngắn; kèm bài viết khách comment (đã che liên hệ)", () => {
    const { text, refs } = leadAiInput({ today: "2026-12-27", transcript: "[x] Khách: price?", postText: "Halong cruise 2D1N, call 0912 345 678", adName: "Ad HL", tags: ["2D1N"], tours });
    expect([...refs]).toEqual([["T1", "uuid-hl"]]);
    expect(text).toContain("T1 | HL2 · Ha Long overnight cruise | 2 days");
    expect(text).not.toContain("street food");
    expect(text).toContain("Post the customer commented on: Halong cruise 2D1N, call [SĐT ẩn]");
    expect(text).toContain("Ad the customer clicked: Ad HL");
    expect(text).toContain("Pancake tags: 2D1N");
    expect(text).not.toContain("uuid");
  });
  it("mã tour → id; mã lạ bỏ", () => {
    const refs = new Map([["T1", "uuid-hl"]]);
    expect(normalizeLeadFill({ ...none, tour: "T1", tourReason: "comment dưới bài HL" }, "2026-12-20", refs)).toEqual({ tourProductId: "uuid-hl", tourReason: "comment dưới bài HL" });
    expect(normalizeLeadFill({ ...none, tour: "T7" }, "2026-12-20", refs)).toEqual({});
  });
  it("chỉ chọn khi ô tour đang trống; không có ô tour (tắt báo giá) thì bỏ qua", () => {
    expect(mergeLeadFill({ ...empty, tourProductId: "" }, { tourProductId: "uuid-hl" }).patch).toEqual({ tourProductId: "uuid-hl" });
    expect(mergeLeadFill({ ...empty, tourProductId: "other" }, { tourProductId: "uuid-hl" }).patch).toEqual({});
    expect(mergeLeadFill(empty, { tourProductId: "uuid-hl" }).patch).toEqual({});
  });
});

describe("notesWithRaw", () => {
  const raw = "We are 2 adults and a 7 year old. ".repeat(20).trim();
  it("bản AI đủ dài → dùng bản AI", () => {
    expect(notesWithRaw("- a".repeat(100), raw)).toBe("- a".repeat(100));
  });
  it("bản AI ngắn bất thường so với tin gốc dài → giữ tin gốc bên dưới", () => {
    expect(notesWithRaw("- Ha Long", raw)).toBe(`- Ha Long\n\nTin của khách:\n${raw}`);
  });
  it("tin gốc ngắn → dùng bản AI dù ngắn", () => {
    expect(notesWithRaw("- 2 pax", "How much for 2 people in May?")).toBe("- 2 pax");
  });
  it("qua mergeLeadFill: notes chưa sửa + bản AI ngắn → kèm tin gốc", () => {
    const now = { ...empty, customerNotes: raw, defaultNotes: raw };
    expect(mergeLeadFill(now, { customerNotes: "- Ha Long" }).patch.customerNotes).toContain("Tin của khách:");
  });
});

describe("thêm ô: tên, SĐT, email, nguồn, ghi chú nội bộ", () => {
  it("tên Facebook chưa sửa → thay bằng tên khách tự xưng; đã sửa thì giữ", () => {
    expect(mergeLeadFill({ ...empty, customerName: "Jen FB", defaultName: "Jen FB" }, { customerName: "Jennifer Smith" }).patch).toEqual({ customerName: "Jennifer Smith" });
    expect(mergeLeadFill({ ...empty, customerName: "Ms. Jennifer", defaultName: "Jen FB" }, { customerName: "Jennifer Smith" }).patch).toEqual({});
  });
  it("SĐT / email từ chat: chỉ khi có đúng một và ô đang trống", () => {
    expect(onlyOne(["+61412345678"])).toBe("+61412345678");
    expect(onlyOne(["+61412345678", "0912345678"])).toBeUndefined();
    expect(mergeLeadFill(empty, { phone: "+61412345678", email: "a@b.com" }).patch).toEqual({ phone: "+61412345678", email: "a@b.com" });
    expect(mergeLeadFill({ ...empty, phone: "0900" }, { phone: "+61412345678" }).patch).toEqual({});
  });
  it("nguồn: chỉ trong danh sách; khách từ quảng cáo giữ nguồn quảng cáo; đã đổi tay thì giữ", () => {
    const sources = ["Fanpage", "Giới thiệu", "TripAdvisor"];
    expect(normalizeLeadFill({ ...none, source: "giới thiệu" }, "2026-12-20", new Map(), sources)).toEqual({ source: "Giới thiệu" });
    expect(normalizeLeadFill({ ...none, source: "Google" }, "2026-12-20", new Map(), sources)).toEqual({});
    const base = { ...empty, source: "Fanpage", defaultSource: "Fanpage" };
    expect(mergeLeadFill(base, { source: "Giới thiệu" }).patch).toEqual({ source: "Giới thiệu" });
    expect(mergeLeadFill({ ...base, fromAd: true }, { source: "Giới thiệu" }).patch).toEqual({});
    expect(mergeLeadFill({ ...base, source: "TripAdvisor" }, { source: "Giới thiệu" }).patch).toEqual({});
  });
  it("ghi chú nội bộ: chỉ khi ô trống", () => {
    expect(mergeLeadFill(empty, { internalNote: "Cần hỏi: ngày đi" }).patch).toEqual({ note: "Cần hỏi: ngày đi" });
    expect(mergeLeadFill({ ...empty, note: "x" }, { internalNote: "Cần hỏi: ngày đi" }).patch).toEqual({});
  });
  it("danh sách nguồn gửi kèm AI", () => {
    expect(leadAiInput({ today: "2026-12-27", transcript: "x", sources: ["Fanpage", "Giới thiệu"] }).text).toContain("<request_sources>\nFanpage\nGiới thiệu\n</request_sources>");
  });
});

describe("refDaysOf", () => {
  it("tour đang chọn → số ngày của tour (cả khi chữ Ref package khác)", () => {
    expect(refDaysOf({ durationDays: 5 }, "7D6N")).toBe(5);
    expect(refDaysOf({ durationDays: 3.5 }, undefined)).toBe(4);
  });
  it("không có tour → chữ Ref package / tag Pancake", () => {
    expect(refDaysOf(undefined, "7D6N - NC")).toBe(7);
    expect(refDaysOf(undefined, "5d4n")).toBe(5);
    expect(refDaysOf(undefined, "honeymoon")).toBeUndefined();
    expect(refDaysOf(undefined, "")).toBeUndefined();
  });
});
