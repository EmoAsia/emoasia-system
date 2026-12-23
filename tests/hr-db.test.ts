import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Server action nhân sự trên PGlite: hai người cùng bấm, dữ liệu trang đã cũ, số âm… (rà 12/2026) */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined }));
import { cancelLeave, createPayroll, decideLeave, deletePayroll, requestLeave, savePayslip, setPayrollStatus } from "@/app/actions/hr";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { User } from "@/lib/domain/types";
import { hrData, hrInsert } from "@/lib/hr/repo";

vi.setConfig({ testTimeout: 30_000 });

let admin: User;
let staff: User;
let empId: string;
const q = async <T = Record<string, unknown>>(text: string, p?: unknown[]) => (await sql()).query<T>(text, p);
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const leave = (o: Record<string, string>) => requestLeave({}, form({ type: "ANNUAL", reason: "Việc riêng", days: "", ...o }));
const mine = () => q<{ id: string; status: string; days: number }>("SELECT id, status, days FROM app.hr_leave WHERE employee_id = $1 ORDER BY start_date, created_at", [empId]);
const as = (u: User) => { S.user = u; };

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN" && u.active)!;
  staff = d.users.find((u) => u.role === "SALES" && u.active)!;
  await hrData(); // nạp hồ sơ mẫu
  empId = (await q<{ id: string }>("SELECT id FROM app.hr_employee WHERE user_id = $1", [staff.id]))[0].id;
}, 120_000);

beforeEach(async () => {
  await q("DELETE FROM app.hr_leave");
  await q("DELETE FROM app.hr_payslip");
  await q("DELETE FROM app.hr_payroll");
  await q("UPDATE app.hr_employee SET start_date = '2020-01-01', annual_leave_days = 12, active = true WHERE id = $1", [empId]);
});

