import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Server action nhân sự trên PGlite: hai người cùng bấm, dữ liệu trang đã cũ, số âm… (rà 12/2026) */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined, forbidWhileImpersonating: async () => null }));
import { addLeaveAdjustment, cancelLeave, decideLeave, requestLeave, saveEmployee, saveSalary } from "@/app/actions/hr";
import { addStateHolidays, deleteHoliday, deleteHolidayWork, saveHoliday, saveHolidayWork, saveHrRules, saveSaturdays } from "@/app/actions/hr-schedule";
import { updateTxn, voidTxn } from "@/app/actions/finance";
import { adjustCommissions, createPayroll, deletePayroll, payPayroll, recalcPayroll, savePayslip, setPayrollStatus, unpayPayroll } from "@/app/actions/hr-payroll";
import { todayISO } from "@/lib/domain/dates";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { User } from "@/lib/domain/types";
import { lastDayOf, saturdayPlan, shiftMonth } from "@/lib/hr/calendar";
import { runHrDaily } from "@/lib/hr/daily";
import { runPayrollDaily } from "@/lib/hr/payroll-daily";
import { hrData, hrInsert, loadCalendar, loadEmployees } from "@/lib/hr/repo";
import { fillSaturdays } from "@/lib/hr/schedule-data";

vi.setConfig({ testTimeout: 30_000 });

/** Form quy định nhân sự với giá trị ban đầu */
const RULE = { leaveStart: "2028-01", satOff: "2", satWork: "1", satDeadline: "25", leavePerMonth: "1", leaveCutoff: "15", leaveExpiryMonth: "3", seniorityYears: "5", holidayPct: "300", payDay: "10", closeDay: "8", probationDays: "60", probationPct: "85", leaverPct: "100" };
let admin: User;
let manager: User;
let staff: User;
let accountant: User;
let empId: string;
const q = async <T = Record<string, unknown>>(text: string, p?: unknown[]) => (await sql()).query<T>(text, p);
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const leave = (o: Record<string, string>) => requestLeave({}, form({ type: "ANNUAL", reason: "Việc riêng", ...o }));
const mine = () => q<{ id: string; status: string; days: number }>("SELECT id, status, days FROM app.hr_leave WHERE employee_id = $1 ORDER BY start_date, created_at", [empId]);
const as = (u: User) => { S.user = u; };

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN" && u.active)!;
  manager = d.users.find((u) => u.role === "MANAGER" && u.active)!;
  staff = d.users.find((u) => u.role === "SALES" && u.active)!;
  accountant = d.users.find((u) => u.role === "ACCOUNTANT" && u.active)!;
  await hrData(); // nạp hồ sơ mẫu
  empId = (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id = $1", [staff.id]))[0].id;
}, 120_000);

beforeEach(async () => {
  await q("DELETE FROM app.hr_leave");
  await q("DELETE FROM app.hr_leave_adjustment");
  await q("DELETE FROM app.notification");
  await q("DELETE FROM app.fin_txn WHERE payroll_id IS NOT NULL");
  await q("DELETE FROM app.hr_payslip");
  await q("DELETE FROM app.hr_payroll");
  await q("DELETE FROM app.hr_saturday");
  await q("DELETE FROM app.hr_holiday_work");
  // Tính phép từ 1/2028: tới tháng 3 có 3 ngày + 1 ngày thâm niên = 4
  await q("UPDATE app.setting SET value = value || '{\"hr\": {\"leaveStart\": \"2028-01\"}}' WHERE id = 1");
  await q("UPDATE app.hr_employee SET start_date = '2020-01-01', probation_end = NULL, end_date = NULL, kpi_eligible = false WHERE id = $1", [empId]);
});

