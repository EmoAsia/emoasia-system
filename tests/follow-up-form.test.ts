import { describe, expect, it } from "vitest";
import { FEEDBACK_TEMPLATES, NEXT_PRESETS, approxTravel, canEditFollowUpEntry, closeHint, followUpContext, isCold, isNoReplyTemplate, noReplyStreak, suggestNextDays } from "@/lib/domain/follow-up";

describe("follow-up: ghi nhanh", () => {
  it("chỉ ghi ngày, không ghi phản hồi = khách chưa phản hồi", () => {
    expect(noReplyStreak([{ feedback: "Hỏi giá" }, { feedback: "" }, { feedback: "" }])).toBe(2);
    expect(noReplyStreak([{ feedback: "" }, { feedback: "Xin giảm giá" }])).toBe(0);
    expect(FEEDBACK_TEMPLATES.filter(isNoReplyTemplate)).toHaveLength(2);
  });

  it("noReplyStreak đếm các lần im lặng gần nhất liên tiếp", () => {
    expect(noReplyStreak([])).toBe(0);
    expect(noReplyStreak([{ noReply: true }, { noReply: false }, { noReply: true }, { noReply: true }])).toBe(2);
    expect(noReplyStreak([{ noReply: true }, { noReply: false }])).toBe(0);
  });

  it("gợi ý hẹn theo ngày đến, im lặng từ 2 lần thì giãn, chưa báo giá thì mai", () => {
    const today = "2026-12-10";
    const days = (streak: number, travel?: string, quoted = true) => suggestNextDays({ quoted, streak, travel, today });
    expect([days(0), days(1), days(2)]).toEqual([3, 3, 7]);
    expect([days(0, "2026-12-20"), days(2, "2026-12-20")]).toEqual([1, 3]);
    expect([days(0, "2027-01-20"), days(3, "2027-01-20")]).toEqual([3, 5]);
    expect([days(0, "2027-06-01"), days(3, "2027-06-01")]).toEqual([10, 14]);
    expect([days(0, "2027-06-01", false), days(2, "2027-06-01", false)]).toEqual([1, 14]);
    // Đã qua ngày đến: như chưa rõ ngày
    expect(days(0, "2026-12-01")).toBe(3);
    // Mọi gợi ý đều có sẵn trong nút hẹn nhanh
    const presets = NEXT_PRESETS.map((p) => p.days as number);
    for (const t of [undefined, "2026-12-20", "2027-01-20", "2027-06-01"]) for (const s of [0, 3]) for (const q of [true, false]) expect(presets).toContain(days(s, t, q));
  });

  it("ngày đến ước chừng từ chữ khách ghi", () => {
    const today = "2026-12-10";
    const at = (travelDateText: string) => approxTravel({ travelDateText }, today);
    expect(at("March next year")).toBe("2027-03-01");
    expect(at("mid-May")).toBe("2027-05-01");
    expect(at("we may come in June")).toBe("2027-06-01");
    expect(at("dec")).toBe("2026-12-01");
    expect(at("Nov 2027")).toBe("2027-11-01");
    expect(at("tháng 3")).toBe("2027-03-01");
    expect(at("maybe later")).toBeUndefined();
    expect(at("")).toBeUndefined();
    expect(approxTravel({ travelStart: "2027-01-05", travelDateText: "June" }, today)).toBe("2027-01-05");
  });

  it("gợi ý đóng: 3 lần im lặng, khách đi xa thì 6 lần, đã qua ngày đến thì luôn", () => {
    const today = "2026-12-10";
    expect(closeHint({ streak: 2, today })).toBeNull();
    expect(closeHint({ streak: 3, today })).toMatch(/3 lần/);
    expect(closeHint({ streak: 5, travel: "2027-06-01", today })).toBeNull();
    expect(closeHint({ streak: 6, travel: "2027-06-01", today })).toMatch(/6 lần/);
    expect(closeHint({ streak: 0, travelStart: "2026-12-09", today })).toMatch(/Đã qua ngày đến 09\/12\/2026/);
  });

  it("request nguội: quá 60 ngày không ai đụng, không còn hẹn", () => {
    const today = "2026-12-10";
    expect(isCold({ receivedAt: "2026-09-01" }, today)).toBe(true);
    expect(isCold({ receivedAt: "2026-09-01", lastFollowUpAt: "2026-11-30" }, today)).toBe(false);
    expect(isCold({ receivedAt: "2026-09-01", nextFollowUpAt: "2026-12-20" }, today)).toBe(false);
  });

  it("sửa / xoá: chỉ người ghi, trong 24 giờ", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    expect(canEditFollowUpEntry({ byId: "u1", createdAt: "2026-12-09T11:00:00Z" }, "u1", now)).toBe(true);
    expect(canEditFollowUpEntry({ byId: "u1", createdAt: "2026-12-09T09:00:00Z" }, "u1", now)).toBe(false);
    expect(canEditFollowUpEntry({ byId: "u2", createdAt: "2026-12-10T09:00:00Z" }, "u1", now)).toBe(false);
    expect(canEditFollowUpEntry({ byId: "u1" }, "u1", now)).toBe(false);
  });

  it("ngữ cảnh việc follow-up ở Hôm nay", () => {
    expect(followUpContext([], null)).toBe("Lần đầu");
    expect(
      followUpContext([{ feedback: "Đang cân nhắc" }, { feedback: "Không trả lời", noReply: true }, { feedback: "Không trả lời", noReply: true }], { revision: 2, viewCount: 3, sentDays: 5 }),
    ).toBe("Lần 4 · “Không trả lời” · 2 lần chưa phản hồi · RV2 khách xem 3 lần · gửi 5 ngày trước");
    expect(followUpContext([{ feedback: "x".repeat(80) }], { revision: 1 })).toMatch(/^Lần 2 · “x{57}…” · RV1 khách chưa mở$/);
  });
});
