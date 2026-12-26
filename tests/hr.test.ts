import { describe, expect, it } from "vitest";
import { accountOptions, holidaysIn, leaveBalance, leaveDaysInMonth, leavesOverlap, normDays, seniorityDays, workingDays, type Leave } from "@/lib/hr/domain";
import { leavePeriod } from "@/app/(app)/hr/ui";

const L = (p: Partial<Leave>): Leave => ({ id: "l", employeeId: "e", type: "ANNUAL", startDate: "2026-04-23", endDate: "2026-04-25", startHalf: false, endHalf: false, days: 3, status: "APPROVED", createdAt: "", ...p });

describe("nghỉ phép", () => {
  it("ngày công bỏ Chủ nhật, có nửa ngày", () => {
    expect(workingDays("2026-04-23", "2026-04-29")).toBe(6); // T5→T4, bỏ CN 26/4
    expect(workingDays("2026-01-19", "2026-01-19", true)).toBe(0.5);
    expect(workingDays("2026-11-16", "2026-11-17", false, true)).toBe(1.5);
    expect(workingDays("2026-04-26", "2026-04-26")).toBe(0); // Chủ nhật
  });
  it("công định mức tháng (T2–T7)", () => {
    expect(normDays("2026-10")).toBe(27);
    expect(normDays("2026-02")).toBe(24);
  });
  it("đơn kéo qua 2 tháng chia theo ngày công", () => {
    const l = L({ startDate: "2026-11-28", endDate: "2026-12-02", days: 4 }); // T7 28, (CN 29), T2 30, T3 1, T4 2
    expect(leaveDaysInMonth(l, "2026-11")).toBe(2);
    expect(leaveDaysInMonth(l, "2026-12")).toBe(2);
    expect(leaveDaysInMonth(l, "2027-01")).toBe(0);
  });
  it("số dư phép: cộng dồn theo tháng, trừ phép đã duyệt, cộng điều chỉnh", () => {
    const e = { id: "e", startDate: "2025-08-01", annualLeaveDays: 12 };
    const b = leaveBalance(e, [L({ days: 3 }), L({ id: "p", status: "PENDING", days: 1 }), L({ id: "u", type: "UNPAID", days: 2 })], [{ id: "a", employeeId: "e", year: 2026, days: 2, kind: "CARRY" }], "2026-06-15");
    expect(b).toMatchObject({ accrued: 6, entitlement: 12, adjust: 2, used: 3, pending: 1, available: 5, yearEnd: 11 });
    // vào làm giữa năm (sau ngày 15 → tháng đó không tính)
    expect(leaveBalance({ id: "x", startDate: "2026-09-20", annualLeaveDays: 12 }, [], [], "2026-12-31")).toMatchObject({ accrued: 3, entitlement: 3 });
  });
});

