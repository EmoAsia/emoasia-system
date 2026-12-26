import { describe, expect, it } from "vitest";
import { DEFAULT_RULE, accountingSaturday, monthRange, normDays, paidDates, paySchedule, probationEndOf, stateHolidays, withRule, type WorkCalendar } from "@/lib/hr/calendar";
import { salaryAt, type Employee, type Leave, type SalaryLevel } from "@/lib/hr/domain";
import { baseOf, buildPayslip, diffPayslip, editsOf, isEdited, kpiDrops, openTours, payrollChanges, settlePayslip, type CommissionAdjust, type CommissionInput, type NewLine, type PayrollInput, type Payslip } from "@/lib/hr/payroll";
import { payrollWarnings } from "@/lib/hr/payroll-check";
import { incomeTax, insuranceOf, progressiveTax, statutoryAt } from "@/lib/hr/statutory";

/** Tính bảng lương — số hư cấu, tính tay theo tham số 2026 (docs/HR.md) */
const ST = statutoryAt("2026-10");
const EMP: Employee = { id: "e", userId: "u", fullName: "NV", department: "SALES", startDate: "2020-01-01", probationRate: 85, taxMethod: "PROGRESSIVE", dependents: 0, kpiEligible: true };
const LV: SalaryLevel = { id: "s", employeeId: "e", fromMonth: "2020-01", baseSalary: 13_500_000, insuranceBase: 6_000_000, allowance: 0, allowanceNontax: 0 };
/** Đi làm mọi thứ 7 (0 thứ 7 nghỉ), không ngày lễ: tháng 10/2026 đủ 27 công, 500.000 / công */
const FULL: WorkCalendar = { holidays: new Set(), settings: withRule({ leaveStart: "2026-01" }, "2026-01", { ...DEFAULT_RULE, satOff: 0 }), saturdays: {} };
const input = (o: Partial<PayrollInput> = {}): PayrollInput => ({ month: "2026-10", startMonth: "2026-10", cal: FULL, holidayWork: [], leaves: [], adjustments: [], commissions: [], adjusts: [], kpi: new Map(), paid: [], otherSlips: [], ...o });
const make = (e: Partial<Employee> = {}, i: Partial<PayrollInput> = {}, lv: Partial<SalaryLevel> = {}) => {
  const b = buildPayslip({ ...EMP, ...e }, { ...LV, ...lv }, input(i));
  return b && { row: settlePayslip(b.base, {}, {}, ST), lines: b.lines, base: b.base };
};
const leave = (o: Partial<Leave>): Leave => ({ id: "l", employeeId: "e", type: "UNPAID", startDate: "2026-10-05", endDate: "2026-10-07", startHalf: false, endHalf: false, days: 3, status: "APPROVED", createdAt: "", ...o });
const com = (o: Partial<CommissionInput> = {}): CommissionInput => ({ bookingId: "b1", month: "2026-10", state: "FINAL", main: { userId: "u", amount: 1_000_000 }, ...o });
const paid = (o: Partial<NewLine>) => ({ employeeId: "e", kind: "COMMISSION" as const, days: 0, amount: 0, ...o });

describe("công theo thời gian làm việc", () => {
  it("vào làm giữa tháng chỉ trả công từ ngày vào (21/10/2026 → 10/27 công)", () => {
    const { row } = make({ startDate: "2026-10-21" })!;
    expect(row).toMatchObject({ notEmployedDays: 17, actualDays: 10, unpaidDays: 0, actualPay: 5_000_000 });
    expect(row.insurance).toBe(0); // 17 công chưa làm ≥ 14: tháng này chưa đóng BH
  });
  it("vào làm đúng ngày 1, đúng Chủ nhật", () => {
    expect(make({ startDate: "2026-10-01" })!.row.actualDays).toBe(27);
    expect(make({ startDate: "2026-10-04" })!.row).toMatchObject({ notEmployedDays: 3, actualDays: 24 });
  });
  it("nghỉ việc giữa tháng: trả tới ngày cuối + phép chưa nghỉ; đã nghỉ từ tháng trước thì không có phiếu", () => {
    const { row } = make({ endDate: "2026-10-10" })!;
    expect(row).toMatchObject({ actualDays: 9, actualPay: 4_500_000, leavePayout: 5_500_000 }); // 9 công; phép 10 + 1 thâm niên = 11 ngày × 500.000
    expect(make({ endDate: "2026-09-30" })).toBeNull();
    expect(make({ startDate: "2026-11-02" })).toBeNull();
  });
  it("hết thử việc giữa tháng: chia công hai mức, tháng sau đủ lương và đóng BH", () => {
    const { row } = make({ startDate: "2026-08-01", probationEnd: "2026-10-10" })!;
    expect(row).toMatchObject({ probationDays: 9, probationRate: 85, actualPay: 9 * 500_000 * 0.85 + 18 * 500_000, insurance: 630_000 });
    expect(make({ startDate: "2026-08-01", probationEnd: "2026-09-30" })!.row).toMatchObject({ probationDays: 0, actualPay: 13_500_000 });
    expect(make({ startDate: "2026-08-01", probationEnd: "2026-10-31" })!.row).toMatchObject({ actualPay: 11_475_000, insurance: 0 });
  });
  it("nghỉ không lương trong lúc thử việc trừ vào phần thử việc", () => {
    const { row } = make({ startDate: "2026-08-01", probationEnd: "2026-10-10" }, { leaves: [leave({})] })!;
    expect(row).toMatchObject({ unpaidDays: 3, probationDays: 6, actualDays: 24 });
  });
  it("phụ cấp cố định theo công thực tế, phần không chịu thuế theo cùng tỷ lệ", () => {
    expect(make({ startDate: "2026-10-21" }, {}, { allowance: 2_700_000, allowanceNontax: 270_000 })!.row).toMatchObject({ allowance: 1_000_000, allowanceNontax: 100_000 });
  });
  it("phép còn lại trên phiếu không trừ đơn đã duyệt của tháng sau", () => {
    const annual = (o: Partial<Leave>) => leave({ type: "ANNUAL", ...o });
    const ls = [annual({}), annual({ id: "l2", startDate: "2026-12-21", endDate: "2026-12-24", days: 4 })];
    expect(make({}, { leaves: ls })!.row).toMatchObject({ annualLeaveUsed: 3, annualLeaveBalance: 8 }); // 10 tháng + 1 thâm niên − 3
  });
  it("lương theo tháng áp dụng", () => {
    const xs = [LV, { ...LV, id: "s2", fromMonth: "2026-11", baseSalary: 15_000_000 }];
    expect(salaryAt(xs, "e", "2026-10")?.baseSalary).toBe(13_500_000);
    expect(salaryAt(xs, "e", "2026-12")?.baseSalary).toBe(15_000_000);
    expect(salaryAt(xs, "e", "2019-01")?.id).toBe("s");
  });
});

