import "server-only";
import type { Sql } from "../data/sql";
import { todayISO } from "../domain/dates";
import { lastDayOf, leaveDays, normDays, saturdayPlan, shiftMonth } from "./calendar";
import type { LeaveType } from "./domain";
import { buildPayroll, payrollSales, refreshDraft, writePayroll } from "./payroll-data";
import { hrInsert, loadCalendar, loadEmployees } from "./repo";
import { fillSaturdays, recountLeaves, saveSaturdayRow } from "./schedule-data";

/**
 * Dữ liệu HR GIẢ cho demo / chạy local: hồ sơ từ tài khoản sẵn có + vài hồ sơ không có tài khoản cho ca khó
 * (vào làm giữa tháng, hết thử việc giữa tháng, nghỉ việc giữa tháng, nghỉ không lương dài), lương hư cấu.
 * Bảng lương tháng trước (đã trả) và tháng này (nháp) tính bằng đúng hàm của app.
 */
export async function seedHr(s: Sql) {
  const n = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.hr_employee");
  if (n[0].n > 0) return;
  const users = await s.query<{ id: string; name: string; email: string; role: string }>("SELECT id, name, email, role FROM app.app_user WHERE active ORDER BY created_at");
  const dept: Record<string, string> = { SALES: "SALES", SALES_MANAGER: "SALES", MARKETING: "MARKETING", OPERATOR: "OPERATIONS", OPS_MANAGER: "OPERATIONS", ACCOUNTANT: "ACCOUNTING", MANAGER: "MANAGEMENT", ADMIN: "MANAGEMENT" };
  const title: Record<string, string> = { SALES: "Nhân viên Sales", SALES_MANAGER: "Sales Manager", OPERATOR: "Điều hành tour", OPS_MANAGER: "Ops Manager", MARKETING: "Marketing", ACCOUNTANT: "Kế toán" };
  const today = todayISO(), cur = today.slice(0, 7), year = Number(cur.slice(0, 4));
  const prev = new Date(Date.UTC(year, Number(cur.slice(5)) - 2, 1)).toISOString().slice(0, 7);
  const soon = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  // Hoa hồng đọc từ booking mẫu; lấy trước khi mở transaction
  const sales = await payrollSales(today);

  await s.tx(async (q) => {
    // Tính phép từ đầu năm trước để có phép năm cũ, phép hết hạn
    await q("UPDATE app.setting SET value = value || jsonb_build_object('hr', jsonb_build_object('leaveStart', $1::text)) WHERE id = 1", [`${year - 1}-01`]);
    const cal = await loadCalendar(q);
    const employee = async (e: Record<string, unknown>, pay: Record<string, unknown>, from = `${year - 1}-01`) => {
      const id = await hrInsert(q, "hr_employee", { dependents: 0, ...e });
      await hrInsert(q, "hr_salary", { employeeId: id, fromMonth: from, ...pay });
      return id;
    };
    const leave = async (employeeId: string, type: LeaveType, startDate: string, endDate: string, status: string, reason: string, o: { startHalf?: boolean; endHalf?: boolean; handover?: string } = {}) => {
      const range = { startDate, endDate, startHalf: !!o.startHalf, endHalf: !!o.endHalf }, days = leaveDays(cal, { id: employeeId }, range);
      if (days > 0) await hrInsert(q, "hr_leave", { employeeId, type, ...range, days, reason, handover: o.handover, status });
    };

    let i = 0;
    for (const u of users) {
      if (u.email.endsWith("@example.com")) continue; // đối tác, không phải nhân viên
      i++;
      const name = u.name.replace(/\s*\(.*?\)\s*/g, " ").trim();
      const base = 9_000_000 + (i % 5) * 1_500_000;
      const id = await employee(
        {
          userId: u.id, fullName: name, email: u.email, department: dept[u.role] ?? "OTHER", title: title[u.role] ?? "Quản lý",
          startDate: `${year - 1 - (i % 3 === 0 ? 5 : 0)}-${String((i % 8) + 1).padStart(2, "0")}-01`, dependents: i % 3 === 1 ? 1 : 0, kpiEligible: u.role === "SALES" || u.role === "SALES_MANAGER",
          // Một người thiếu tài khoản ngân hàng để thấy cảnh báo khi chốt lương
          ...(i === 4 ? {} : { bankName: "Ngân hàng mẫu", bankAccount: `000${1_000_000 + i}`, bankHolder: name }),
        },
        { baseSalary: base, insuranceBase: 5_700_000, allowance: 1_200_000, allowanceNontax: 730_000, note: "Lúc vào làm" },
      );
      if (i === 1) await hrInsert(q, "hr_salary", { employeeId: id, fromMonth: cur, baseSalary: 28_000_000, insuranceBase: 8_000_000, allowance: 1_500_000, allowanceNontax: 1_200_000, note: "Điều chỉnh hằng năm" });
      // Đơn nghỉ: chờ duyệt (tuần tới), bị từ chối, đã huỷ, đã duyệt
      if (i === 2) await leave(id, "ANNUAL", soon(9), soon(11), "PENDING", "Nghỉ phép năm", { handover: "Đồng nghiệp cùng team trực thay" });
      if (i === 5) await leave(id, "ANNUAL", soon(12), soon(13), "PENDING", "Đưa con đi khám", { endHalf: true, handover: "Đồng nghiệp cùng team trực thay" });
      if (i === 4) await leave(id, "ANNUAL", soon(-20), soon(-20), "REJECTED", "Việc riêng", { startHalf: true });
      if (i === 6) await leave(id, "UNPAID", soon(3), soon(3), "CANCELLED", "Đổi lịch");
      if (i === 3) await leave(id, "WEDDING", `${prev}-08`, `${prev}-10`, "APPROVED", "Cưới");
      if (i % 2 === 1) await leave(id, i % 4 === 1 ? "ANNUAL" : "UNPAID", `${prev}-${10 + i}`, `${prev}-${10 + i}`, "APPROVED", "Việc gia đình", { handover: "Bàn giao khách cho đồng nghiệp" });
    }
    const pay = { baseSalary: 9_000_000, insuranceBase: 5_700_000, allowance: 730_000, allowanceNontax: 730_000 };
    await employee({ fullName: "Nhân viên mẫu A", department: "OPERATIONS", title: "Điều hành tour", startDate: `${cur}-15`, probationEnd: `${year + 1}-03-31`, taxMethod: "FLAT10" }, { ...pay, insuranceBase: null }, cur);
    await employee({ fullName: "Nhân viên mẫu B", department: "SALES", title: "Nhân viên Sales", startDate: `${prev}-01`, probationEnd: `${cur}-10` }, { ...pay, insuranceBase: null }, prev);
    await employee({ fullName: "Nhân viên mẫu C", department: "MARKETING", title: "Marketing", startDate: `${year - 2}-05-01`, endDate: `${cur}-20` }, pay);
    const longLeave = await employee({ fullName: "Nhân viên mẫu D", department: "OPERATIONS", title: "Điều hành tour", startDate: `${year - 6}-05-01` }, pay);
    await leave(longLeave, "UNPAID", `${prev}-03`, `${prev}-22`, "APPROVED", "Chăm người thân ốm");

    // Thứ 7 đi làm: tháng trước, tháng này xếp đủ; tháng tới vài người đã đăng ký, còn lại chờ
    await fillSaturdays(q, prev, today);
    await fillSaturdays(q, cur, today);
    const next = shiftMonth(cur, 1);
    for (const [k, e] of (await loadEmployees(q)).filter((x) => x.userId).entries()) {
      const p = saturdayPlan(cal, e, next);
      if (k % 3 === 0 && p.need) await saveSaturdayRow(q, e.id, next, Array.from({ length: p.need }, (_, j) => p.dates[(j + k) % p.dates.length]).sort(), "SELF", e.userId);
    }
    await recountLeaves(q, `${prev}-01`, lastDayOf(next));
    // Tháng trước có ngày lễ thì một người đi làm ngày lễ (trả thêm %)
    const fest = [...cal.holidays].filter((d) => d.startsWith(prev)).sort()[0];
    if (fest) await hrInsert(q, "hr_holiday_work", { employeeId: longLeave, date: fest, days: 1, note: "Trực điều hành" });

    // Tháng trước đã trả (có lịch sử), tháng này còn nháp để thử sửa / tính lại / chốt
    const work = await loadCalendar(q);
    for (const [month, status] of [[prev, "PAID"], [cur, "DRAFT"]] as const) {
      const closed = status === "PAID" ? { finalizedAt: `${cur}-01T03:00:00Z`, paidAt: `${cur}-01T09:00:00Z` } : {};
      const id = await hrInsert(q, "hr_payroll", { month, normDays: normDays(work, month), status, ...closed });
      if (status === "PAID") { await writePayroll(q, id, await buildPayroll(q, month, sales)); continue; }
      // Kỳ rà soát: lập nháp lúc hoa hồng một tour còn thấp hơn, tính lại thấy số đổi; một tour đã điều chỉnh có lý do
      const done = sales.commissions.filter((c) => c.state === "FINAL" && c.month === month && c.main.amount > 0);
      const before = { ...sales, commissions: sales.commissions.map((c) => (c === done[0] ? { ...c, main: { ...c.main, amount: c.main.amount - 150_000 } } : c)) };
      await writePayroll(q, id, await buildPayroll(q, month, before));
      const [l] = await q<{ employee_id: string; booking_id: string; amount: number }>(
        "SELECT l.employee_id, l.booking_id, l.amount FROM app.hr_payslip_line l JOIN app.hr_payslip s ON s.id = l.payslip_id WHERE s.payroll_id = $1 AND l.kind = 'COMMISSION' AND l.amount > 0 ORDER BY l.booking_id = $2, l.booking_id LIMIT 1", [id, done[0]?.bookingId ?? null]);
      if (l) await hrInsert(q, "hr_commission_adjust", { payrollId: id, employeeId: l.employee_id, bookingId: l.booking_id, kind: "COMMISSION", amount: Math.round((Number(l.amount) * 0.8) / 1000) * 1000, reason: "Đồng nghiệp hỗ trợ chăm khách trong tour" });
      await refreshDraft(q, { id, month }, sales, today);
    }
  });
}
