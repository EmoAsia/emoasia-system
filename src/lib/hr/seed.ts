import "server-only";
import type { Sql } from "../data/sql";
import { todayISO } from "../domain/dates";
import { normDays, workingDays, type LeaveType } from "./domain";
import { buildPayroll, payrollSales, writePayroll } from "./payroll-data";
import { hrInsert, loadHolidays } from "./repo";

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
  await s.query(
    "INSERT INTO app.kpi_approval (user_id, month) SELECT id, $1 FROM app.app_user WHERE active AND role IN ('SALES', 'SALES_MANAGER') ON CONFLICT DO NOTHING", [prev]);
  const sales = await payrollSales(today, s.query);

  await s.tx(async (q) => {
    const holidays = new Set((await loadHolidays(q)).map((h) => h.date));
    const employee = async (e: Record<string, unknown>, pay: Record<string, unknown>, from = `${year - 1}-01`) => {
      const id = await hrInsert(q, "hr_employee", { dependents: 0, annualLeaveDays: 12, ...e });
      await hrInsert(q, "hr_salary", { employeeId: id, fromMonth: from, ...pay });
      return id;
    };
    const leave = async (employeeId: string, type: LeaveType, startDate: string, endDate: string, status: string, reason: string, o: { startHalf?: boolean; endHalf?: boolean; handover?: string } = {}) => {
      const days = workingDays(startDate, endDate, o.startHalf, o.endHalf, holidays);
      if (days > 0) await hrInsert(q, "hr_leave", { employeeId, type, startDate, endDate, startHalf: !!o.startHalf, endHalf: !!o.endHalf, days, reason, handover: o.handover, status });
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

    // Tháng trước đã trả (có lịch sử), tháng này còn nháp để thử sửa / tính lại / chốt
    for (const [month, status] of [[prev, "PAID"], [cur, "DRAFT"]] as const) {
      const closed = status === "PAID" ? { finalizedAt: `${cur}-01T03:00:00Z`, paidAt: `${cur}-01T09:00:00Z` } : {};
      const id = await hrInsert(q, "hr_payroll", { month, normDays: normDays(month), status, ...closed });
      await writePayroll(q, id, await buildPayroll(q, month, sales));
    }
  });
}
