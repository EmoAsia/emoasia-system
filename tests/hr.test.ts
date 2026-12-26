import { describe, expect, it } from "vitest";
import { leavePeriod } from "@/app/(app)/hr/ui";
import { lunarToSolar } from "@/lib/domain/lunar";
import {
  arrangeSaturdays, canPickSaturdays, employedDays, expiryOf, leaveDays, leaveDaysInMonth, makeupDays, normDays, paidDates, ruleAt, satDeadline, satKey, saturdayPlan, stateHolidays, withRule, DEFAULT_RULE,
  type HrSettings, type WorkCalendar,
} from "@/lib/hr/calendar";
import { accountOptions, leavesOverlap, type Leave, type LeaveAdjustment, type LeaveRange, type LeaveType } from "@/lib/hr/domain";
import { leaveLeft, leaveUsable, leaveYear, partDays, planLeave, seniorityDays, type LeaveBook } from "@/lib/hr/leave";

/** Lịch 2027 tính tay. Chưa đăng ký thứ 7 thì đơn nghỉ không đếm thứ 7 */
const H27 = paidDates(stateHolidays(2027).map((h, i) => ({ ...h, id: String(i) })));
const cal = (o: Partial<WorkCalendar> = {}): WorkCalendar => ({ holidays: H27, settings: { leaveStart: "2027-01" }, saturdays: {}, ...o });
const E = { id: "e" };
const R = (startDate: string, endDate = startDate, o: Partial<LeaveRange> = {}): LeaveRange => ({ startDate, endDate, startHalf: false, endHalf: false, ...o });
let n = 0;
const L = (r: LeaveRange, o: { type?: LeaveType; status?: Leave["status"] } = {}) => ({ id: `l${++n}`, type: "ANNUAL" as LeaveType, status: "APPROVED" as Leave["status"], ...r, ...o });
const adj = (year: number, days: number, createdAt = "2027-01-05T02:00:00Z"): LeaveAdjustment => ({ id: "a", employeeId: "e", year, days, createdAt });
const book = (o: Partial<LeaveBook["employee"]> = {}, leaves: LeaveBook["leaves"] = [], adjustments: LeaveAdjustment[] = []): LeaveBook => ({ employee: { id: "e", startDate: "2026-01-01", ...o }, leaves, adjustments });

describe("lịch lễ nhà nước", () => {
  const days = (y: number) => [...paidDates(stateHolidays(y).map((h) => ({ ...h, id: "" })))].filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0).sort();
  it("âm lịch theo giờ Việt Nam, qua tháng nhuận", () => {
    expect([2023, 2026, 2027, 2028].map((y) => lunarToSolar(1, 1, y))).toEqual(["2023-01-22", "2026-02-17", "2027-02-06", "2028-01-26"]);
    expect([2023, 2026, 2027].map((y) => lunarToSolar(10, 3, y))).toEqual(["2023-04-29", "2026-04-26", "2027-04-16"]); // 2023 nhuận tháng 2
  });
  it("2027: 13 ngày lễ, mùng 2 Tết rơi Chủ nhật nghỉ bù thứ Ba 9/2", () => {
    expect(days(2027)).toEqual([
      "2027-01-01", "2027-02-04", "2027-02-05", "2027-02-06", "2027-02-08", "2027-02-09", "2027-04-16", "2027-04-30", "2027-05-01", "2027-07-27", "2027-09-02", "2027-09-03", "2027-11-24",
    ]);
    expect(stateHolidays(2027).find((h) => !h.paid)).toMatchObject({ dateFrom: "2027-02-10", surcharge: "TET" }); // mùng 5: chỉ phụ thu xe
  });
  it("2026: Giỗ Tổ Chủ nhật nghỉ bù thứ Hai, chưa có 27/7", () => {
    expect(days(2026)).toEqual(["2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-04-27", "2026-04-30", "2026-05-01", "2026-09-01", "2026-09-02", "2026-11-24"]);
  });
  it("nghỉ bù bỏ qua ngày đã là lễ", () => {
    expect(makeupDays({ dateFrom: "2028-04-30", dateTo: "2028-05-01" }, new Set(["2028-04-30", "2028-05-01"]))).toEqual(["2028-05-02"]);
    expect(makeupDays({ dateFrom: "2027-05-01", dateTo: "2027-05-01" }, new Set())).toEqual([]); // thứ 7 không bù
  });
});

