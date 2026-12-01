import "server-only";
import type { Sql } from "../data/sql";
import { hrInsert } from "./repo";

/** Dữ liệu HR GIẢ cho demo / chạy local: hồ sơ từ tài khoản sẵn có, lương hư cấu, vài đơn nghỉ */
export async function seedHr(s: Sql) {
  const n = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.hr_employee");
  if (n[0].n > 0) return;
  const users = await s.query<{ id: string; name: string; email: string; role: string }>("SELECT id, name, email, role FROM app.app_user WHERE active ORDER BY created_at");
  const dept: Record<string, string> = { SALES: "SALES", SALES_MANAGER: "SALES", MARKETING: "MARKETING", OPERATOR: "OPERATIONS", MANAGER: "MANAGEMENT", ADMIN: "MANAGEMENT" };
  const title: Record<string, string> = { SALES: "Nhân viên Sales", SALES_MANAGER: "Sales Manager", OPERATOR: "Điều hành tour", MARKETING: "Marketing" };
  const year = new Date().getUTCFullYear();
  const pad = (v: number) => String(v).padStart(2, "0");
  await s.tx(async (q) => {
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
