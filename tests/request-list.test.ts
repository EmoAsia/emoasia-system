import { describe, expect, it } from "vitest";
import { dueGroup, nextAction, type RequestDueInput } from "@/lib/domain/request-list";

const T = "2026-12-17";
const req = (p: Partial<RequestDueInput>): RequestDueInput => ({
  status: "CONTACTED", receivedAt: "2026-12-10", nextFollowUpAt: "", followUps: 0, quoteState: "NONE", ...p,
});

describe("dueGroup", () => {
  it("theo ngày hẹn follow-up", () => {
    expect(dueGroup(req({ nextFollowUpAt: "2026-12-15" }), T)).toBe("OVERDUE");
    expect(dueGroup(req({ nextFollowUpAt: T }), T)).toBe("TODAY");
    expect(dueGroup(req({ nextFollowUpAt: "2026-12-20" }), T)).toBe("UPCOMING");
  });
  it("request mới chưa hẹn: theo ngày nhận", () => {
    expect(dueGroup(req({ status: "NEW", receivedAt: "2026-12-16" }), T)).toBe("OVERDUE");
    expect(dueGroup(req({ status: "NEW", receivedAt: T }), T)).toBe("TODAY");
  });
  it("đã liên hệ chưa hẹn → Chưa hẹn; đã chốt / mất → không nhóm", () => {
    expect(dueGroup(req({}), T)).toBe("UNSCHEDULED");
    expect(dueGroup(req({ status: "WON", nextFollowUpAt: "2026-12-01" }), T)).toBeNull();
    expect(dueGroup(req({ status: "LOST" }), T)).toBeNull();
  });
  it("khớp màu của Việc tiếp", () => {
    expect(nextAction(req({ nextFollowUpAt: "2026-12-14" }), T)).toEqual({ label: "Soạn báo giá", due: "quá 3 ngày", tone: "red" });
    expect(nextAction(req({ status: "FOLLOW_UP", followUps: 2, nextFollowUpAt: "2026-12-19" }), T)).toEqual({ label: "Follow-up lần 3", due: "19/12" });
    expect(nextAction(req({ status: "LOST" }), T)).toBeNull();
  });
});