describe("công định mức, thứ 7", () => {
  it("T1/2027: 21 ngày T2–T6 (gồm 1/1) + 5 thứ 7 − 2 = 24 công", () => {
    expect(normDays(cal(), "2027-01")).toBe(24);
    expect(saturdayPlan(cal(), E, "2027-01")).toMatchObject({ dates: ["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"], need: 3, picked: undefined });
  });
  it("tháng Tết: 20 ngày T2–T6 + 3 thứ 7 không trùng lễ − 2 = 21 công", () => expect(normDays(cal(), "2027-02")).toBe(21));
  it("thứ 7 trùng lễ (1/5/2027) không tính: 21 + 4 − 2 = 23", () => {
    expect(normDays(cal(), "2027-05")).toBe(23);
    expect(saturdayPlan(cal(), E, "2027-05").dates).toEqual(["2027-05-08", "2027-05-15", "2027-05-22", "2027-05-29"]);
  });
  it("thứ 7 tính nửa công; số thứ 7 nghỉ khác theo tháng áp dụng, tháng cũ giữ nguyên", () => {
    const settings = withRule({}, "2027-02", { ...DEFAULT_RULE, satOff: 1, satWork: 0.5 });
    expect(normDays(cal({ settings }), "2027-01")).toBe(24);
    expect(normDays(cal({ settings }), "2027-02")).toBe(21); // 20 + 2 × 0,5
    expect(ruleAt(withRule(settings, "2027-02", DEFAULT_RULE), "2027-06").satOff).toBe(2); // lưu lại cùng tháng thì ghi đè
  });
  it("vào làm giữa tháng: số thứ 7 chia theo thời gian làm, làm tròn", () => {
    // Vào 10/1: còn 3 thứ 7 → 3 × 3/5 = 1,8 → 2; công 15 + 2
    expect(saturdayPlan(cal(), { id: "e", startDate: "2027-01-10" }, "2027-01").need).toBe(2);
    expect(employedDays(cal(), { id: "e", startDate: "2027-01-10" }, "2027-01")).toBe(17);
    // Vào 20/1: còn 2 thứ 7 → 3 × 2/5 = 1,2 → 1; công 8 + 1
    expect(employedDays(cal(), { id: "e", startDate: "2027-01-20" }, "2027-01")).toBe(9);
    // Làm tới 15/1: 2 thứ 7 → 1; công 11 + 1
    expect(employedDays(cal(), { id: "e", endDate: "2027-01-15" }, "2027-01")).toBe(12);
  });
  it("số thứ 7 đã chọn không còn khớp (lịch lễ đổi) thì coi như chưa đăng ký", () => {
    const saturdays = { [satKey("e", "2027-01")]: ["2027-01-09", "2027-01-16", "2027-01-23"] };
    expect(saturdayPlan(cal({ saturdays }), E, "2027-01").picked).toHaveLength(3);
    expect(saturdayPlan(cal({ saturdays, holidays: new Set([...H27, "2027-01-30"]) }), E, "2027-01")).toMatchObject({ need: 2, picked: undefined });
    expect(saturdayPlan(cal({ saturdays, holidays: new Set([...H27, "2027-01-23"]) }), E, "2027-01")).toMatchObject({ need: 2, picked: ["2027-01-09", "2027-01-16"] });
  });
  it("hạn đăng ký 25 tháng trước; quá hạn thì chỉ người chưa đăng ký còn chọn được", () => {
    expect(satDeadline({}, "2027-01")).toBe("2026-12-25");
    expect(satDeadline(withRule({}, "2027-01", { ...DEFAULT_RULE, satDeadline: 31 }), "2027-03")).toBe("2027-02-28");
    expect(canPickSaturdays({}, "2027-01", "2026-12-25", true)).toBe(true);
    expect(canPickSaturdays({}, "2027-01", "2026-12-26", true)).toBe(false);
    expect(canPickSaturdays({}, "2027-01", "2026-12-26", false)).toBe(true);
    expect(canPickSaturdays({}, "2027-01", "2027-01-01", false)).toBe(false);
  });
  it("tự xếp: thứ 7 ít người trực trước, tránh ngày đang nghỉ, giữ thứ 7 đã làm", () => {
    const p = saturdayPlan(cal(), E, "2027-01");
    const count = new Map([["2027-01-02", 2], ["2027-01-09", 1], ["2027-01-16", 0], ["2027-01-23", 0], ["2027-01-30", 3]]);
    expect(arrangeSaturdays(p, { count, away: (d) => d === "2027-01-16", today: "2026-12-26" })).toEqual(["2027-01-02", "2027-01-09", "2027-01-23"]);
    expect(count.get("2027-01-23")).toBe(1);
    expect(arrangeSaturdays({ ...p, need: 2 }, { keep: ["2027-01-02", "2027-01-23", "2027-01-30"], count: new Map(), today: "2027-01-10" })).toEqual(["2027-01-02", "2027-01-23"]);
  });
});