describe("lịch thứ 7, ngày lễ, phép năm (lương 10 triệu, số tính tay)", () => {
  const cal: WorkCalendar = { holidays: paidDates(stateHolidays(2027).map((h) => ({ ...h, id: "" }))), settings: { leaveStart: "2027-01" }, saturdays: { "e|2027-01": ["2027-01-09", "2027-01-16", "2027-01-23"], "e|2027-02": ["2027-02-13"] } };
  const jan = (e: Partial<Employee> = {}, i: Partial<PayrollInput> = {}) => make({ startDate: "2026-01-01", kpiEligible: false, ...e }, { month: "2027-01", startMonth: "2027-01", cal, ...i }, { baseSalary: 10_000_000 })!;
  const lv = (o: Partial<Leave>) => leave({ days: 1, ...o });

  it("T1/2027: 24 công; nghỉ 2 ngày còn 1 phép (1 phép + 1 không lương) → 10tr × 23/24 = 9.583.333", () => {
    expect(normDays(cal, "2027-01")).toBe(24);
    const leaves = [lv({ type: "ANNUAL", startDate: "2027-01-05", endDate: "2027-01-05" }), lv({ id: "l2", startDate: "2027-01-06", endDate: "2027-01-06" })];
    expect(jan({}, { leaves }).row).toMatchObject({ normDays: 24, actualDays: 23, unpaidDays: 1, actualPay: 9_583_333, annualLeaveUsed: 1, annualLeaveBalance: 0 });
  });
  it("vào làm 10/1: 17/24 công; vào 20/1: 9/24 công", () => {
    expect(jan({ startDate: "2027-01-10" }).row).toMatchObject({ notEmployedDays: 7, actualDays: 17, actualPay: 7_083_333 });
    expect(jan({ startDate: "2027-01-20" }).row).toMatchObject({ notEmployedDays: 15, actualDays: 9, actualPay: 3_750_000 });
  });
  it("hết thử việc 15/1: 12 công × 85% (11 ngày T2–T6 + thứ 7 9/1) + 12 công đủ lương", () => {
    expect(jan({ startDate: "2026-12-01", probationEnd: "2027-01-15" }).row).toMatchObject({ probationDays: 12, actualPay: Math.round((10_000_000 / 24) * (12 * 0.85 + 12)) }); // 9.250.000
  });
  it("tháng Tết: 21 công, nghỉ Tết hưởng đủ lương; nghỉ không lương thêm 1 ngày trừ 1/21", () => {
    expect(jan({}, { month: "2027-02" }).row).toMatchObject({ normDays: 21, actualDays: 21, actualPay: 10_000_000 });
    expect(jan({}, { month: "2027-02", leaves: [lv({ startDate: "2027-02-04", endDate: "2027-02-10" })] }).row).toMatchObject({ unpaidDays: 1, actualPay: 9_523_810 });
  });
  it("nghỉ thứ 7 đã đăng ký trừ 1 công; thứ 7 không đăng ký không trừ", () => {
    expect(jan({}, { leaves: [lv({ startDate: "2027-01-09", endDate: "2027-01-09" })] }).row.actualDays).toBe(23);
    expect(jan({}, { leaves: [lv({ startDate: "2027-01-30", endDate: "2027-01-30" })] }).row.actualDays).toBe(24);
  });
  it("làm 1/1 trả thêm 300% lương ngày (thử việc 85%): 1.250.000; ghi sau khi đã lập lương thì trả ở kỳ sau, bỏ thì thu lại", () => {
    const holidayWork = [{ employeeId: "e", date: "2027-01-01", days: 1 }];
    expect(jan({}, { holidayWork })).toMatchObject({ row: { holidayPay: 1_250_000, actualPay: 10_000_000, gross: 11_250_000 }, lines: [{ kind: "HOLIDAY", month: "2027-01", days: 1, amount: 1_250_000 }] });
    expect(jan({ probationEnd: "2027-01-31" }, { holidayWork }).row.holidayPay).toBe(1_062_500);
    const later = { month: "2027-02", otherSlips: [{ employeeId: "e", month: "2027-01", baseSalary: 10_000_000, normDays: 24, actualDays: 24, actualPay: 10_000_000 }] };
    expect(jan({}, { ...later, holidayWork }).row.holidayPay).toBe(1_250_000);
    const was = [paid({ kind: "HOLIDAY", month: "2027-01", days: 1, amount: 1_250_000 })];
    expect(jan({}, { ...later, holidayWork, paid: was }).row.holidayPay).toBe(0);
    expect(jan({}, { ...later, holidayWork: [], paid: was }).row.holidayPay).toBe(-1_250_000);
  });
  it("nghỉ việc 15/1: 12 công + phép còn 1 ngày, phép cũ 4 ngày chưa hết hạn", () => {
    const adjustments = [{ id: "a", employeeId: "e", year: 2026, days: 4 }];
    expect(jan({ endDate: "2027-01-15" }, { adjustments, cal: { ...cal, saturdays: {} } }).row).toMatchObject({ actualDays: 12, annualLeaveBalance: 5, leavePayout: 2_083_333 }); // 5 × 10tr / 24
  });
  it("lương đã chốt rồi mới duyệt đơn cũ: truy trừ ở kỳ sau", () => {
    const otherSlips = [{ employeeId: "e", month: "2027-01", baseSalary: 10_000_000, normDays: 24, actualDays: 24, actualPay: 10_000_000 }];
    expect(jan({}, { month: "2027-02", otherSlips, leaves: [lv({ startDate: "2027-01-18", endDate: "2027-01-19", days: 2 })] }).row).toMatchObject({ unpaidDays: 0, leaveAdjust: -833_333 });
  });
});

