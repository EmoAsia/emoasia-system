import { describe, expect, it } from "vitest";
import { dueGroup, dueOrder, nextAction, stateAfter, stateAfterFollowUp, type RequestDueInput, type RequestState } from "@/lib/domain/request-list";
import { lostByReason, lostError, lostText } from "@/lib/domain/lost";
import { parsePaxRange, paxOf, paxText } from "@/lib/domain/pax-range";
import { textMatcher } from "@/lib/search-text";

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
    expect(nextAction(req({ status: "FOLLOW_UP", quoteState: "SENT", followUps: 2, nextFollowUpAt: "2026-12-19" }), T)).toEqual({ label: "Follow-up lần 3", due: "19/12" });
    expect(nextAction(req({ status: "LOST" }), T)).toBeNull();
  });
});

describe("việc tiếp", () => {
  const label = (p: Partial<RequestDueInput>) => nextAction(req(p), T)?.label;
  it("chưa gửi báo giá thì luôn là soạn / gửi báo giá, dù đã follow-up", () => {
    expect(label({ status: "FOLLOW_UP", followUps: 1 })).toBe("Soạn báo giá");
    expect(label({ status: "FOLLOW_UP", followUps: 1, quoteState: "DRAFT" })).toBe("Gửi báo giá");
    expect(label({ status: "CONTACTED", quoteSentAt: "2026-12-12", followUps: 1 })).toBe("Follow-up lần 2");
    expect(label({ status: "QUOTED" })).toBe("Follow-up lần 1");
  });
  it("người không xem được báo giá: nhãn trung tính, không nói sai là chưa soạn", () => {
    expect(label({ quoteState: "HIDDEN" })).toBe("Báo giá");
    expect(label({ status: "QUOTED", quoteState: "ACCEPTED" })).toBe("Tạo booking");
    expect(label({ status: "QUOTED", quoteState: "HIDDEN" })).toBe("Follow-up lần 1");
  });
  it("trong nhóm: hạn trễ nhất trước, request mới theo ngày nhận", () => {
    const xs = [req({ nextFollowUpAt: "2026-12-16" }), req({ nextFollowUpAt: "2026-12-14" }), req({ status: "NEW", receivedAt: "2026-12-15" })];
    expect(xs.sort((a, b) => (dueOrder(a) < dueOrder(b) ? -1 : 1)).map((r) => r.nextFollowUpAt || r.receivedAt)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16"]);
  });
});

describe("đổi trạng thái request", () => {
  const S = (p: Partial<RequestState> = {}): RequestState => ({ status: "NEW", quoteSentAt: null, nextFollowUpAt: null, lostCode: null, lostReason: null, lostAt: null, ...p });
  it("liên hệ lần đầu mà chưa hẹn → nhắc hôm sau; đã hẹn thì giữ", () => {
    expect(stateAfter(S(), "CONTACTED", {}, T)).toEqual(S({ status: "CONTACTED", nextFollowUpAt: "2026-12-18" }));
    expect(stateAfter(S({ nextFollowUpAt: "2026-12-30" }), "CONTACTED", {}, T).nextFollowUpAt).toBe("2026-12-30");
  });
  it("đóng rồi mở lại: xoá lý do, hẹn hôm nay", () => {
    const lost = stateAfter(S({ status: "FOLLOW_UP", nextFollowUpAt: "2026-12-30" }), "LOST", { lostCode: "PRICE", lostReason: "500 USD" }, T);
    expect(lost).toMatchObject({ status: "LOST", nextFollowUpAt: null, lostCode: "PRICE", lostReason: "500 USD", lostAt: T });
    expect(stateAfter(lost, "FOLLOW_UP", {}, T)).toEqual(S({ status: "FOLLOW_UP", nextFollowUpAt: T }));
  });
  it("gửi báo giá: ghi ngày gửi, hẹn hôm sau", () => {
    expect(stateAfter(S({ status: "CONTACTED" }), "QUOTED", {}, T)).toMatchObject({ quoteSentAt: T, nextFollowUpAt: "2026-12-18" });
  });
  it("ghi follow-up không nhảy qua bước báo giá", () => {
    expect(stateAfterFollowUp(S(), "2026-12-18").status).toBe("CONTACTED");
    expect(stateAfterFollowUp(S({ status: "CONTACTED", quoteSentAt: "2026-12-10" }), "2026-12-18").status).toBe("FOLLOW_UP");
    expect(stateAfterFollowUp(S({ status: "QUOTED" }), "2026-12-18").status).toBe("FOLLOW_UP");
  });
});

describe("lý do không chốt", () => {
  it("chọn nhóm là đủ, nhóm Khác phải ghi rõ", () => {
    expect(lostError(undefined, "x")).toHaveProperty("lostCode");
    expect(lostError("PRICE", undefined)).toBeUndefined();
    expect(lostError("OTHER", " ")).toHaveProperty("lostReason");
    expect(lostText({ lostCode: "PRICE", lostReason: "500 USD" })).toBe("Giá cao · 500 USD");
    expect(lostText({ lostCode: "OTHER", lostReason: "Khách bận" })).toBe("Khách bận");
  });
  it("đếm theo lý do, nhiều trước", () => {
    expect(lostByReason([{ status: "LOST", lostCode: "PRICE" }, { status: "LOST", lostCode: "NO_REPLY" }, { status: "LOST", lostCode: "NO_REPLY" }, { status: "WON" }])).toEqual([{ code: "NO_REPLY", n: 2 }, { code: "PRICE", n: 1 }]);
  });
});

describe("số khách dạng khoảng", () => {
  it("đọc và hiện lại", () => {
    expect(parsePaxRange("4-6")).toEqual({ pax: 4, paxMax: 6 });
    expect(parsePaxRange(" 6 – 4 ")).toEqual({ pax: 4, paxMax: 6 });
    expect(parsePaxRange("4 to 6")).toEqual({ pax: 4, paxMax: 6 });
    expect(parsePaxRange("4-4")).toEqual({ pax: 4 });
    expect(parsePaxRange("")).toEqual({});
    expect(parsePaxRange("vài người")).toBeNull();
    expect(paxText({ pax: 4, paxMax: 6 })).toBe("4–6");
    expect(parsePaxRange(paxText({ pax: 4, paxMax: 6 }))).toEqual({ pax: 4, paxMax: 6 });
    expect(paxOf("4-6")).toBe(4);
  });
});

describe("tìm trong danh sách", () => {
  it("số điện thoại viết liền / cách quãng / có 00, chữ không dấu", () => {
    const hay = "Mr. Ethan Brooks NA-S3-ETHAN-7D-2P +1 415 555 0142 Đà Nẵng";
    for (const q of ["+14155550142", "4155550142", "0014155550142", "(415) 555-0142", "+1 415 555 0142", "da nang", "ethan đà"]) expect(textMatcher(q)(hay), q).toBe(true);
    for (const q of ["4155550143", "214155", "ethan huế"]) expect(textMatcher(q)(hay), q).toBe(false);
  });
});