const notices = async (u: User) => (await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 ORDER BY created_at", [u.id])).map((x) => x.text);

describe("xin nghỉ", () => {
  it("bấm gửi 2 lần liền nhau chỉ tạo 1 đơn", async () => {
    as(staff);
    const r = await Promise.all([leave({ startDate: "2028-03-06", endDate: "2028-03-07" }), leave({ startDate: "2028-03-06", endDate: "2028-03-07" })]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(await mine()).toHaveLength(1);
  });
  it("2 đơn gửi cùng lúc không dùng một ngày phép hai lần: phần thiếu tính không lương", async () => {
    as(staff);
    const r = await Promise.all([leave({ startDate: "2028-03-06", endDate: "2028-03-08" }), leave({ startDate: "2028-03-13", endDate: "2028-03-15" })]);
    expect(r.every((x) => x.ok)).toBe(true);
    const sum = async (type: string) => Number((await q<{ n: number }>("SELECT sum(days) AS n FROM app.hr_leave WHERE employee_id = $1 AND type = $2", [empId, type]))[0].n);
    expect([await sum("ANNUAL"), await sum("UNPAID")]).toEqual([4, 2]);
  });
  it("xin quá số phép: tách phần không lương cùng một đơn, duyệt / huỷ cả đơn", async () => {
    as(staff);
    const r = await leave({ startDate: "2028-03-06", endDate: "2028-03-10" }); // 5 ngày, còn 4
    expect(r).toMatchObject({ ok: true });
    expect(r.notice).toContain("1 ngày tính không lương");
    const parts = await q<{ id: string; type: string; days: number; group_id: string }>("SELECT id, type, days, group_id FROM app.hr_leave WHERE employee_id = $1 ORDER BY start_date", [empId]);
    expect(parts.map((p) => [p.type, p.days])).toEqual([["ANNUAL", 4], ["UNPAID", 1]]);
    expect(parts[0].group_id).toBe(parts[1].group_id);
    as(manager);
    expect(await decideLeave(parts[1].id, true)).toMatchObject({ ok: true });
    expect((await mine()).map((l) => l.status)).toEqual(["APPROVED", "APPROVED"]);
    expect((await notices(staff)).at(-1)).toContain("(5 ngày)");
    expect(await cancelLeave(parts[0].id, "Đổi lịch")).toMatchObject({ ok: true });
    expect((await mine()).map((l) => l.status)).toEqual(["CANCELLED", "CANCELLED"]);
  });
  it("nghỉ trong thử việc: phép năm thành không lương", async () => {
    await q("UPDATE app.hr_employee SET start_date = '2028-02-01', probation_end = '2028-03-31' WHERE id = $1", [empId]);
    as(staff);
    await leave({ startDate: "2028-03-06", endDate: "2028-03-07" });
    expect(await q("SELECT type, days FROM app.hr_leave WHERE employee_id = $1", [empId])).toEqual([{ type: "UNPAID", days: 2 }]);
  });
  it("số ngày do app tính (bỏ Chủ nhật, ngày lễ), nhân viên không khai tay được", async () => {
    as(admin);
    expect(await saveHoliday(null, {}, form({ name: "Lễ thử", dateFrom: "2028-03-07", paid: "on" }))).toMatchObject({ ok: true });
    as(staff);
    expect(await leave({ type: "UNPAID", startDate: "2028-03-06", endDate: "2028-03-10", days: "0.5" })).toMatchObject({ ok: true });
    expect((await mine())[0].days).toBe(4);
    expect((await leave({ startDate: "2028-03-05", endDate: "2028-03-05" })).fieldErrors?.endDate).toBeTruthy(); // Chủ nhật
    // Bỏ ngày lễ: đơn còn hiệu lực được tính lại
    as(admin);
    const [h] = (await hrData()).holidays.filter((x) => x.dateFrom === "2028-03-07");
    expect((await deleteHoliday(h.id)).notice).toContain("1 đơn");
    expect((await mine())[0].days).toBe(5);
  });
  it("nửa ngày phép + nửa ngày không lương trong cùng 1 ngày", async () => {
    as(staff);
    expect(await leave({ startDate: "2028-03-06", endDate: "2028-03-06", endHalf: "on" })).toMatchObject({ ok: true });
    expect(await leave({ type: "UNPAID", startDate: "2028-03-06", endDate: "2028-03-06", startHalf: "on" })).toMatchObject({ ok: true });
    expect((await mine()).map((l) => l.days)).toEqual([0.5, 0.5]);
  });
  it("người duyệt và nhân viên nhận thông báo; Quản lý huỷ đơn đã duyệt phải ghi lý do", async () => {
    as(staff);
    await leave({ startDate: "2028-03-06", endDate: "2028-03-06" });
    expect((await notices(manager))[0]).toContain("xin nghỉ");
    expect(await notices(staff)).toEqual([]);
    as(manager);
    const [{ id }] = await mine();
    expect((await decideLeave(id, false)).fieldErrors?.note).toBeTruthy();
    expect(await decideLeave(id, true)).toMatchObject({ ok: true });
    expect((await cancelLeave(id)).fieldErrors?.note).toBeTruthy();
    expect(await cancelLeave(id, "Đổi lịch")).toMatchObject({ ok: true });
    expect((await mine())[0].status).toBe("CANCELLED");
    expect((await notices(staff)).at(-1)).toContain("Đổi lịch");
  });
});

describe("duyệt / huỷ đơn cùng lúc", () => {
  const pending = () => hrInsert(async (t, p) => q(t, p) as never, "hr_leave", { employeeId: empId, type: "ANNUAL", startDate: "2028-03-06", endDate: "2028-03-06", days: 1, reason: "x" });
  it("một người duyệt, một người từ chối: chỉ 1 quyết định được ghi", async () => {
    as(admin);
    const id = await pending();
    const r = await Promise.all([decideLeave(id, true), decideLeave(id, false, "không")]);
    expect(r.filter((x) => "ok" in x && x.ok)).toHaveLength(1);
  });
  it("nhân viên huỷ trong lúc quản lý duyệt: đơn đã huỷ không sống lại", async () => {
    as(admin);
    const id = await pending();
    const [c] = await Promise.all([cancelLeave(id, "Đổi ý"), decideLeave(id, true)]);
    expect(c).toMatchObject({ ok: true });
    expect((await mine())[0].status).toBe("CANCELLED"); // duyệt trước hay sau cũng vậy
    expect((await decideLeave(id, true)).error).toBeTruthy();
  });
});

describe("lịch làm việc", () => {
  const next = shiftMonth(todayISO().slice(0, 7), 1), cur = todayISO().slice(0, 7);
  const plan = async (month: string, id = empId) => { const cal = await loadCalendar(q as never), e = (await loadEmployees(q as never)).find((x) => x.id === id)!; return saturdayPlan(cal, e, month); };
  const sats = async (month: string) => (await q<{ dates: string[]; source: string }>("SELECT dates, source FROM app.hr_saturday WHERE employee_id = $1 AND month = $2", [empId, month]))[0];
  const other = async () => (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id IS NOT NULL AND user_id <> $1 AND user_id <> $2 AND department = 'SALES' LIMIT 1", [staff.id, manager.id]))[0].id;

  it("nhân viên tự chọn đúng số thứ 7 của tháng tới, chỉ của mình", async () => {
    as(staff);
    const p = await plan(next);
    expect((await saveSaturdays(empId, next, p.dates.slice(0, p.need - 1))).error).toContain(`${p.need} thứ 7`);
    expect((await saveSaturdays(empId, next, [...p.dates.slice(1, p.need), `${next}-01`])).error).toBeTruthy();
    expect((await saveSaturdays(await other(), next, p.dates.slice(0, p.need))).error).toContain("quyền");
    expect(await saveSaturdays(empId, next, p.dates.slice(0, p.need))).toMatchObject({ ok: true });
    expect(await sats(next)).toMatchObject({ dates: p.dates.slice(0, p.need), source: "SELF" });
    expect((await saveSaturdays(empId, shiftMonth(next, 1), (await plan(shiftMonth(next, 1))).dates.slice(0, 2))).error).toBeTruthy(); // tháng xa hơn chưa mở
  });
  it("trong tháng: nhân viên không tự đổi, Quản lý đổi được và nhân viên được báo; lương đã chốt thì khoá", async () => {
    const p = await plan(cur), pick = p.dates.slice(-p.need);
    as(staff);
    expect((await saveSaturdays(empId, cur, pick)).error).toContain("quá hạn");
    as(manager);
    expect(await saveSaturdays(empId, cur, pick)).toMatchObject({ ok: true });
    expect((await notices(staff)).at(-1)).toContain("đổi thứ 7 đi làm");
    await q("INSERT INTO app.hr_payroll (month, norm_days, status) VALUES ($1, 24, 'FINAL')", [cur]);
    expect((await saveSaturdays(empId, cur, p.dates.slice(0, p.need))).error).toContain("đã chốt");
  });
  it("trưởng phòng đổi thứ 7 chưa tới của phòng mình; thứ 7 đã qua hoặc phòng khác thì không", async () => {
    const [sm] = (await db()).users.filter((u) => u.role === "SALES_MANAGER" && u.active), past = shiftMonth(cur, -1);
    const ops = (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE department = 'OPERATIONS' AND end_date IS NULL AND start_date < '2026-01-01' LIMIT 1"))[0].id;
    as(sm);
    const n = await plan(next), p = await plan(past);
    expect(await saveSaturdays(empId, next, n.dates.slice(0, n.need))).toMatchObject({ ok: true });
    expect((await saveSaturdays(empId, past, p.dates.slice(0, p.need))).error).toContain("chưa tới");
    expect((await saveSaturdays(ops, next, n.dates.slice(0, n.need))).error).toContain("quyền");
    expect((await sats(next)).source).toBe("MANAGER");
  });
  it("đổi lịch thứ 7 sau khi duyệt đơn: đơn tính lại, thiếu phép thì phần dư thành không lương", async () => {
    // Đơn T2 6/3 – T7 11/3 lúc chưa đăng ký: 5 ngày, có 4 phép + 1 không lương; huỷ bớt để đủ phép
    const at = { employeeId: empId, startDate: "2028-03-07", endDate: "2028-03-11" };
    as(manager);
    expect(await leave(at)).toMatchObject({ ok: true }); // T3–T6: 4 ngày phép
    expect((await mine()).map((l) => l.days)).toEqual([4]);
    expect((await saveSaturdays(empId, "2028-03", ["2028-03-11", "2028-03-18"])).notice).toContain("1 đơn");
    const rows = await q<{ type: string; days: number; status: string; start_date: string }>("SELECT type, days, status, start_date FROM app.hr_leave WHERE employee_id = $1 ORDER BY start_date", [empId]);
    expect(rows).toEqual([{ type: "ANNUAL", days: 4, status: "APPROVED", start_date: "2028-03-07" }, { type: "UNPAID", days: 1, status: "APPROVED", start_date: "2028-03-11" }]);
    // Đổi sang thứ 7 khác: phần thứ 7 không còn phải làm
    await saveSaturdays(empId, "2028-03", ["2028-03-18", "2028-03-25"]);
    expect((await mine()).map((l) => [l.days, l.status])).toEqual([[4, "APPROVED"], [1, "CANCELLED"]]);
  });
  it("vào tháng mà chưa đăng ký: app xếp đủ số, chia đều các thứ 7, báo người được xếp; chạy lại không xếp thêm", async () => {
    await (await sql()).tx((t) => fillSaturdays(t, cur, todayISO()));
    const all = (await loadEmployees(q as never)).filter((e) => e.department === "SALES");
    const count = new Map<string, number>();
    for (const e of all) { const p = await plan(cur, e.id); expect(p.picked).toHaveLength(p.need); if (!e.startDate?.startsWith(cur) && !e.endDate) for (const d of p.picked!) count.set(d, (count.get(d) ?? 0) + 1); }
    expect(Math.max(...count.values()) - Math.min(...count.values())).toBeLessThanOrEqual(2);
    expect(await notices(staff)).toHaveLength(1);
    expect(await (await sql()).tx((t) => fillSaturdays(t, cur, todayISO()))).toBe(0);
  });
  it("lịch lễ đổi làm số thứ 7 không còn khớp: tháng tới phải đăng ký lại", async () => {
    as(staff);
    const p = await plan(next);
    await saveSaturdays(empId, next, p.dates.slice(0, p.need));
    as(admin);
    await saveHoliday(null, {}, form({ name: "Lễ thử", dateFrom: p.dates.at(-1)!, paid: "on" }));
    // Tháng có Tết: thêm 1 ngày lễ là không còn thứ 7 nào phải đi làm → không cần đăng ký
    const after = await plan(next);
    expect(after.need).toBeLessThan(p.need);
    expect(after.picked).toEqual(after.need ? undefined : []);
    await q("DELETE FROM app.holiday WHERE name = 'Lễ thử'");
  });
  it("chỉ Quản lý sửa ngày lễ, quy định, ghi làm ngày lễ", async () => {
    as(staff);
    for (const r of [saveHoliday(null, {}, form({ name: "Thử", dateFrom: "2028-03-07", paid: "on" })), addStateHolidays(2028, {}, form({ pick: "2028-01-01" })), saveHrRules({}, form({})), saveHolidayWork({}, form({ employeeId: empId, date: "2027-01-01", days: "1" }))]) expect((await r).error).toContain("Quản lý");
  });
  it("lấy lịch nhà nước: thêm dòng đã tick, bấm lại không thêm trùng; hai dịp phụ thu xe không chồng ngày", async () => {
    as(admin);
    const f = new FormData();
    for (const d of ["2028-01-01", "2028-01-25"]) f.append("pick", d);
    expect(await addStateHolidays(2028, {}, f)).toMatchObject({ ok: true });
    await addStateHolidays(2028, {}, f);
    const rows = (await hrData()).holidays.filter((h) => h.dateFrom.startsWith("2028"));
    expect(rows.map((h) => [h.name, h.dateFrom, h.dateTo])).toEqual([["Tết Dương lịch", "2028-01-01", "2028-01-01"], ["Tết Nguyên đán", "2028-01-25", "2028-01-29"]]);
    expect((await saveHoliday(null, {}, form({ name: "Trùng", dateFrom: "2028-01-26", surcharge: "PEAK" }))).fieldErrors?.surcharge).toContain("Tết Nguyên đán");
    expect((await saveHoliday(null, {}, form({ name: "Trống", dateFrom: "2028-06-01" }))).fieldErrors?.surcharge).toBeTruthy();
    expect((await saveHoliday(null, {}, form({ name: "Chủ nhật", dateFrom: "2028-06-04", paid: "on" }))).notice).toContain("05/06/2028");
    await q("DELETE FROM app.holiday WHERE date_from >= '2028-01-01'");
  });
  it("đổi quy định áp dụng từ tháng sau, tháng này giữ nguyên; tháng đã chốt lương không đổi được", async () => {
    as(admin);
    const rule = { ...RULE, from: next, satOff: "1" };
    const before = [(await plan(cur)).need, (await plan(next)).need];
    expect(await saveHrRules({}, form(rule))).toMatchObject({ ok: true });
    expect([(await plan(cur)).need, (await plan(next)).need]).toEqual([before[0], before[1] + 1]);
    expect((await saveHrRules({}, form(rule))).error).toContain("Chưa đổi");
    expect((await saveHrRules({}, form({ ...rule, satOff: "9" }))).fieldErrors?.satOff).toBeTruthy();
    expect((await saveHrRules({}, form({ ...rule, leavePerMonth: "" }))).fieldErrors?.leavePerMonth).toBe("Nhập số");
    await q("INSERT INTO app.hr_payroll (month, norm_days, status) VALUES ($1, 24, 'PAID')", [cur]);
    expect((await saveHrRules({}, form({ ...rule, from: cur, satOff: "0" }))).fieldErrors?.from).toContain("đã chốt");
  });
  it("làm ngày lễ vào phiếu lương; bỏ ngày làm thì tính lại", async () => {
    as(admin);
    const fest = "2026-11-24";
    expect((await saveHolidayWork({}, form({ employeeId: empId, date: "2026-11-25", days: "1" }))).fieldErrors?.date).toContain("Không phải ngày lễ");
    expect(await saveHolidayWork({}, form({ employeeId: empId, date: fest, days: "0.5" }))).toMatchObject({ ok: true });
    const id = (await createPayroll("2026-11")).id!;
    const slip = async () => (await q<{ holiday_pay: number; base_salary: number; norm_days: number }>("SELECT holiday_pay, base_salary, norm_days FROM app.hr_payslip WHERE payroll_id = $1 AND employee_id = $2", [id, empId]))[0];
    const p = await slip();
    expect(p.norm_days).toBe(23); // T11/2026: 21 ngày T2–T6 + 4 thứ 7 − 2
    expect(p.holiday_pay).toBe(Math.round((p.base_salary / 23) * 0.5 * 3));
    await deleteHolidayWork((await hrData()).holidayWork[0].id);
    await recalcPayroll(id);
    expect((await slip()).holiday_pay).toBe(0);
  });
  it("lập lương thì xếp nốt thứ 7 cho người chưa đăng ký: nghỉ không lương cả tháng không còn công thứ 7", async () => {
    as(admin);
    await q("INSERT INTO app.hr_leave (employee_id, type, start_date, end_date, days, status) VALUES ($1, 'UNPAID', '2026-10-01', '2026-10-31', 22, 'APPROVED')", [empId]);
    const id = (await createPayroll("2026-10")).id!;
    expect((await q("SELECT norm_days, unpaid_days, actual_days, actual_pay FROM app.hr_payslip WHERE payroll_id = $1 AND employee_id = $2", [id, empId]))[0]).toEqual({ norm_days: 25, unpaid_days: 25, actual_days: 0, actual_pay: 0 });
    expect((await mine())[0].days).toBe(25);
  });
});

describe("việc nhân sự hằng ngày", () => {
  it("nhắc đăng ký thứ 7 trước hạn 3 ngày và đúng hạn, không nhắc người đã đăng ký, chạy lại không nhắc hai lần", async () => {
    const run = async (d: string) => { await runHrDaily(d); await runHrDaily(d); return (await notices(staff)).filter((t) => t.includes("đăng ký")); };
    expect(await run("2028-02-21")).toHaveLength(0);
    expect(await run("2028-02-22")).toEqual(["Trước 25/02/2028: đăng ký 2 thứ 7 đi làm tháng 03/2028"]);
    expect((await run("2028-02-25")).at(-1)).toContain("Hôm nay là hạn");
    await q("INSERT INTO app.hr_saturday (employee_id, month, dates) VALUES ($1, '2028-04', '[\"2028-04-08\", \"2028-04-15\", \"2028-04-22\"]')", [empId]);
    expect(await run("2028-03-25")).toHaveLength(2);
  });
  it("nhắc phép năm cũ sắp hết hạn vào 1/2, 1/3, 15/3", async () => {
    as(admin);
    await addLeaveAdjustment({}, form({ employeeId: empId, year: "2027", days: "4", note: "Phép còn 2027" }));
    const run = async (d: string) => { await runHrDaily(d); return (await notices(staff)).filter((t) => t.includes("ngày phép năm")); };
    expect(await run("2028-01-31")).toHaveLength(0);
    expect(await run("2028-02-01")).toEqual(["Còn 4 ngày phép năm 2027, hết hạn sau 59 ngày (31/03/2028)"]);
    expect(await run("2028-03-01")).toHaveLength(2);
    await leave({ employeeId: empId, startDate: "2028-03-06", endDate: "2028-03-06" });
    expect((await run("2028-03-15")).at(-1)).toContain("Còn 3 ngày");
    expect(lastDayOf("2028-02")).toBe("2028-02-29");
  });
});

describe("bảng lương", () => {
  const month = "2026-10";
  const status = async (id: string) => (await q<{ status: string }>("SELECT status FROM app.hr_payroll WHERE id = $1", [id]))[0]?.status;
  type Slip = { id: string; kpi_bonus: number; commission: number; net: number; allowance: number; actual_days: number; year_end_bonus: number; base_salary: number };
  const slipOf = async (pid: string, e = empId) => (await q<Slip>("SELECT * FROM app.hr_payslip WHERE payroll_id = $1 AND employee_id = $2", [pid, e]))[0];
  const create = async (m = month) => { as(admin); const r = await createPayroll(m); expect(r.error).toBeUndefined(); return r.id!; };
  const fund = async () => (await q<{ id: string }>("SELECT id FROM app.fin_account WHERE currency = 'VND' AND active AND supplier_id IS NULL LIMIT 1"))[0].id;
  const paySlips = async (pid: string) => q<{ amount: number; voided_at: string | null }>("SELECT amount, voided_at FROM app.fin_txn WHERE payroll_id = $1 ORDER BY created_at", [pid]);

  it("2 người cùng tạo 1 tháng: người sau nhận câu báo, không lỗi trang", async () => {
    as(admin);
    const r = await Promise.all([createPayroll(month), createPayroll(month)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.find((x) => x.error)?.error).toContain("Đã có bảng lương");
  });
  it("chỉ nhận tháng có thật, không quá tháng này", async () => {
    as(admin);
    expect((await createPayroll("2026-13")).error).toBeTruthy();
    expect((await createPayroll("2099-01")).error).toBeTruthy();
  });
  it("trang đã cũ: đi đúng từng bước Nháp, Đã chốt, Đã trả", async () => {
    const id = await create(), pay = () => payPayroll(id, {}, form({ date: todayISO(), accountId: acc })), acc = await fund();
    expect((await pay()).error).toBeTruthy();
    expect(await setPayrollStatus(id, "FINAL")).toMatchObject({ ok: true });
    expect(await pay()).toMatchObject({ ok: true });
    expect((await pay()).error).toBeTruthy();
    expect((await setPayrollStatus(id, "DRAFT")).error).toBeTruthy();
    expect(await status(id)).toBe("PAID");
    // Bỏ đã trả giữ nguyên ngày chốt
    await q("UPDATE app.hr_payroll SET finalized_at = '2026-11-01T03:00:00Z' WHERE id = $1", [id]);
    expect(await unpayPayroll(id)).toMatchObject({ ok: true });
    expect((await hrData()).payrolls.find((p) => p.id === id)?.finalizedAt).toBe("2026-11-01T03:00:00.000Z");
    expect(await setPayrollStatus(id, "DRAFT")).toMatchObject({ ok: true });
  });
  it("Đã trả lương ghi 1 khoản chi = tổng thực lĩnh, không huỷ được ở Thu chi; Bỏ đã trả thì huỷ khoản đó", async () => {
    const id = await create();
    await setPayrollStatus(id, "FINAL");
    expect((await payPayroll(id, {}, form({ date: todayISO() }))).fieldErrors?.accountId).toBeTruthy();
    await payPayroll(id, {}, form({ date: todayISO(), accountId: await fund() }));
    const [{ n }] = await q<{ n: number }>("SELECT sum(net) AS n FROM app.hr_payslip WHERE payroll_id = $1 AND net > 0", [id]);
    expect(await paySlips(id)).toEqual([{ amount: Number(n), voided_at: null }]);
    const [{ id: txn }] = await q<{ id: string }>("SELECT id FROM app.fin_txn WHERE payroll_id = $1", [id]);
    expect((await voidTxn({ id: txn }, "thử")).error).toContain("Bảng lương");
    expect((await updateTxn(txn, {}, form({ date: "2026-12-01" }))).error).toContain("Bảng lương");
    await unpayPayroll(id);
    expect((await paySlips(id)).every((x) => x.voided_at)).toBe(true);
    // Trả lại lần nữa vẫn được (khoản cũ đã huỷ), nháp từng trả thì không xoá được
    expect(await payPayroll(id, {}, form({ date: todayISO(), accountId: await fund() }))).toMatchObject({ ok: true });
    await unpayPayroll(id);
    await setPayrollStatus(id, "DRAFT");
    expect((await deletePayroll(id)).error).toBeTruthy();
  });
  it("chốt trong lúc người khác sửa / xoá: ai tới trước cũng được, kết quả luôn nhất quán", async () => {
    for (let i = 0; i < 4; i++) {
      const id = await create();
      const p = await slipOf(id);
      const [a, b] = await Promise.all([setPayrollStatus(id, "FINAL"), savePayslip(p.id, {}, form({ yearEndBonus: "5000000" }))]);
      expect(a).toMatchObject({ ok: true });
      // Sửa bị từ chối (chốt trước) thì phiếu giữ nguyên; sửa được (sửa trước) thì số mới nằm trong bản chốt
      expect((await slipOf(id)).net === p.net).toBe(!!b.error);
      await setPayrollStatus(id, "DRAFT");
      const [c, d] = await Promise.all([setPayrollStatus(id, "FINAL"), deletePayroll(id)]);
      expect([c, d].filter((x) => !x.error)).toHaveLength(1);
      const left = await q<{ status: string }>("SELECT status FROM app.hr_payroll WHERE id = $1", [id]);
      expect(left.map((x) => x.status)).toEqual(d.error ? ["FINAL"] : []);
      await q("DELETE FROM app.hr_payslip WHERE payroll_id = $1", [id]);
      await q("DELETE FROM app.hr_payroll WHERE id = $1", [id]);
    }
  });
  it("Tính lại lấy số mới, giữ khoản nhập tay và ô đã sửa; số đã đổi mà chưa tính lại thì chưa chốt được", async () => {
    const id = await create();
    const p = await slipOf(id);
    expect(await savePayslip(p.id, {}, form({ allowance: "730.000", yearEndBonus: "1.000.000", otherTaxable: "-250.000" }))).toMatchObject({ ok: true });
    expect(await slipOf(id)).toMatchObject({ allowance: 730_000, year_end_bonus: 1_000_000, other_taxable: -250_000 });
    await q("UPDATE app.hr_employee SET start_date = '2026-10-21' WHERE id = $1", [empId]);
    expect((await setPayrollStatus(id, "FINAL")).error).toContain("Tính lại");
    expect(await recalcPayroll(id)).toMatchObject({ ok: true });
    expect(await slipOf(id)).toMatchObject({ actual_days: 9, allowance: 730_000, year_end_bonus: 1_000_000, other_taxable: -250_000 });
    expect(await savePayslip(p.id, {}, form({ allowance: "" }))).toMatchObject({ ok: true }); // xoá trống: về số tự tính
    expect((await slipOf(id)).allowance).not.toBe(730_000);
    expect(await setPayrollStatus(id, "FINAL")).toMatchObject({ ok: true });
    expect((await notices(staff)).at(-1)).toContain("phiếu lương");
    await setPayrollStatus(id, "DRAFT");
    expect(await notices(staff)).toEqual([]);
  });
  it("Quản lý không tự sửa lương, phiếu lương, phép của mình; Quản trị sửa được", async () => {
    const id = await create();
    const mgr = (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id = $1", [manager.id]))[0].id;
    as(manager);
    expect((await savePayslip((await slipOf(id, mgr)).id, {}, form({ yearEndBonus: "9000000" }))).error).toContain("Quản trị");
    expect((await saveSalary(mgr, {}, form({ fromMonth: "2026-10", baseSalary: "99.000.000" }))).error).toContain("Quản trị");
    expect((await addLeaveAdjustment({}, form({ employeeId: mgr, year: "2026", days: "5", note: "thử" }))).error).toContain("Quản trị");
    expect(await saveSalary(empId, {}, form({ fromMonth: "2026-10", baseSalary: "15.000.000" }))).toMatchObject({ ok: true });
    as(admin);
    await recalcPayroll(id);
    expect((await slipOf(id)).base_salary).toBe(15_000_000);
    const [log] = await q<{ detail: { to: { baseSalary: number } } }>("SELECT detail FROM app.audit_log WHERE entity = 'hr_salary' ORDER BY created_at DESC LIMIT 1");
    expect(log.detail.to.baseSalary).toBe(15_000_000);
    await q("DELETE FROM app.hr_salary WHERE employee_id = $1 AND from_month = '2026-10'", [empId]);
  });
  it("sửa hồ sơ không làm mất ngày làm cuối, gỡ được bằng cách để trống", async () => {
    as(admin);
    const base = { fullName: "NV", department: "SALES", userId: staff.id, startDate: "2020-01-01", probationRate: "85", taxMethod: "PROGRESSIVE", dependents: "0" };
    expect(await saveEmployee(empId, {}, form({ ...base, endDate: "2026-10-10" }))).toMatchObject({ ok: true });
    expect(await slipOf(await create())).toMatchObject({ actual_days: 8 }); // 7 ngày T2–T6 + 1 thứ 7
    expect((await saveEmployee(empId, {}, form({ ...base, endDate: "2019-01-01" }))).fieldErrors?.endDate).toBeTruthy();
    expect(await saveEmployee(empId, {}, form({ ...base, endDate: "" }))).toMatchObject({ ok: true });
  });
  it("hoa hồng tour đã trả rồi đổi số: kỳ sau chỉ bù phần chênh", async () => {
    const [b] = await q<{ id: string }>("SELECT id FROM app.booking WHERE status = 'ACTIVE' AND support_sales_id IS NULL ORDER BY code LIMIT 1");
    const snap = (amount: number) => JSON.stringify({ profit: 10_000_000, mainRate: 0.07, supportRate: 0, mainAmount: amount, supportAmount: 0, at: "2026-10-20" });
    await q("UPDATE app.booking SET sales_id = $2, start_date = '2026-10-10', end_date = '2026-10-15', ops_status = 'COMPLETED', commission_snapshot = $3 WHERE id = $1", [b.id, staff.id, snap(700_000)]);
    const line = async (pid: string) => (await q<{ amount: number }>("SELECT l.amount FROM app.hr_payslip_line l JOIN app.hr_payslip s ON s.id = l.payslip_id WHERE s.payroll_id = $1 AND l.booking_id = $2", [pid, b.id])).map((x) => x.amount);
    expect(await line(await create())).toEqual([700_000]);
    expect(await line(await create("2026-11"))).toEqual([]);
    await q("UPDATE app.booking SET commission_snapshot = $2, end_date = '2026-11-02' WHERE id = $1", [b.id, snap(500_000)]);
    const nov = (await q<{ id: string }>("SELECT id FROM app.hr_payroll WHERE month = '2026-11'"))[0].id;
    await recalcPayroll(nov);
    expect(await line(nov)).toEqual([-200_000]);
  });
  /** 1 tour của `staff` kết thúc 15/10/2026, hoa hồng `amount` */
  const tour = async (amount: number, o: { ops?: string; settled?: boolean } = {}) => {
    const [b] = await q<{ id: string; booking_no: string }>("SELECT id, booking_no FROM app.booking WHERE status = 'ACTIVE' AND support_sales_id IS NULL ORDER BY code LIMIT 1");
    const ops = o.ops ?? "COMPLETED", snap = ops === "COMPLETED" ? JSON.stringify({ profit: 10_000_000, mainRate: 0.07, supportRate: 0, mainAmount: amount, supportAmount: 0, at: "2026-10-20" }) : null;
    await q("UPDATE app.booking SET sales_id = $2, start_date = '2026-10-10', end_date = '2026-10-15', ops_status = $4, commission_snapshot = $3, settled_at = $5 WHERE id = $1", [b.id, staff.id, snap, ops, o.settled ? "2026-10-21" : null]);
    return b;
  };
  it("điều chỉnh hoa hồng theo tour: bắt buộc lý do, Tính lại không ghi đè, mở lại rồi Hoàn tất lại vẫn giữ, kỳ sau không trả lại", async () => {
    const b = await tour(700_000), id = await create(), p = await slipOf(id), key = `COMMISSION|${b.id}`, was = p.commission;
    const adjust = (amount: string, reason: string) => adjustCommissions(p.id, {}, form({ [`amount:${key}`]: amount, [`reason:${key}`]: reason }));
    expect((await adjust("500.000", " ")).fieldErrors).toEqual({ [`reason:${key}`]: "Nhập lý do" });
    expect(await adjust("500.000", "Chia lại với sales khác")).toMatchObject({ ok: true });
    expect((await slipOf(id)).commission).toBe(was - 200_000);
    expect(p.net - (await slipOf(id)).net).toBeGreaterThan(0);
    const [log] = await q<{ detail: { tours: unknown[] } }>("SELECT detail FROM app.audit_log WHERE action = 'adjust_commission' ORDER BY created_at DESC LIMIT 1");
    expect(log.detail.tours).toEqual([{ tour: b.booking_no, from: 700_000, to: 500_000, auto: 700_000, reason: "Chia lại với sales khác" }]);

    await tour(900_000);
    expect(await recalcPayroll(id)).toMatchObject({ ok: true });
    expect((await slipOf(id)).commission).toBe(was - 200_000);
    const [run] = (await hrData()).payrolls.find((x) => x.id === id)!.changes;
    expect(run).toMatchObject({ by: admin.name, items: [{ bookingId: b.id, from: 700_000, to: 900_000, kept: 500_000 }] });

    await tour(900_000, { ops: "IN_PROGRESS" });
    await recalcPayroll(id);
    expect((await slipOf(id)).commission).toBe(was - 700_000);
    await tour(900_000);
    await recalcPayroll(id);
    expect((await slipOf(id)).commission).toBe(was - 200_000);
    expect(await setPayrollStatus(id, "FINAL")).toMatchObject({ ok: true });
    expect((await adjust("1", "x")).error).toContain("đã chốt");

    const line = async (pid: string) => (await q<{ amount: number }>("SELECT l.amount FROM app.hr_payslip_line l JOIN app.hr_payslip s ON s.id = l.payslip_id WHERE s.payroll_id = $1 AND l.booking_id = $2", [pid, b.id])).map((x) => x.amount);
    const nov = await create("2026-11");
    expect(await line(nov)).toEqual([]);
    // Mở lại tháng 10, xoá trống = về số app tính
    await setPayrollStatus(id, "DRAFT");
    await adjust("", "");
    expect((await slipOf(id)).commission).toBe(was + 200_000);
    expect(await q("SELECT 1 FROM app.hr_commission_adjust")).toEqual([]);
  });
  it("điều chỉnh, sửa ô, Tính lại, việc ban đêm chạy cùng lúc: không khoá chéo, không mất số nào", async () => {
    const b = await tour(700_000), id = await create(), p = await slipOf(id), key = `COMMISSION|${b.id}`;
    for (let i = 1; i <= 4; i++) {
      const r = await Promise.all([
        recalcPayroll(id), adjustCommissions(p.id, {}, form({ [`amount:${key}`]: String(i * 100_000), [`reason:${key}`]: `Lần ${i}` })), runPayrollDaily("2026-11-05"), savePayslip(p.id, {}, form({ yearEndBonus: String(i * 1_000_000) })), recalcPayroll(id),
      ]);
      expect(r.filter((x) => x && "error" in x)).toEqual([]);
      const now = await slipOf(id), [{ s }] = await q<{ s: number }>("SELECT sum(amount) AS s FROM app.hr_payslip_line WHERE payslip_id = $1 AND kind LIKE 'COMMISSION%'", [now.id]);
      expect(now).toMatchObject({ commission: Number(s), year_end_bonus: i * 1_000_000 });
      expect(now.commission).toBe(p.commission - 700_000 + i * 100_000);
    }
  });
  it("Kế toán: xem mọi phiếu, đánh dấu đã trả / bỏ, không lập, không sửa, không chốt; sales không được gì", async () => {
    const b = await tour(700_000), id = await create(), p = await slipOf(id), acc = await fund();
    const pay = () => payPayroll(id, {}, form({ date: todayISO(), accountId: acc }));
    for (const u of [accountant, staff]) {
      as(u);
      expect((await createPayroll("2026-11")).error).toBeTruthy();
      expect((await recalcPayroll(id)).error).toBeTruthy();
      expect((await savePayslip(p.id, {}, form({ yearEndBonus: "1" }))).error).toBeTruthy();
      expect((await adjustCommissions(p.id, {}, form({ [`amount:COMMISSION|${b.id}`]: "1", [`reason:COMMISSION|${b.id}`]: "x" }))).error).toBeTruthy();
      expect((await setPayrollStatus(id, "FINAL")).error).toBeTruthy();
      expect((await deletePayroll(id)).error).toBeTruthy();
    }
    as(admin);
    await setPayrollStatus(id, "FINAL");
    expect((await notices(accountant)).at(-1)).toContain("Đã chốt lương 10/2026, trả ngày 10/11/2026");
    as(staff);
    expect((await pay()).error).toBeTruthy();
    as(accountant);
    expect((await setPayrollStatus(id, "DRAFT")).error).toBeTruthy();
    expect(await pay()).toMatchObject({ ok: true });
    expect(await status(id)).toBe("PAID");
    as(staff);
    expect((await unpayPayroll(id)).error).toBeTruthy();
    as(accountant);
    expect(await unpayPayroll(id)).toMatchObject({ ok: true });
  });
  it("mỗi đêm: ngày 1 tự lập nháp tháng trước, báo Quản lý + Kế toán kèm tour chưa xong; đêm sau tính lại; tới hạn thì nhắc", async () => {
    const b = await tour(700_000, { ops: "IN_PROGRESS" });
    const about = async (u: User) => (await notices(u)).filter((t) => t.includes("lương 10/2026") || t.includes("Lương 10/2026"));
    await runPayrollDaily("2026-10-31");
    expect(await q("SELECT 1 FROM app.hr_payroll WHERE month = '2026-10'")).toEqual([]);
    await q("DELETE FROM app.hr_payroll");
    await q("DELETE FROM app.audit_log WHERE entity = 'hr_payroll'"); // các test trên có xoá nháp tháng này
    await runPayrollDaily("2026-11-01");
    await runPayrollDaily("2026-11-01");
    const [{ id }] = await q<{ id: string }>("SELECT id FROM app.hr_payroll WHERE month = '2026-10' AND status = 'DRAFT'");
    for (const u of [manager, accountant]) {
      expect(await about(u)).toHaveLength(1);
      expect((await about(u))[0]).toMatch(/^Đã lập nháp lương 10\/2026, trả ngày 10\/11\/2026\. \d+ tour chưa Hoàn tất \(/);
    }
    expect(await about(staff)).toEqual([]);

    // Ô sửa tay còn nguyên, tour Hoàn tất trong kỳ rà soát vào bảng lương này
    as(admin);
    const p = await slipOf(id);
    await savePayslip(p.id, {}, form({ yearEndBonus: "1000000" }));
    await tour(700_000);
    await runPayrollDaily("2026-11-05");
    expect(await slipOf(id)).toMatchObject({ commission: p.commission + 700_000, year_end_bonus: 1_000_000 });
    const run = (await hrData()).payrolls.find((x) => x.id === id)!.changes[0];
    expect(run.by).toBeUndefined();
    expect(run.items).toEqual([expect.objectContaining({ label: expect.stringContaining(b.booking_no), from: 0, to: 700_000 })]);

    expect(await about(manager)).toHaveLength(1);
    await runPayrollDaily("2026-11-06"); // 8/11 Chủ nhật, thứ 7 không ai ở Kế toán làm: hạn chốt lùi về thứ 6
    await runPayrollDaily("2026-11-09");
    expect((await about(manager)).slice(1)).toEqual(["Lương 10/2026 chưa chốt, trả ngày 10/11/2026"]);
    await setPayrollStatus(id, "FINAL");
    await runPayrollDaily("2026-11-10");
    await runPayrollDaily("2026-11-11");
    expect((await about(accountant)).at(-1)).toBe("Lương 10/2026: ngày trả 10/11/2026, chưa đánh dấu đã trả");
    expect((await about(accountant)).filter((t) => t.includes("chưa đánh dấu"))).toHaveLength(1);
    expect(await status(id)).toBe("FINAL");
  });
  it("cron lỡ ngày 1 thì hôm sau lập bù; Quản lý đã xoá nháp thì không lập lại; quá ngày trả thì thôi", async () => {
    await q("INSERT INTO app.audit_log (entity, action, detail, created_at) VALUES ('hr_payroll', 'delete', '{\"month\": \"2026-08\"}', '2026-08-20')"); // xoá bảng lập thử giữa tháng không tính
    await runPayrollDaily("2026-09-20");
    expect(await q("SELECT 1 FROM app.hr_payroll")).toEqual([]);
    await runPayrollDaily("2026-09-03");
    const [{ id }] = await q<{ id: string }>("SELECT id FROM app.hr_payroll WHERE month = '2026-08'");
    as(admin);
    expect(await deletePayroll(id)).toMatchObject({ ok: true });
    await runPayrollDaily("2026-09-04");
    expect(await q("SELECT 1 FROM app.hr_payroll")).toEqual([]);
  });
  it("đổi ngày trả lương, thử việc ở Thông số kinh doanh: kiểm khoảng hợp lệ", async () => {
    as(admin);
    const rule = { ...RULE, from: shiftMonth(todayISO().slice(0, 7), 1) };
    expect((await saveHrRules({}, form({ ...rule, payDay: "29" }))).fieldErrors?.payDay).toBeTruthy();
    expect((await saveHrRules({}, form({ ...rule, closeDay: "11" }))).fieldErrors?.closeDay).toContain("ngày trả lương");
    expect((await saveHrRules({}, form({ ...rule, probationPct: "80" }))).fieldErrors?.probationPct).toBeTruthy();
    expect(await saveHrRules({}, form({ ...rule, payDay: "5", closeDay: "5", probationDays: "30" }))).toMatchObject({ ok: true });
    expect((await hrData()).cal.settings.rules?.at(-1)).toMatchObject({ from: rule.from, payDay: 5, closeDay: 5, probationDays: 30 });
  });
  it("thưởng KPI theo % doanh thu lưu số tròn đồng, khớp với Gross", async () => {
    await q("UPDATE app.hr_employee SET kpi_eligible = true WHERE id = $1", [empId]);
    await q("UPDATE app.kpi_tier SET bonus = 0, bonus_percent = 1");
    await q("UPDATE app.kpi_tier SET min_revenue = 0 WHERE id = (SELECT id FROM app.kpi_tier ORDER BY min_revenue LIMIT 1)");
    await q("UPDATE app.booking SET closed_at = '2026-10-15', land_tour_vn = 12345678, currency = 'VND', status = 'ACTIVE' WHERE id = (SELECT id FROM app.booking WHERE sales_id = $1 LIMIT 1)", [staff.id]);
    const p = await slipOf(await create());
    expect(p.kpi_bonus).toBeGreaterThan(0);
    expect(p.kpi_bonus % 1).toBe(0);
  });
});