describe("hoa hồng, KPI trả đúng một lần", () => {
  it("chỉ lấy tour đã chốt, kết thúc tới hết tháng lương", () => {
    expect(make({}, { commissions: [com({ state: "ESTIMATED" }), com({ bookingId: "b2", month: "2026-11" })] })!.row.commission).toBe(0);
    expect(make({ kpiEligible: false }, { commissions: [com()] })!.lines).toEqual([{ kind: "COMMISSION", bookingId: "b1", month: "2026-10", days: 0, amount: 1_000_000 }]);
  });
  it("tour hoàn tất muộn dồn sang kỳ sau; tour trước kỳ lương đầu tiên không lấy", () => {
    const i = { month: "2026-11", startMonth: "2026-10", commissions: [com(), com({ bookingId: "cu", month: "2026-08" })] };
    expect(make({}, i)!.row.commission).toBe(1_000_000);
  });
  it("tour đã trả rồi dời ngày sang tháng sau: không trả lần hai", () => {
    const i = { month: "2026-11", startMonth: "2026-10", commissions: [com({ month: "2026-11" })], paid: [paid({ bookingId: "b1", month: "2026-10", amount: 1_000_000 })] };
    expect(make({}, i)!.row.commission).toBe(0);
  });
  it("số chốt đổi, booking huỷ, đổi sales: kỳ sau bù trừ phần chênh; tour đang mở lại thì chờ", () => {
    const run = (c: CommissionInput) => make({}, { month: "2026-11", startMonth: "2026-10", commissions: [c], paid: [paid({ bookingId: "b1", amount: 1_000_000 })] })!.row.commission;
    expect(run(com({ main: { userId: "u", amount: 700_000 } }))).toBe(-300_000);
    expect(run(com({ state: "NONE", main: { userId: "u", amount: 0 } }))).toBe(-1_000_000);
    expect(run(com({ main: { userId: "khac", amount: 900_000 } }))).toBe(-1_000_000);
    expect(run(com({ state: "ESTIMATED", main: { userId: "u", amount: 300_000 } }))).toBe(0);
  });
  it("tour về sau khi nghỉ việc trả theo % quy định của tháng nghỉ việc; tour về trước đó trả đủ", () => {
    const cal: WorkCalendar = { ...FULL, settings: withRule(withRule(FULL.settings, "2026-09", { ...DEFAULT_RULE, satOff: 0, leaverPct: 50 }), "2026-10", { ...DEFAULT_RULE, satOff: 0 }) };
    const commissions = [com({ endDate: "2026-10-05", main: { userId: "u", amount: 6_000_001 } }), com({ bookingId: "b2", month: "2026-09", endDate: "2026-09-30" })];
    const pay = (e: Partial<Employee>, more: Partial<PayrollInput> = {}) => make(e, { startMonth: "2026-09", cal, commissions, ...more })!.row.commission;
    expect(pay({ endDate: "2026-09-30" })).toBe(3_000_001 + 1_000_000);
    expect(pay({})).toBe(7_000_001);
    expect(pay({ endDate: "2026-10-02" })).toBe(7_000_001); // nghỉ tháng 10: quy định tháng 10 trả đủ
    // Đã trả 50% ở kỳ trước thì kỳ sau không còn chênh
    expect(make({ endDate: "2026-09-30" }, { startMonth: "2026-09", cal, commissions, paid: [paid({ bookingId: "b1", amount: 3_000_001 }), paid({ bookingId: "b2", amount: 1_000_000 })] })).toBeNull();
  });
  it("người đã nghỉ việc còn hoa hồng: có phiếu 0 công, khấu trừ 10%", () => {
    const { row } = make({ endDate: "2026-09-30" }, { commissions: [com({ main: { userId: "u", amount: 6_000_000 } })] })!;
    expect(row).toMatchObject({ actualDays: 0, actualPay: 0, commission: 6_000_000, taxMethod: "FLAT10", pit: 600_000, net: 5_400_000 });
  });
  it("sales hỗ trợ có dòng riêng", () => {
    const c = com({ main: { userId: "khac", amount: 1 }, support: { userId: "u", amount: 250_000 } });
    expect(make({ kpiEligible: false }, { commissions: [c] })!.lines).toMatchObject([{ kind: "COMMISSION_SUPPORT", amount: 250_000 }]);
  });
  it("KPI: người bật thưởng nhận theo tháng chốt; booking ghi trễ trả thêm, khách huỷ sau khi thưởng thì không thu lại", () => {
    expect(make()!.row.kpiBonus).toBe(0);
    const kpi = new Map([["u|2026-10", 500_000]]);
    expect(make({}, { kpi })!.row.kpiBonus).toBe(500_000);
    expect(make({ kpiEligible: false }, { kpi })!.row.kpiBonus).toBe(0);
    const next = (amount: number, was?: number) => make({}, { month: "2026-11", startMonth: "2026-10", kpi: new Map([["u|2026-10", amount]]), paid: was === undefined ? [] : [paid({ kind: "KPI", month: "2026-10", amount: was })] })!.row.kpiBonus;
    expect(next(500_000, 500_000)).toBe(0);
    expect(next(700_000, 500_000)).toBe(200_000);
    expect(next(500_000, 0)).toBe(500_000); // tháng trước đã xét, chưa đạt bậc
    expect(next(300_000, 500_000)).toBe(0);
    expect(next(500_000)).toBe(0); // tháng 10 chưa bật thưởng: không trả ngược
  });
});