describe("nghỉ phép — ca khó (rà 12/2026)", () => {
  it("nghỉ 1 buổi sáng (chỉ tick nửa ngày ở ô Đến ngày) = 0,5 ngày", () => {
    expect(workingDays("2026-12-08", "2026-12-08", false, true)).toBe(0.5);
    expect(workingDays("2026-12-08", "2026-12-08", true, true)).toBe(0.5);
    expect(leavePeriod(L({ startDate: "2026-12-08", endDate: "2026-12-08", endHalf: true }))).toBe("08/12/2026 (sáng)");
  });
  it("số ngày sửa tay chia theo tháng: cộng các tháng luôn bằng số ngày trên đơn", () => {
    // T2 30/11 + T3 1/12, 1 trong 2 ngày chỉ tính nửa
    const l = L({ startDate: "2026-11-30", endDate: "2026-12-01", days: 1.5 });
    expect(leaveDaysInMonth(l, "2026-11") + leaveDaysInMonth(l, "2026-12")).toBe(1.5);
    const h = L({ startDate: "2026-11-30", endDate: "2026-12-01", days: 0.5 });
    expect(leaveDaysInMonth(h, "2026-11") + leaveDaysInMonth(h, "2026-12")).toBe(0.5);
  });
  it("phép năm vắt qua năm mới: mỗi năm chỉ trừ phần ngày của năm đó", () => {
    const e = { id: "e", startDate: "2025-01-01", annualLeaveDays: 12 };
    const l = L({ startDate: "2026-12-30", endDate: "2027-01-05", days: 6 }); // T4 30, T5 31 | T6 1, T7 2, T2 4, T3 5
    expect(leaveBalance(e, [l], [], "2026-12-31")).toMatchObject({ used: 2, yearEnd: 10 });
    expect(leaveBalance(e, [l], [], "2027-01-31")).toMatchObject({ used: 4, yearEnd: 8 });
    expect(leaveBalance(e, [{ ...l, status: "PENDING" }], [], "2027-01-31").pending).toBe(4);
  });
  it("vào làm năm sau thì năm nay chưa có phép", () => {
    expect(leaveBalance({ id: "x", startDate: "2027-03-01", annualLeaveDays: 12 }, [], [], "2026-12-23")).toMatchObject({ accrued: 0, entitlement: 0, yearEnd: 0 });
    expect(leaveBalance({ id: "x", startDate: "2027-03-01", annualLeaveDays: 12 }, [], [], "2027-12-23")).toMatchObject({ entitlement: 10 });
  });
  it("trùng đơn tính theo nửa ngày: sáng và chiều cùng ngày không trùng", () => {
    const am = { startDate: "2026-12-08", endDate: "2026-12-08", startHalf: false, endHalf: true };
    const pm = { startDate: "2026-12-08", endDate: "2026-12-08", startHalf: true, endHalf: false };
    const full = { startDate: "2026-12-08", endDate: "2026-12-08", startHalf: false, endHalf: false };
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

describe("ô tài khoản đăng nhập ở hồ sơ", () => {
  it("giữ tài khoản đã khoá nếu đang gắn với hồ sơ (lưu lại không bị gỡ liên kết)", () => {
    const users = [{ id: "a", active: true }, { id: "b", active: false }, { id: "c", active: false }];
    expect(accountOptions(users, [{ userId: "b" }, {}]).map((u) => u.id)).toEqual(["a", "b"]);
  });
});

describe("ngày lễ, thâm niên, nghỉ việc", () => {
  const tet = new Set(["2027-02-04", "2027-02-05", "2027-02-06", "2027-02-08", "2027-02-09"]);
  it("nghỉ dịp Tết chỉ trừ ngày không phải lễ", () => {
    expect(workingDays("2027-02-04", "2027-02-10", false, false, tet)).toBe(1);
    expect(workingDays("2027-02-04", "2027-02-09", false, false, tet)).toBe(0);
    expect(holidaysIn("2027-02-01", "2027-02-10", tet)).toBe(5);
    // Nửa ngày rơi vào ngày lễ không trừ thêm lần nữa
    expect(workingDays("2027-02-03", "2027-02-09", false, true, tet)).toBe(1);
    expect(normDays("2027-02")).toBe(24); // công định mức vẫn gồm ngày lễ vì hưởng lương
  });
  it("cứ đủ 5 năm cộng 1 ngày phép", () => {
    expect(seniorityDays("2016-07-01", "2026-06-30")).toBe(1);
    expect(seniorityDays("2016-07-01", "2026-07-01")).toBe(2);
    expect(leaveBalance({ id: "x", startDate: "2015-01-01", annualLeaveDays: 12 }, [], [], "2026-12-31")).toMatchObject({ entitlement: 14 });
  });
  it("nghỉ việc: ngừng cộng phép từ tháng nghỉ", () => {
    expect(leaveBalance({ id: "x", startDate: "2024-01-01", endDate: "2026-06-20", annualLeaveDays: 12 }, [], [], "2026-12-31")).toMatchObject({ accrued: 6, entitlement: 6 });
  });
});