describe("xin nghỉ", () => {
  it("bấm gửi 2 lần liền nhau chỉ tạo 1 đơn", async () => {
    as(staff);
    const r = await Promise.all([leave({ startDate: "2028-03-06", endDate: "2028-03-07" }), leave({ startDate: "2028-03-06", endDate: "2028-03-07" })]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(await mine()).toHaveLength(1);
  });
  it("2 đơn gửi cùng lúc không vượt được số phép còn lại", async () => {
    as(staff);
    const r = await Promise.all([leave({ startDate: "2028-03-06", endDate: "2028-03-14" }), leave({ startDate: "2028-04-03", endDate: "2028-04-11" })]); // 8 + 8 > 12
    expect(r.filter((x) => x.ok)).toHaveLength(1);
  });
  it("số ngày nhập tay không lớn hơn số ngày làm việc trong khoảng", async () => {
    as(staff);
    expect((await leave({ type: "UNPAID", startDate: "2028-03-06", endDate: "2028-03-07", days: "15" })).fieldErrors?.days).toBeTruthy();
    // Chủ nhật: không có ngày làm việc, nhập tay cũng không được
    expect((await leave({ startDate: "2028-03-05", endDate: "2028-03-05", days: "1" })).fieldErrors?.endDate).toBeTruthy();
    // Có ngày lễ → giảm được
    expect(await leave({ startDate: "2028-03-06", endDate: "2028-03-07", days: "1" })).toEqual({ ok: true });
  });
  it("nửa ngày phép + nửa ngày không lương trong cùng 1 ngày", async () => {
    as(staff);
    expect(await leave({ startDate: "2028-03-06", endDate: "2028-03-06", endHalf: "on" })).toEqual({ ok: true });
    expect(await leave({ type: "UNPAID", startDate: "2028-03-06", endDate: "2028-03-06", startHalf: "on" })).toEqual({ ok: true });
    expect((await mine()).map((l) => l.days)).toEqual([0.5, 0.5]);
  });
  it("đơn vắt qua năm mới kiểm tra phép từng năm", async () => {
    as(admin);
    // Năm 2028 còn 2 ngày; nghỉ 2 ngày cuối 2028 (T6 29, T7 30) + 3 ngày đầu 2029 (T2 1, T3 2, T4 3)
    expect(await leave({ employeeId: empId, startDate: "2028-03-06", endDate: "2028-03-16", days: "10" })).toEqual({ ok: true });
    expect((await leave({ employeeId: empId, startDate: "2028-12-28", endDate: "2029-01-03" })).fieldErrors?.days).toContain("2028");
    expect(await leave({ employeeId: empId, startDate: "2028-12-29", endDate: "2029-01-03" })).toEqual({ ok: true });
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
    const [c, d] = await Promise.all([cancelLeave(id), decideLeave(id, true)]);
    expect(c).toEqual({ ok: true });
    expect((await mine())[0].status).toBe("CANCELLED");
    expect(d.error).toBeTruthy();
  });
});

describe("bảng lương", () => {
  const month = "2026-10";
  const status = async (id: string) => (await q<{ status: string }>("SELECT status FROM app.hr_payroll WHERE id = $1", [id]))[0]?.status;
  const slipOf = async (pid: string) => (await q<{ id: string; kpi_bonus: number; commission: number; net: number }>("SELECT * FROM app.hr_payslip WHERE payroll_id = $1 AND employee_id = $2", [pid, empId]))[0];
  const slip = (o: Record<string, string> = {}) => form({ unpaidDays: "0", annualLeaveUsed: "0", annualLeaveBalance: "0", allowance: "0", kpiBonus: "0", commission: "0", socialReview: "0", yearEndBonus: "0", otherTaxable: "0", otherNontaxable: "0", pit: "0", ...o });
  const create = async () => { as(admin); const r = await createPayroll(month); expect(r.error).toBeUndefined(); return r.id!; };

  it("2 người cùng tạo 1 tháng: người sau nhận câu báo, không lỗi trang", async () => {
    as(admin);
    const r = await Promise.all([createPayroll(month), createPayroll(month)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.find((x) => x.error)?.error).toContain("Đã có bảng lương");
  });
  it("trang đã cũ: bảng lương Đã trả không nhảy thẳng về Nháp, Nháp không nhảy thẳng Đã trả", async () => {
    const id = await create();
    expect((await setPayrollStatus(id, "PAID")).error).toBeTruthy();
    expect(await setPayrollStatus(id, "FINAL")).toEqual({ ok: true });
    expect(await setPayrollStatus(id, "PAID")).toEqual({ ok: true });
    expect((await setPayrollStatus(id, "DRAFT")).error).toBeTruthy();
    expect(await status(id)).toBe("PAID");
    // Bỏ đã trả giữ nguyên ngày chốt
    await q("UPDATE app.hr_payroll SET finalized_at = '2026-11-01T03:00:00Z' WHERE id = $1", [id]);
    expect(await setPayrollStatus(id, "FINAL")).toEqual({ ok: true });
    expect((await hrData()).payrolls.find((p) => p.id === id)?.finalizedAt).toBe("2026-11-01T03:00:00.000Z");
    expect(await setPayrollStatus(id, "DRAFT")).toEqual({ ok: true });
  });
  it("chốt trong lúc người khác sửa / xoá: ai tới trước cũng được, kết quả luôn nhất quán", async () => {
    for (let i = 0; i < 6; i++) {
      const id = await create();
      const p = await slipOf(id);
      const [a, b] = await Promise.all([setPayrollStatus(id, "FINAL"), savePayslip(p.id, {}, slip({ allowance: "5000000" }))]);
      expect(a).toEqual({ ok: true });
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
  it("hoa hồng âm (tour lỗ) vẫn sửa được phiếu", async () => {
    const id = await create();
    const p = await slipOf(id);
    expect(await savePayslip(p.id, {}, slip({ commission: "-250000", pit: "85432" }))).toEqual({ ok: true });
    expect((await slipOf(id)).commission).toBe(-250000);
  });
  it("thưởng KPI theo % doanh thu lưu số tròn đồng, khớp với Gross", async () => {
    await q("UPDATE app.hr_employee SET kpi_eligible = true WHERE id = $1", [empId]);
    await q("UPDATE app.kpi_tier SET bonus = 0, bonus_percent = 1");
    await q("UPDATE app.kpi_tier SET min_revenue = 0 WHERE id = (SELECT id FROM app.kpi_tier ORDER BY min_revenue LIMIT 1)");
    await q("UPDATE app.booking SET closed_at = '2026-10-15', land_tour_vn = 12345678, currency = 'VND', status = 'CONFIRMED' WHERE id = (SELECT id FROM app.booking WHERE sales_id = $1 LIMIT 1)", [staff.id]);
    const p = await slipOf(await create());
    expect(p.kpi_bonus).toBeGreaterThan(0);
    expect(p.kpi_bonus % 1).toBe(0);
  });
});
