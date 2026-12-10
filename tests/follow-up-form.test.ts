import { describe, expect, it } from "vitest";
import { canEditFollowUpEntry, followUpContext, noReplyStreak, suggestNextDays } from "@/lib/domain/follow-up";

describe("follow-up: ghi nhanh", () => {
  it("noReplyStreak đếm các lần im lặng gần nhất liên tiếp", () => {
    expect(noReplyStreak([])).toBe(0);
    expect(noReplyStreak([{ noReply: true }, { noReply: false }, { noReply: true }, { noReply: true }])).toBe(2);
    expect(noReplyStreak([{ noReply: true }, { noReply: false }])).toBe(0);
  });

  it("gợi ý hẹn: im lặng từ 2 lần → 1 tuần", () => {
    expect(suggestNextDays(0)).toBe(3);
    expect(suggestNextDays(1)).toBe(3);
    expect(suggestNextDays(2)).toBe(7);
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
    ).toBe("Lần 4 · “Không trả lời” · 2 lần không trả lời · RV2 khách xem 3 lần · gửi 5 ngày trước");
    expect(followUpContext([{ feedback: "x".repeat(80) }], { revision: 1 })).toMatch(/^Lần 2 · “x{57}…” · RV1 khách chưa mở$/);
  });
});
