import { describe, expect, it } from "vitest";
import { followUpCountBucket, followUpState } from "@/lib/domain/follow-up";

describe("tình trạng follow-up (bộ lọc Requests)", () => {
  const today = "2026-12-09";
  it("theo lịch hẹn", () => {
    expect(followUpState({ status: "QUOTED", nextFollowUpAt: "2026-12-01" }, today)).toBe("OVERDUE");
    expect(followUpState({ status: "QUOTED", nextFollowUpAt: today }, today)).toBe("TODAY");
    expect(followUpState({ status: "QUOTED", nextFollowUpAt: "2026-12-20" }, today)).toBe("SCHEDULED");
  });
  it("chưa hẹn: request mới tách riêng; đã chốt / mất không tính", () => {
    expect(followUpState({ status: "QUOTED", nextFollowUpAt: "" }, today)).toBe("UNSCHEDULED");
    expect(followUpState({ status: "NEW" }, today)).toBe("NEW");
    expect(followUpState({ status: "WON", nextFollowUpAt: "2026-12-01" }, today)).toBe("CLOSED");
    expect(followUpState({ status: "LOST" }, today)).toBe("CLOSED");
  });
  it("nhóm số lần follow-up", () => {
    expect([0, 1, 2, 3, 7].map(followUpCountBucket)).toEqual(["0", "1-2", "1-2", "3+", "3+"]);
  });
});
