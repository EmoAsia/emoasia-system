import { describe, expect, it } from "vitest";
import { computePayslip, leaveBalance, leaveDaysInMonth, normDays, workingDays, type Leave } from "@/lib/hr/domain";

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
    const b = leaveBalance(e, [L({ days: 3 }), L({ id: "p", status: "PENDING", days: 1 }), L({ id: "u", type: "UNPAID", days: 2 })], [{ id: "a", employeeId: "e", year: 2026, days: 2 }], "2026-06-15");
    expect(b).toMatchObject({ accrued: 6, entitlement: 12, adjust: 2, used: 3, pending: 1, available: 5, yearEnd: 11 });
    // vào làm giữa năm (sau ngày 15 → tháng đó không tính)
    expect(leaveBalance({ id: "x", startDate: "2026-09-20", annualLeaveDays: 12 }, [], [], "2026-12-31")).toMatchObject({ accrued: 3, entitlement: 3 });
  });
});

describe("phiếu lương", () => {
  // Số liệu hư cấu (không dùng lương thật), cùng cách tính với phiếu lương mẫu
  it("thử việc 85%, có hoa hồng, không đóng BHXH", () => {
    const p = computePayslip({ baseSalary: 8_000_000, salaryRate: 85, normDays: 25, unpaidDays: 0, commission: 250_000 });
    expect(p).toMatchObject({ actualPay: 6_800_000, gross: 7_050_000, insurance: 0, net: 7_050_000 });
  });
  it("chính thức, KPI + hoa hồng, đóng BHXH 10,5%", () => {
    const p = computePayslip({ baseSalary: 8_000_000, salaryRate: 100, normDays: 25, unpaidDays: 0, kpiBonus: 1_000_000, commission: 2_500_000, insuranceBase: 5_000_000 });
    expect(p).toMatchObject({ actualPay: 8_000_000, gross: 11_500_000, insurance: 525_000, employerInsurance: 1_075_000, net: 10_975_000 });
  });
  it("trừ ngày nghỉ không lương theo công định mức", () => {
    expect(computePayslip({ baseSalary: 8_000_000, salaryRate: 100, normDays: 25, unpaidDays: 2 }).actualPay).toBe(7_360_000);
  });
});