describe("số ngày nghỉ", () => {
  const sat = cal({ saturdays: { "e|2027-01": ["2027-01-09", "2027-01-16", "2027-01-23"], "e|2027-02": ["2027-02-13"] } });
  it("chỉ đếm ngày phải làm: bỏ Chủ nhật, ngày lễ, thứ 7 không đăng ký", () => {
    expect(leaveDays(sat, E, R("2027-01-07", "2027-01-11"))).toBe(4); // T5, T6, T7 9/1 (đăng ký), T2
    expect(leaveDays(sat, E, R("2027-01-28", "2027-02-01"))).toBe(3); // T7 30/1 không đăng ký
    expect(leaveDays(cal(), E, R("2027-01-07", "2027-01-11"))).toBe(3); // chưa đăng ký
    expect(leaveDays(sat, E, R("2027-01-30"))).toBe(0);
    expect(leaveDays(sat, E, R("2027-02-03", "2027-02-10"))).toBe(2); // T4 3/2, T4 10/2; 4–9/2 nghỉ Tết
  });
  it("nửa ngày: sáng, chiều, đầu và cuối đơn; nửa ngày rơi vào ngày lễ không trừ thêm", () => {
    expect(leaveDays(cal(), E, R("2027-01-04", "2027-01-04", { startHalf: true }))).toBe(0.5);
    expect(leaveDays(cal(), E, R("2027-01-04", "2027-01-04", { endHalf: true }))).toBe(0.5);
    expect(leaveDays(cal(), E, R("2027-01-04", "2027-01-04", { startHalf: true, endHalf: true }))).toBe(0.5);
    expect(leaveDays(cal(), E, R("2027-01-04", "2027-01-06", { startHalf: true, endHalf: true }))).toBe(2);
    expect(leaveDays(cal(), E, R("2027-02-03", "2027-02-09", { endHalf: true }))).toBe(1);
    expect(leavePeriod({ ...R("2026-12-08"), endHalf: true })).toBe("08/12/2026 (sáng)");
  });
  it("thứ 7 nửa công chỉ có buổi sáng", () => {
    const half = cal({ settings: withRule({}, "2027-01", { ...DEFAULT_RULE, satWork: 0.5 }), saturdays: sat.saturdays });
    expect(leaveDays(half, E, R("2027-01-09"))).toBe(0.5);
    expect(leaveDays(half, E, R("2027-01-09", "2027-01-09", { startHalf: true }))).toBe(0);
    expect(leaveDays(half, E, R("2027-01-08", "2027-01-09", { endHalf: true }))).toBe(1.5);
  });
  it("đơn vắt qua hai tháng: cộng các tháng bằng số ngày của đơn", () => {
    const l = R("2027-01-28", "2027-02-02", { startHalf: true });
    expect([leaveDaysInMonth(sat, E, l, "2027-01"), leaveDaysInMonth(sat, E, l, "2027-02"), leaveDays(sat, E, l)]).toEqual([1.5, 2, 3.5]);
    expect(leaveDaysInMonth(sat, E, l, "2027-03")).toBe(0);
  });
  it("trùng đơn tính theo nửa ngày: sáng và chiều cùng ngày không trùng", () => {
    const am = R("2026-12-08", "2026-12-08", { endHalf: true }), pm = R("2026-12-08", "2026-12-08", { startHalf: true }), full = R("2026-12-08");
    expect(leavesOverlap(am, pm)).toBe(false);
    expect(leavesOverlap(pm, am)).toBe(false);
    expect(leavesOverlap(am, am)).toBe(true);
    expect(leavesOverlap(full, am)).toBe(true);
    expect(leavesOverlap(full, pm)).toBe(true);
    // Đơn dài kết thúc trưa 08/12, đơn sau bắt đầu chiều 08/12
    expect(leavesOverlap({ ...am, startDate: "2026-12-05" }, { ...pm, endDate: "2026-12-10" })).toBe(false);
    expect(leavesOverlap({ ...full, startDate: "2026-12-05" }, { ...pm, endDate: "2026-12-10" })).toBe(true);
    // Tick cả hai ô trong 1 ngày = nghỉ chiều (như trên đơn)
    expect(leavesOverlap({ ...pm, endHalf: true }, pm)).toBe(true);
  });
});