describe("điều chỉnh hoa hồng theo tour", () => {
  const fix = (amount: number): CommissionAdjust => ({ employeeId: "e", bookingId: "b1", kind: "COMMISSION", amount, reason: "Chia lại" });
  /** Kỳ sau: đã trả `was`, tour giờ ra `c` */
  const next = (c: Partial<CommissionInput>, was: { amount: number; autoAmount?: number }[], adjusts: CommissionAdjust[] = []) =>
    make({ kpiEligible: false }, { month: "2026-11", startMonth: "2026-10", commissions: [com(c)], paid: was.map((x) => paid({ bookingId: "b1", ...x })), adjusts })!;
  it("số đã sửa thắng số app tính, dòng giữ cả hai số và lý do; tour khác không đổi", () => {
    const r = make({ kpiEligible: false }, { commissions: [com(), com({ bookingId: "b2", main: { userId: "u", amount: 300_000 } })], adjusts: [fix(800_000)] })!;
    expect(r.row.commission).toBe(1_100_000);
    expect(r.lines).toEqual([
      { kind: "COMMISSION", bookingId: "b1", month: "2026-10", days: 0, amount: 800_000, autoAmount: 1_000_000, reason: "Chia lại" },
      { kind: "COMMISSION", bookingId: "b2", month: "2026-10", days: 0, amount: 300_000 },
    ]);
  });
  it("Tính lại khi tour ra số khác vẫn trả số đã sửa; tour đang mở lại thì chưa trả", () => {
    expect(make({}, { commissions: [com({ main: { userId: "u", amount: 900_000 } })], adjusts: [fix(800_000)] })!.lines[0]).toMatchObject({ amount: 800_000, autoAmount: 900_000 });
    expect(make({}, { commissions: [com({ state: "ESTIMATED" })], adjusts: [fix(800_000)] })!.row.commission).toBe(0);
  });
  it("kỳ sau không tự trả lại phần đã bớt; tour đổi số thì chỉ bù phần đổi thêm", () => {
    const was = [{ amount: 800_000, autoAmount: 1_000_000 }];
    expect(next({}, was).row.commission).toBe(0);
    expect(next({ main: { userId: "u", amount: 900_000 } }, was).row.commission).toBe(-100_000);
    expect(next({ main: { userId: "u", amount: 1_200_000 } }, was).row.commission).toBe(200_000);
  });
  it("tour huỷ / đổi sales sau khi trả: thu lại đúng số đã trả, không phải số app tính", () => {
    for (const amount of [800_000, 1_300_000]) {
      expect(next({ state: "NONE", main: { userId: "u", amount: 0 } }, [{ amount, autoAmount: 1_000_000 }]).row.commission).toBe(-amount);
      expect(next({ main: { userId: "khac", amount: 900_000 } }, [{ amount, autoAmount: 1_000_000 }]).row.commission).toBe(-amount);
    }
  });
  it("dòng bù trừ cũng sửa được (không thu lại): kỳ sau nữa không thu tiếp", () => {
    const c = { main: { userId: "u", amount: 700_000 } };
    expect(next(c, [{ amount: 1_000_000 }]).row.commission).toBe(-300_000);
    expect(next(c, [{ amount: 1_000_000 }], [fix(0)])).toMatchObject({ row: { commission: 0 }, lines: [{ amount: 0, autoAmount: -300_000 }] });
    expect(next(c, [{ amount: 1_000_000 }, { amount: 0, autoAmount: -300_000 }]).row.commission).toBe(0);
  });
  it("tour lỗ đã bỏ qua phần trừ: kỳ sau không trừ lại", () => {
    const c = { main: { userId: "u", amount: -200_000 } };
    expect(next(c, []).row.commission).toBe(-200_000);
    expect(next(c, [{ amount: 0, autoAmount: -200_000 }]).row.commission).toBe(0);
  });
  it("số đổi giữa hai lần tính tách theo tour, nói rõ số đang giữ", () => {
    const tours = new Map([["b1", com({ bookingNo: "EA26-0001", customerName: "Khách A" })]]);
    const line = (amount: number, o: { autoAmount?: number } = {}) => ({ employeeId: "e", kind: "COMMISSION" as const, bookingId: "b1", amount, ...o });
    const run = (a: ReturnType<typeof line>[], b: ReturnType<typeof line>[]) => payrollChanges([{ employeeId: "e", fullName: "NV", kind: "CHANGED", items: [{ label: "Hoa hồng", from: 1, to: 2 }, { label: "Thưởng KPI", from: 0, to: 500_000 }] }], a, b, tours, () => "NV");
    expect(run([line(1_000_000)], [line(1_200_000)])).toEqual([{ name: "NV", label: "Thưởng KPI", from: 0, to: 500_000 }, { name: "NV", label: "Hoa hồng EA26-0001 Khách A", bookingId: "b1", from: 1_000_000, to: 1_200_000 }]);
    expect(run([line(800_000, { autoAmount: 1_000_000 })], [line(800_000, { autoAmount: 900_000 })])[1]).toMatchObject({ from: 1_000_000, to: 900_000, kept: 800_000 });
    expect(run([line(5)], [])[1]).toMatchObject({ from: 5, to: 0 });
  });
});

