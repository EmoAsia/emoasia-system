import "server-only";
import { audit } from "../data/repo";
import type { Query } from "../data/sql";
import { fmtDate, fmtMonth } from "../domain/dates";
import { accountingSaturday, paySchedule, shiftMonth } from "./calendar";
import { remindOnce } from "./notify";
import { openTours, type CommissionInput } from "./payroll";
import { createDraft, payrollSales, refreshDraft, startMonthOf } from "./payroll-data";
import { hrSql, loadCalendar, loadEmployees, loadPayrolls } from "./repo";

const activeIds = async (q: Query, role: string) => (await q<{ id: string }>("SELECT id FROM app.app_user WHERE active AND role = $1", [role])).map((u) => u.id);
/** Người lập lương (Quản lý; chưa có ai thì Quản trị) và người trả lương (Kế toán; chưa có ai thì người lập) */
export async function payrollTeam(q: Query): Promise<{ managers: string[]; accountants: string[] }> {
  const mgr = await activeIds(q, "MANAGER"), managers = mgr.length ? mgr : await activeIds(q, "ADMIN"), acc = await activeIds(q, "ACCOUNTANT");
  return { managers, accountants: acc.length ? acc : managers };
}

const tourText = (label: string, xs: CommissionInput[]) => (xs.length ? `${xs.length} tour ${label} (${xs.slice(0, 5).map((c) => c.bookingNo).join(", ")}${xs.length > 5 ? "…" : ""})` : "");

/**
 * Lương mỗi ngày: đầu tháng tự lập nháp tháng trước và báo Quản lý + Kế toán; bảng còn nháp thì tính lại; tới hạn chốt, ngày trả mà chưa xong thì nhắc.
 * Cron lỡ một ngày thì hôm sau làm bù; chạy lại trong ngày không báo hai lần.
 */
export async function runPayrollDaily(today: string): Promise<void> {
  const s = await hrSql(), month = shiftMonth(today.slice(0, 7), -1), title = `Lương ${fmtMonth(month)}`;
  const sales = await payrollSales(today);
  const schedule = async (q: Query) => { const cal = await loadCalendar(q); return paySchedule(cal, month, accountingSaturday(cal, await loadEmployees(q))); };

  const drafts = (await loadPayrolls(s.query)).filter((p) => p.status === "DRAFT").reverse();
  for (const p of drafts) await s.tx((q) => refreshDraft(q, p, sales, today));

  const made = await s.tx(async (q) => {
    const { from, pay } = await schedule(q);
    if (today > pay || !(await loadEmployees(q)).length || (await loadPayrolls(q)).some((p) => p.month === month)) return null;
    // Trong kỳ trả lương mà Quản lý đã xoá nháp tháng này (vd. tháng còn trả lương ngoài app) thì không lập lại
    if ((await q("SELECT 1 FROM app.audit_log WHERE entity = 'hr_payroll' AND action = 'delete' AND detail ->> 'month' = $1 AND created_at >= $2::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' LIMIT 1", [month, from])).length) return null;
    const r = await createDraft(q, month, sales, today);
    if (!r) return null;
    const { open, unsettled } = openTours(sales.commissions, await startMonthOf(q, month), month);
    const { managers, accountants } = await payrollTeam(q);
    const text = [`Đã lập nháp lương ${fmtMonth(month)}, trả ngày ${fmtDate(pay)}`, tourText("chưa Hoàn tất", open), tourText("chưa quyết toán", unsettled)].filter(Boolean).join(". ");
    for (const u of new Set([...managers, ...accountants])) await remindOnce(q, u, text, `/hr/payroll/${r.id}`);
    return r;
  });
  if (made) await audit(undefined, "hr_payroll", made.id, "create", { month, employees: made.people, auto: true });

  await s.tx(async (q) => {
    const pr = (await loadPayrolls(q)).find((p) => p.month === month);
    if (!pr || pr.status === "PAID") return;
    const { close, pay } = await schedule(q), { managers, accountants } = await payrollTeam(q), link = `/hr/payroll/${pr.id}`;
    const tell = async (to: string[], text: string) => { for (const u of to) await remindOnce(q, u, text, link); };
    if (pr.status === "DRAFT") {
      if (today >= pay) await tell(managers, `${title}: tới ngày trả ${fmtDate(pay)} mà chưa chốt`);
      else if (today >= close) await tell(managers, `${title} chưa chốt, trả ngày ${fmtDate(pay)}`);
    } else if (today >= pay) await tell(accountants, `${title}: ngày trả ${fmtDate(pay)}, chưa đánh dấu đã trả`);
  });
}