describe("cộng phép", () => {
  it("thử việc không cộng: vào 10/1, chính thức 10/3 → cuối tháng 3 có 1 ngày, cuối năm 10 ngày", () => {
    const b = book({ startDate: "2027-01-10", probationEnd: "2027-03-09" });
    expect(leaveLeft(cal(), b, "2027-03-09").left).toBe(0);
    expect(leaveLeft(cal(), b, "2027-03-31").left).toBe(1);
    expect(leaveLeft(cal(), b, "2027-12-31").left).toBe(10);
  });
  it("vào 20/1, chính thức 20/3 → cộng từ tháng 4, cuối năm 9 ngày", () => {
    const b = book({ startDate: "2027-01-20", probationEnd: "2027-03-19" });
    expect(leaveLeft(cal(), b, "2027-03-31").left).toBe(0);
    expect(leaveLeft(cal(), b, "2027-04-01").left).toBe(1);
    expect(leaveLeft(cal(), b, "2027-12-31").left).toBe(9);
  });
  it("bật cộng phép lúc thử việc thì tính từ ngày vào làm", () => {
    const settings = withRule({ leaveStart: "2027-01" }, "2027-01", { ...DEFAULT_RULE, probationLeave: true });
    expect(leaveLeft(cal({ settings }), book({ startDate: "2027-01-10", probationEnd: "2027-03-09" }), "2027-12-31").left).toBe(12);
  });
  it("đổi số phép / tháng chỉ áp dụng từ tháng mới; ngừng cộng sau ngày nghỉ việc", () => {
    const settings = withRule({ leaveStart: "2027-01" }, "2027-07", { ...DEFAULT_RULE, leavePerMonth: 1.25 });
    expect(leaveLeft(cal({ settings }), book(), "2027-12-31").left).toBe(6 + 7.5);
    expect(leaveLeft(cal(), book({ endDate: "2027-06-20" }), "2027-12-31").left).toBe(6);
  });
  it("thâm niên: đủ mỗi 5 năm thêm 1 ngày / năm, cộng từ ngày đủ", () => {
    expect(seniorityDays("2016-07-01", "2026-06-30")).toBe(1);
    expect(seniorityDays("2016-07-01", "2026-07-01")).toBe(2);
    const b = book({ startDate: "2022-07-10" });
    expect(leaveLeft(cal(), b, "2027-07-09").left).toBe(7);
    expect(leaveLeft(cal(), b, "2027-07-10").left).toBe(8);
    // 2028: đầu năm có sẵn 1 ngày thâm niên; 13 ngày của 2027 chuyển sang
    expect(leaveLeft(cal(), b, "2028-01-31")).toEqual({ left: 13 + 2, old: 13 });
  });
  it("trước tháng bắt đầu tính phép thì chưa có phép", () => expect(leaveLeft(cal(), book(), "2026-12-31").left).toBe(0));
});