describe("KPI khi khách huỷ (câu 6)", () => {
  const kpi = (n: number) => new Map([["u|2026-10", n]]);
  it("còn nháp thì trừ ra; đã chốt mà chưa trả thì báo để mở lại; đã trả thì kỳ sau không thu", () => {
    const p: Payslip = { id: "p", payrollId: "r", employeeId: "e", ...make({}, { kpi: kpi(500_000) })!.row };
    const now = { employeeId: "e", row: make({}, { kpi: kpi(300_000) })!.row };
    expect(now.row.kpiBonus).toBe(300_000);
    expect(kpiDrops([p], [now])).toEqual([{ fullName: "NV", from: 500_000, to: 300_000 }]);
    expect(kpiDrops([p], [{ employeeId: "e", row: p }])).toEqual([]);
    expect(make({}, { month: "2026-11", startMonth: "2026-10", kpi: kpi(0), paid: [paid({ kind: "KPI", month: "2026-10", amount: 500_000 })] })!.row.kpiBonus).toBe(0);
  });
});

describe("thử việc (câu 8)", () => {
  it("60 ngày tính cả ngày vào làm: 10/1/2027 → 10/3, 1/1/2027 → 1/3; 0 ngày = không thử việc", () => {
    expect(probationEndOf("2027-01-10", 60)).toBe("2027-03-10");
    expect(probationEndOf("2027-01-01", 60)).toBe("2027-03-01");
    expect(probationEndOf("2027-01-01", 0)).toBeUndefined();
    expect(DEFAULT_RULE).toMatchObject({ probationDays: 60, probationPct: 85 });
  });
});

