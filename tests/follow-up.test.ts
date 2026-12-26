import { describe, expect, it } from "vitest";
import { followUpDue, followUpState } from "@/lib/domain/follow-up";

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
  it("đến hạn: quá hạn, hôm nay, đang làm dở mà chưa hẹn", () => {
    const due = (status: "NEW" | "CONTACTED" | "LOST", nextFollowUpAt?: string) => followUpDue({ status, nextFollowUpAt }, today);
    expect([due("CONTACTED", "2026-12-01"), due("CONTACTED", today), due("CONTACTED")]).toEqual([true, true, true]);
    expect([due("CONTACTED", "2026-12-20"), due("NEW"), due("LOST")]).toEqual([false, false, false]);
  });
});

import { followUpBySales } from "@/lib/domain/follow-up";

describe("follow-up theo sales", () => {
  const today = "2026-12-09";
  const reqs = [
    { id: "a", salesId: "s1", status: "QUOTED" as const, nextFollowUpAt: "2026-12-01", receivedAt: "2026-11-20" },
    { id: "b", salesId: "s1", status: "QUOTED" as const, receivedAt: "2026-12-02" },
    { id: "c", salesId: "s1", status: "NEW" as const, receivedAt: "2026-12-08" },
    { id: "d", salesId: "s1", status: "WON" as const, receivedAt: "2026-12-01" },
    { id: "e", salesId: "s1", status: "LOST" as const, receivedAt: "2026-12-03" },
    { id: "f", salesId: "s1", status: "LOST" as const, receivedAt: "2026-12-04" },
    { id: "g", salesId: "s1", status: "LOST" as const, receivedAt: "2026-11-04" },
    { id: "h", salesId: "s2", status: "CONTACTED" as const, nextFollowUpAt: "2026-12-20", receivedAt: "2026-12-05" },
  ];
  const fus = ["a", "a", "a", "d", "d", "f", "h"].map((requestId) => ({ requestId }));
  it("hiện tại + chốt / mất theo tháng nhận", () => {
    const [s1, s2] = followUpBySales(["s1", "s2"], reqs, fus, today, "2026-12");
    expect(s1).toMatchObject({ open: 3, overdue: 1, unscheduled: 1, neverFollowed: 1, avgOpen: 1, won: 1, avgWon: 2, lost: 2, avgLost: 0.5, lostNoFollowUp: 1 });
    expect(s2).toMatchObject({ open: 1, overdue: 0, unscheduled: 0, neverFollowed: 0, won: 0, avgWon: null, lost: 0 });
  });
});