describe("phép năm cũ, không ứng trước", () => {
  const opening = [adj(2026, 4)]; // còn 4 ngày của 2026
  it("trừ phép cũ trước; 31/3 còn dùng được, 1/4 thì mất", () => {
    const b = book({}, [L(R("2027-01-04", "2027-01-05"))], opening);
    expect(leaveLeft(cal(), b, "2027-01-31")).toEqual({ left: 3, old: 2 });
    expect(leaveLeft(cal(), b, "2027-03-31")).toEqual({ left: 5, old: 2 });
    expect(leaveLeft(cal(), b, "2027-04-01")).toEqual({ left: 4, old: 0 });
    expect(leaveUsable(cal(), b, "2027-03-31")).toBe(5);
    expect(leaveUsable(cal(), b, "2027-04-01")).toBe(4);
  });
  it("bảng theo tháng cộng đúng: tháng 4 mất phần chưa dùng", () => {
    const y = leaveYear(cal(), book({}, [L(R("2027-01-04", "2027-01-05"))], opening), 2027);
    expect(y.opening).toBe(4);
    expect(y.months.slice(0, 4)).toEqual([
      { month: "2027-01", earned: 1, adjust: 0, used: 2, expired: 0, left: 3 }, { month: "2027-02", earned: 1, adjust: 0, used: 0, expired: 0, left: 4 },
      { month: "2027-03", earned: 1, adjust: 0, used: 0, expired: 0, left: 5 }, { month: "2027-04", earned: 1, adjust: 0, used: 0, expired: 2, left: 4 },
    ]);
    expect(y.months.at(-1)!.left).toBe(12);
    for (const [i, m] of y.months.entries()) expect(m.left).toBe((i ? y.months[i - 1].left : y.opening) + m.earned + m.adjust - m.used - m.expired);
  });
  it("cuối năm tự chuyển hết phần dư sang năm sau", () => {
    const b = book({}, [L(R("2027-06-07", "2027-06-09"))]);
    expect(leaveYear(cal(), b, 2028).opening).toBe(9);
    expect(leaveLeft(cal(), b, "2028-04-01").left).toBe(4);
  });
  it("kéo dài hạn khi phép cũ đã hết hạn thì không sống lại, kéo dài trước hạn thì được", () => {
    const later = (from: string): HrSettings => withRule({}, from, { ...DEFAULT_RULE, leaveExpiryMonth: 6 });
    expect(expiryOf({}, 2027)).toBe("2027-03-31");
    expect(expiryOf(later("2027-03"), 2027)).toBe("2027-06-30");
    expect(expiryOf(later("2027-05"), 2027)).toBe("2027-03-31");
    expect(expiryOf(withRule({}, "2027-01", { ...DEFAULT_RULE, leaveExpiryMonth: 12 }), 2027)).toBe("2027-12-31");
  });
  it("xin quá số còn thì tách: 2 ngày phép, 1 ngày không lương", () => {
    const parts = planLeave(cal(), book(), { type: "ANNUAL", ...R("2027-02-22", "2027-02-24") });
    expect(parts).toEqual([
      { type: "ANNUAL", ...R("2027-02-22", "2027-02-23"), days: 2 },
      { type: "UNPAID", ...R("2027-02-24"), days: 1 },
    ]);
    expect([partDays(parts, "ANNUAL"), partDays(parts, "UNPAID")]).toEqual([2, 1]);
  });
  it("còn nửa ngày phép: ngày đó sáng phép, chiều không lương", () => {
    const b = book({}, [L(R("2027-01-04", "2027-01-04", { endHalf: true }))]);
    expect(planLeave(cal(), b, { type: "ANNUAL", ...R("2027-01-11", "2027-01-12") })).toEqual([
      { type: "ANNUAL", ...R("2027-01-11", "2027-01-11", { endHalf: true }), days: 0.5 },
      { type: "UNPAID", ...R("2027-01-11", "2027-01-12", { startHalf: true }), days: 1.5 },
    ]);
  });
  it("nghỉ lúc thử việc = không lương; loại khác không tách", () => {
    const b = book({ startDate: "2027-01-10", probationEnd: "2027-03-09" });
    expect(planLeave(cal(), b, { type: "ANNUAL", ...R("2027-02-22", "2027-02-23") })).toEqual([{ type: "UNPAID", ...R("2027-02-22", "2027-02-23"), days: 2 }]);
    expect(planLeave(cal(), b, { type: "WEDDING", ...R("2027-02-22", "2027-02-23") })).toHaveLength(1);
  });
  it("đơn vắt qua 31/3: ngày trước hạn trừ phép cũ, ngày sau trừ phép mới", () => {
    // Phép cũ còn 2; phép 2027 đã nghỉ hết 3 ngày của T1–T3; 1/4 được cộng 1
    const b = book({}, [L(R("2027-01-04", "2027-01-06"))], [adj(2026, 4)]); // 4 cũ − 3 = 1 cũ + 3 mới
    expect(leaveLeft(cal(), b, "2027-03-31")).toEqual({ left: 4, old: 1 });
    // T2 29/3 … T6 2/4 = 5 ngày; dùng 1 cũ + 4 mới (3 đã cộng + 1 của tháng 4) → đủ
    expect(planLeave(cal(), b, { type: "ANNUAL", ...R("2027-03-29", "2027-04-02") })).toHaveLength(1);
    // Thêm 1 ngày nữa thì thiếu 1
    expect(partDays(planLeave(cal(), b, { type: "ANNUAL", ...R("2027-03-29", "2027-04-05") }), "UNPAID")).toBe(1);
    // Nghỉ sau hạn thì phép cũ không dùng được
    expect(partDays(planLeave(cal(), b, { type: "ANNUAL", ...R("2027-04-05", "2027-04-09") }), "UNPAID")).toBe(1);
  });
  it("đơn vắt năm: phép chưa dùng của năm cũ + 1 ngày của tháng 1", () => {
    const b = book({ startDate: "2027-11-01" }); // 2 ngày tới cuối 2027
    const parts = planLeave(cal(), b, { type: "ANNUAL", ...R("2027-12-30", "2028-01-04") }); // T5, T6 | T2 3/1, T3 4/1
    expect([partDays(parts, "ANNUAL"), partDays(parts, "UNPAID")]).toEqual([3, 1]);
  });
  it("phép tháng mới cộng giữa đơn: gom thành 2 phần, không xé lẻ", () => {
    const b = book({}, [], []); // T1 có 1 ngày, 1/2 thêm 1
    const parts = planLeave(cal(), b, { type: "ANNUAL", ...R("2027-01-28", "2027-02-02") }); // T5, T6 | T2, T3
    expect(parts.map((p) => [p.type, p.days])).toEqual([["UNPAID", 2], ["ANNUAL", 2]]);
  });
  it("đơn chờ duyệt và đơn đã duyệt của tháng sau được giữ phần", () => {
    // Tháng 3 đã cộng 3 ngày; đơn tháng 6 đã duyệt 6 ngày (đúng bằng số cộng tới tháng 6) → tháng 3 không còn ngày nào
    const june = L(R("2027-06-07", "2027-06-14"));
    expect(leaveUsable(cal(), book({}, [june]), "2027-03-15")).toBe(0);
    expect(leaveUsable(cal(), book({}, [{ ...june, status: "PENDING" }]), "2027-03-15")).toBe(0);
    expect(leaveUsable(cal(), book({}, [{ ...june, endDate: "2027-06-10" }]), "2027-03-15")).toBe(2);
    expect(leaveLeft(cal(), book({}, [june]), "2027-03-15").left).toBe(3);
  });
  it("nghỉ việc: phép còn hiệu lực gồm cả phép cũ chưa hết hạn", () => {
    const b = book({ endDate: "2027-02-20" }, [], [adj(2026, 4)]);
    expect(leaveLeft(cal(), b, "2027-02-20").left).toBe(6);
    expect(leaveLeft(cal(), { ...b, employee: { ...b.employee, endDate: "2027-04-20" } }, "2027-04-20").left).toBe(4);
  });
});

describe("ô tài khoản đăng nhập ở hồ sơ", () => {
  it("giữ tài khoản đã khoá nếu đang gắn với hồ sơ (lưu lại không bị gỡ liên kết)", () => {
    const users = [{ id: "a", active: true }, { id: "b", active: false }, { id: "c", active: false }];
    expect(accountOptions(users, [{ userId: "b" }, {}]).map((u) => u.id)).toEqual(["a", "b"]);
  });
});