describe("lịch trả lương", () => {
  const hs = paidDates([...stateHolidays(2026), ...stateHolidays(2027)].map((h) => ({ ...h, id: "" })));
  const cal: WorkCalendar = { holidays: hs, settings: {}, saturdays: { "kt|2027-01": ["2027-01-09", "2027-01-16", "2027-01-23"], "nv|2027-01": ["2027-01-09"] } };
  const kt = { id: "kt", department: "ACCOUNTING" as const }, nv = { id: "nv", department: "SALES" as const };
  const at = (month: string, people: { id: string; department: "ACCOUNTING" | "SALES" }[] = [], c = cal) => paySchedule(c, month, accountingSaturday(c, people));
  it("ngày 10 là ngày làm việc thì giữ nguyên (lương 2/2027 trả thứ Tư 10/3), hạn chốt thứ Hai 8/3", () => expect(at("2027-02")).toEqual({ from: "2027-03-01", close: "2027-03-08", pay: "2027-03-10" }));
  it("10/1/2027 Chủ nhật: lùi về thứ 7 9/1 nếu Kế toán đi làm, không thì thứ Sáu 8/1", () => {
    expect(at("2026-12", [kt]).pay).toBe("2027-01-09");
    expect(at("2026-12", [nv])).toEqual({ from: "2027-01-01", close: "2027-01-08", pay: "2027-01-08" });
  });
  it("10/4/2027 thứ 7: chưa ai ở Kế toán đăng ký thì trả thứ Sáu 9/4", () => expect(at("2027-03", [kt]).pay).toBe("2027-04-09"));
  it("hạn chốt rơi vào Tết (8/2/2027) lùi về trước Tết, ngày trả 10/2 giữ nguyên", () => expect(at("2027-01")).toEqual({ from: "2027-02-01", close: "2027-02-03", pay: "2027-02-10" }));
  it("đổi ngày trả lương áp dụng theo tháng trả", () => {
    const c = { ...cal, settings: withRule({}, "2027-03", { ...DEFAULT_RULE, payDay: 5, closeDay: 4 }) };
    expect(at("2027-01", [], c).pay).toBe("2027-02-10");
    expect(at("2027-02", [], c)).toEqual({ from: "2027-03-01", close: "2027-03-04", pay: "2027-03-05" });
  });
});

describe("phiếu lương đủ khoản, tính tay từ đầu tới cuối", () => {
  it("T1/2027: lương 24tr, phụ cấp 2,4tr (1,2tr miễn thuế), nghỉ 1 phép + 1 việc riêng + 1 không lương, làm 1/1, hoa hồng 5tr, KPI 2tr", () => {
    const cal: WorkCalendar = { holidays: paidDates(stateHolidays(2027).map((h) => ({ ...h, id: "" }))), settings: { leaveStart: "2027-01" }, saturdays: { "e|2027-01": ["2027-01-09", "2027-01-16", "2027-01-23"] } };
    const day = (id: string, d: string, type: Leave["type"]) => leave({ id, type, startDate: d, endDate: d, days: 1 });
    const { row } = (() => {
      const b = buildPayslip({ ...EMP, startDate: "2026-06-01" }, { ...LV, baseSalary: 24_000_000, insuranceBase: 6_000_000, allowance: 2_400_000, allowanceNontax: 1_200_000 }, input({
        month: "2027-01", startMonth: "2027-01", cal, holidayWork: [{ employeeId: "e", date: "2027-01-01", days: 1 }], leaves: [day("a", "2027-01-05", "ANNUAL"), day("b", "2027-01-06", "WEDDING"), day("c", "2027-01-07", "UNPAID")],
        commissions: [com({ month: "2027-01", main: { userId: "u", amount: 5_000_000 } })], kpi: new Map([["u|2027-01", 2_000_000]]),
      }))!;
      return { row: settlePayslip(b.base, {}, {}, statutoryAt("2027-01")) };
    })();
    // 24 công, 1 triệu / công; hưởng 23 công = đi làm 20 + lễ 1 + phép 1 + việc riêng 1
    expect(row).toMatchObject({ normDays: 24, actualDays: 23, unpaidDays: 1, holidayDays: 1, saturdayDays: 3, annualLeaveUsed: 1, personalLeaveDays: 1 });
    // 23tr + phụ cấp 2,3tr (1,15tr miễn thuế) + KPI 2tr + hoa hồng 5tr + làm lễ 3 × 1tr = 35,3tr
    expect(row).toMatchObject({ actualPay: 23_000_000, allowance: 2_300_000, allowanceNontax: 1_150_000, holidayPay: 3_000_000, gross: 35_300_000 });
    // BH 6tr × 10,5% = 630.000. Thuế: 35,3 − 1,15 − 0,63 − 15,5 = 18,02tr → 10tr × 5% + 8,02tr × 10% = 1.302.000
    expect(row).toMatchObject({ insurance: 630_000, pit: 1_302_000, net: 33_368_000 });
  });
});

