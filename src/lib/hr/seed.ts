import "server-only";
import type { Sql } from "../data/sql";
import { computePayslip, normDays } from "./domain";
import { hrInsert } from "./repo";

/** Dữ liệu HR GIẢ cho demo / chạy local: hồ sơ từ tài khoản sẵn có, lương hư cấu, vài đơn nghỉ */
export async function seedHr(s: Sql) {
  const n = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.hr_employee");
  if (n[0].n > 0) return;
  const users = await s.query<{ id: string; name: string; email: string; role: string }>("SELECT id, name, email, role FROM app.app_user WHERE active ORDER BY created_at");
  const dept: Record<string, string> = { SALES: "SALES", SALES_MANAGER: "SALES", MARKETING: "MARKETING", OPERATOR: "OPERATIONS", OPS_MANAGER: "OPERATIONS", MANAGER: "MANAGEMENT", ADMIN: "MANAGEMENT" };
  const title: Record<string, string> = { SALES: "Nhân viên Sales", SALES_MANAGER: "Sales Manager", OPERATOR: "Điều hành tour", OPS_MANAGER: "Ops Manager", MARKETING: "Marketing" };
  const year = new Date().getUTCFullYear();
  const pad = (v: number) => String(v).padStart(2, "0");
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const cur = now.toISOString().slice(0, 7);
  const soon = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  await s.tx(async (q) => {
    // Bảng lương tháng này còn nháp (chưa chốt) để thử sửa / chốt / đánh dấu đã trả
    const curNorm = normDays(cur);
    const curId = await hrInsert(q, "hr_payroll", { month: cur, normDays: curNorm, status: "DRAFT" });
    // Bảng lương tháng trước đã trả (lương hư cấu) để trang Bảng lương có lịch sử
    const norm = normDays(prev);
    const pid = await hrInsert(q, "hr_payroll", { month: prev, normDays: norm, status: "PAID", finalizedAt: `${prev}-28T03:00:00.000Z`, paidAt: `${prev}-28T09:00:00.000Z` });
    let i = 0;
    for (const u of users) {
      if (u.email.endsWith("@example.com")) continue; // đối tác, không phải nhân viên
      i++;
      const probation = i % 4 === 0;
      const eid = await hrInsert(q, "hr_employee", {
        userId: u.id,
        fullName: u.name.replace(/\s*\(.*?\)\s*/g, " ").trim(),
        email: u.email,
        department: dept[u.role] ?? "OTHER",
        title: title[u.role] ?? "Quản lý",
        startDate: `${year - (i % 3 === 0 ? 0 : 1)}-${pad((i % 8) + 1)}-01`,
        baseSalary: 8_000_000 + (i % 5) * 1_000_000,
        salaryRate: probation ? 85 : 100,
        insuranceBase: probation ? null : 5_000_000,
        dependents: i % 3 === 1 ? 1 : 0,
        annualLeaveDays: 12,
        kpiEligible: u.role === "SALES" || u.role === "SALES_MANAGER",
        active: true,
      });
      {
        const base = 8_000_000 + (i % 5) * 1_000_000;
        const unpaid = i % 5 === 2 ? 1 : 0;
        const sales = u.role === "SALES" || u.role === "SALES_MANAGER";
        const extra = { allowance: 500_000, commission: sales ? 1_000_000 + (i % 4) * 650_000 : 0, kpiBonus: sales && i % 3 === 0 ? 300_000 : 0, pit: i % 4 === 2 ? 85_000 : 0 };
        const calc = computePayslip({ baseSalary: base, salaryRate: probation ? 85 : 100, normDays: norm, unpaidDays: unpaid, insuranceBase: probation ? null : 5_000_000, ...extra });
        await hrInsert(q, "hr_payslip", {
          payrollId: pid, employeeId: eid, fullName: u.name.replace(/\s*\(.*?\)\s*/g, " ").trim(), department: dept[u.role] ?? "OTHER", title: title[u.role] ?? "Quản lý",
          baseSalary: base, salaryRate: probation ? 85 : 100, normDays: norm, annualLeaveUsed: 0, annualLeaveBalance: 10, unpaidDays: unpaid,
          dependents: i % 3 === 1 ? 1 : 0, ...extra, ...calc,
        });
      }
      {
        const base = 8_000_000 + (i % 5) * 1_000_000;
        const sales = u.role === "SALES" || u.role === "SALES_MANAGER";
        const extra = { allowance: 500_000, commission: sales ? 800_000 + (i % 3) * 500_000 : 0, kpiBonus: 0, pit: 0 };
        const calc = computePayslip({ baseSalary: base, salaryRate: probation ? 85 : 100, normDays: curNorm, unpaidDays: 0, insuranceBase: probation ? null : 5_000_000, ...extra });
        await hrInsert(q, "hr_payslip", {
          payrollId: curId, employeeId: eid, fullName: u.name.replace(/\s*\(.*?\)\s*/g, " ").trim(), department: dept[u.role] ?? "OTHER", title: title[u.role] ?? "Quản lý",
          baseSalary: base, salaryRate: probation ? 85 : 100, normDays: curNorm, annualLeaveUsed: 0, annualLeaveBalance: 10, unpaidDays: 0,
          dependents: i % 3 === 1 ? 1 : 0, ...extra, ...calc,
        });
      }
      // Đơn nghỉ: chờ duyệt (tuần tới), bị từ chối, đã huỷ
      if (i === 2 || i === 5) {
        await hrInsert(q, "hr_leave", {
          employeeId: eid, type: "ANNUAL", startDate: soon(7 + i), endDate: soon(8 + i), startHalf: false, endHalf: i === 5, days: i === 5 ? 1.5 : 2,
          reason: i === 5 ? "Đưa con đi khám" : "Nghỉ phép năm", handover: "Đồng nghiệp cùng team trực thay", status: "PENDING",
        });
      }
      if (i === 4) {
        await hrInsert(q, "hr_leave", { employeeId: eid, type: "ANNUAL", startDate: soon(-20), endDate: soon(-20), startHalf: true, endHalf: true, days: 0.5, reason: "Việc riêng", status: "REJECTED" });
      }
      if (i === 6) {
        await hrInsert(q, "hr_leave", { employeeId: eid, type: "UNPAID", startDate: soon(3), endDate: soon(3), startHalf: false, endHalf: false, days: 1, reason: "Đổi lịch", status: "CANCELLED" });
      }
      if (i % 2 === 1) {
        const m = pad((i % 9) + 1);
        const day = pad(10 + (i % 9));
        await hrInsert(q, "hr_leave", {
          employeeId: eid, type: i % 4 === 1 ? "ANNUAL" : "UNPAID", startDate: `${year}-${m}-${day}`, endDate: `${year}-${m}-${day}`,
          startHalf: false, endHalf: false, days: 1, reason: "Việc gia đình", handover: "Bàn giao khách cho đồng nghiệp", status: "APPROVED",
        });
      }
      if (i === 3) {
        await hrInsert(q, "hr_leave", {
          employeeId: eid, type: "ANNUAL", startDate: `${year + 1}-01-05`, endDate: `${year + 1}-01-06`, startHalf: false, endHalf: false, days: 2,
          reason: "Về quê", handover: "Nhờ đồng nghiệp follow-up khách", status: "PENDING",
        });
      }
    }
  });
}