describe("nghỉ không lương ghi sau khi chốt", () => {
  const otherSlips = [{ employeeId: "e", month: "2026-10", baseSalary: 13_500_000, normDays: 27, actualDays: 27, actualPay: 13_500_000 }];
  it("truy trừ ở kỳ sau theo đơn giá công của tháng đó, không trừ hai lần", () => {
    const late = make({}, { month: "2026-11", startMonth: "2026-10", leaves: [leave({})], otherSlips })!;
    expect(late.row).toMatchObject({ unpaidDays: 0, leaveAdjust: -1_500_000 });
    const again = make({}, { month: "2026-12", startMonth: "2026-10", leaves: [leave({})], otherSlips, paid: [paid({ kind: "LEAVE", leaveId: "l", month: "2026-10", days: 3, amount: -1_500_000 })] })!;
    expect(again.row.leaveAdjust).toBe(0);
  });
  it("huỷ đơn / đổi sang phép năm sau khi đã trừ thì hoàn", () => {
    const was = [paid({ kind: "LEAVE", leaveId: "l", month: "2026-10", days: 3 })];
    const slips = [{ ...otherSlips[0], actualDays: 24, actualPay: 12_000_000 }];
    for (const l of [leave({ status: "CANCELLED" }), leave({ type: "ANNUAL" })]) expect(make({}, { month: "2026-11", startMonth: "2026-10", leaves: [l], otherSlips: slips, paid: was })!.row.leaveAdjust).toBe(1_500_000);
  });
  it("đơn kéo qua 2 tháng chia đúng phần từng tháng", () => {
    const l = leave({ startDate: "2026-10-30", endDate: "2026-11-03", days: 4 }); // T6 30, T7 31 | T2 2, T3 3
    expect(make({}, { leaves: [l] })!.row.unpaidDays).toBe(2);
    expect(make({}, { month: "2026-11", startMonth: "2026-10", leaves: [l], otherSlips, paid: [paid({ kind: "LEAVE", leaveId: "l", month: "2026-10", days: 2 })] })!.row).toMatchObject({ unpaidDays: 2, leaveAdjust: 0 });
  });
});

describe("bảo hiểm", () => {
  it("không hưởng lương từ 14 công thì tháng đó không đóng; dưới 14 đóng đủ tháng", () => {
    expect(insuranceOf(6_000_000, 13, ST)).toEqual({ employee: 630_000, employer: 1_290_000 }); // 10,5% / 21,5%
    expect(insuranceOf(6_000_000, 14, ST)).toEqual({ employee: 0, employer: 0 });
    const { row } = make({}, { leaves: [leave({ startDate: "2026-10-01", endDate: "2026-10-31", days: 27 })] })!;
    expect(row).toMatchObject({ actualDays: 0, insurance: 0, pit: 0, net: 0 });
  });
  it("trần đóng: BHXH, BHYT theo 20 × mức tham chiếu, BHTN theo 20 × lương tối thiểu vùng", () => {
    expect(insuranceOf(80_000_000, 0, ST).employee).toBe(50_600_000 * 0.095 + 80_000_000 * 0.01);
    expect(insuranceOf(200_000_000, 0, ST).employee).toBe(50_600_000 * 0.095 + 106_200_000 * 0.01);
  });
});

describe("thuế TNCN", () => {
  it("biểu 5 bậc", () => {
    expect([0, 10e6, 30e6, 60e6, 100e6, 120e6].map((v) => progressiveTax(v, ST.taxBrackets))).toEqual([0, 500_000, 2_500_000, 8_500_000, 20_500_000, 27_500_000]);
  });
  it("35 triệu, BH 630.000, không người phụ thuộc: 1.387.000; 1 người phụ thuộc giảm tiếp", () => {
    expect(incomeTax({ method: "PROGRESSIVE", taxable: 35e6, insurance: 630_000, dependents: 0 }, ST)).toBe(1_387_000);
    expect(incomeTax({ method: "PROGRESSIVE", taxable: 35e6, insurance: 630_000, dependents: 1 }, ST)).toBe(767_000);
    expect(incomeTax({ method: "PROGRESSIVE", taxable: 14e6, insurance: 630_000, dependents: 0 }, ST)).toBe(0);
  });
  it("khấu trừ 10% từ 5 triệu, tính trên thu nhập chịu thuế; có cam kết thì không trừ", () => {
    expect(incomeTax({ method: "FLAT10", taxable: 4_999_999, insurance: 0, dependents: 0 }, ST)).toBe(0);
    expect(incomeTax({ method: "FLAT10", taxable: 8_000_000, insurance: 0, dependents: 2 }, ST)).toBe(800_000);
    expect(incomeTax({ method: "NONE", taxable: 50e6, insurance: 0, dependents: 0 }, ST)).toBe(0);
  });
  it("phụ cấp miễn thuế và khoản không chịu thuế không vào thu nhập chịu thuế", () => {
    const b = make({}, {}, { baseSalary: 27_000_000, allowance: 1_000_000, allowanceNontax: 1_000_000 })!.base;
    const row = settlePayslip(b, { otherNontaxable: 2_000_000 }, {}, ST);
    expect(row.gross).toBe(30_000_000);
    expect(row.pit).toBe(progressiveTax(27_000_000 - 630_000 - 15_500_000, ST.taxBrackets));
  });
  it("tham số theo kỳ hiệu lực", () => {
    expect(statutoryAt("2026-12").regionMinWage).toBe(5_310_000);
    expect(statutoryAt("2027-03").regionMinWage).toBe(5_700_000);
    expect(statutoryAt("2026-06").flatTaxFrom).toBe(2_000_000);
    expect(statutoryAt("2025-01").fromMonth).toBe("2026-01");
  });
});

describe("sửa tay và tính lại", () => {
  const slip = (): Payslip => ({ id: "p", payrollId: "r", employeeId: "e", ...make({}, { commissions: [com()] }, { allowance: 500_000 })!.row });
  it("ô sửa tay thắng số tự tính, ô khác tính theo", () => {
    const p = slip();
    const row = settlePayslip(baseOf(p), { yearEndBonus: 20_000_000 }, { allowance: 730_000 }, ST);
    expect(row).toMatchObject({ allowance: 730_000, yearEndBonus: 20_000_000 });
    expect(row.pit).toBeGreaterThan(p.pit); // thưởng cuối năm vào thu nhập chịu thuế
    expect(editsOf({ ...p, ...row })).toEqual({ allowance: 730_000 });
  });
  it("trừ thêm ngày nghỉ bằng tay thì phụ cấp, bảo hiểm tính lại; sửa bảo hiểm vẫn giữ phần công ty đóng", () => {
    const p = slip();
    const row = settlePayslip(baseOf(p), {}, { unpaidDays: 14 }, ST);
    expect(row).toMatchObject({ actualDays: 13, insurance: 0, employerInsurance: 0 });
    const keep = settlePayslip(baseOf(p), {}, { unpaidDays: 14, insurance: 630_000 }, ST);
    expect(keep).toMatchObject({ insurance: 630_000, employerInsurance: 1_290_000 });
    expect(isEdited({ ...p, ...keep }, "insurance")).toBe(true);
  });
  it("bảng chênh lệch trước khi tính lại", () => {
    const p = slip();
    expect(diffPayslip(p, settlePayslip(baseOf(p), {}, {}, ST))).toBeNull();
    expect(diffPayslip(p, make({}, {}, { baseSalary: 15_000_000, allowance: 500_000 })!.row)?.items.map((x) => x.label)).toEqual(["Lương cơ bản", "Hoa hồng"]);
    expect(diffPayslip(undefined, make()!.row)?.kind).toBe("NEW");
  });
  it("khoảng tháng qua năm", () => expect(monthRange("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]));
});

describe("danh sách Cần xem", () => {
  const p = (o: Partial<Payslip> = {}): Payslip => ({ id: "p", payrollId: "r", employeeId: "e", ...make()!.row, ...o });
  const run = (o: Partial<Parameters<typeof payrollWarnings>[0]> = {}) =>
    payrollWarnings({ month: "2026-10", startMonth: "2026-10", today: "2026-11-02", slips: [p()], diff: [], employees: [{ ...EMP, hasBank: true }], salaries: [LV], leaves: [], commissions: [], userName: (id) => id, ...o }).map((w) => w.text);
  it("bảng lương sạch thì không nhắc gì", () => expect(run()).toEqual([]));
  it("nhắc từng việc còn thiếu", () => {
    expect(run({ today: "2026-10-20" })[0]).toContain("Chưa hết tháng");
    expect(run({ leaves: [leave({ status: "PENDING" })] })[0]).toContain("chờ duyệt: NV");
    expect(run({ commissions: [com({ state: "ESTIMATED" })] })[0]).toContain("1 tour chưa Hoàn tất");
    expect(run({ idleAdjusts: ["EA26-0001 NV"] })[0]).toContain("chưa áp dụng");
    expect(run({ commissions: [com({})] })[0]).toContain("1 tour chưa quyết toán");
    expect(run({ commissions: [com({ settled: true, main: { userId: "la", amount: 5 } })] })[0]).toContain("chưa có hồ sơ nhân viên: la");
    expect(run({ salaries: [{ ...LV, insuranceBase: undefined }] })[0]).toContain("chưa có lương đóng bảo hiểm");
    expect(run({ salaries: [{ ...LV, insuranceBase: 5_000_000 }] })[0]).toContain("dưới lương tối thiểu vùng 5.310.000");
    expect(run({ slips: [p({ net: -1 })] })[0]).toContain("Thực lĩnh âm");
    expect(run({ employees: [EMP] })[0]).toContain("Thiếu số tài khoản");
  });
  it("tour chờ chốt gồm cả tour các tháng trước còn treo, không gồm tour trước kỳ lương đầu tiên, tour tháng sau, tour đã huỷ", () => {
    const c = (id: string, month: string, state: CommissionInput["state"], settled = false) => com({ bookingId: id, month, state, settled });
    const r = openTours([c("a", "2026-10", "ESTIMATED"), c("b", "2026-09", "FINAL"), c("c", "2026-08", "ESTIMATED"), c("d", "2026-11", "FINAL"), c("e", "2026-10", "FINAL", true), c("f", "2026-10", "NONE")], "2026-09", "2026-10");
    expect([r.open.map((x) => x.bookingId), r.unsettled.map((x) => x.bookingId)]).toEqual([["a"], ["b"]]);
  });
  it("đang thử việc hoặc khấu trừ 10% thì không nhắc đóng bảo hiểm", () => {
    const salaries = [{ ...LV, insuranceBase: undefined }];
    expect(run({ salaries, employees: [{ ...EMP, hasBank: true, probationEnd: "2026-12-31" }] })).toEqual([]);
    expect(run({ salaries, employees: [{ ...EMP, hasBank: true, taxMethod: "FLAT10" }] })).toEqual([]);
  });
});
