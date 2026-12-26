import "server-only";
import { randomUUID } from "node:crypto";
import type { Query } from "../data/sql";
import { fmtDate, fmtMonth } from "../domain/dates";
import { arrangeSaturdays, hasChoice, lastDayOf, leaveDays, satKey, saturdayPlan } from "./calendar";
import type { Leave } from "./domain";
import { bookOf, planLeave, type LeavePart } from "./leave";
import { notifyHr } from "./notify";
import { hrInsert, hrUpdate, loadAdjustments, loadCalendar, loadEmployees, loadLeaves, type SaturdayRow } from "./repo";

/** Các cột của một đơn chép sang phần được tách ra */
const shared = (l: Leave) => ({ reason: l.reason, handover: l.handover, handoverToId: l.handoverToId, status: l.status, approverId: l.approverId, decidedAt: l.decidedAt });
export const partCols = (p: LeavePart) => ({ type: p.type, startDate: p.startDate, endDate: p.endDate, startHalf: p.startHalf, endHalf: p.endHalf, days: p.days });

/**
 * Ngày lễ / thứ 7 vừa đổi: tính lại số ngày của đơn còn hiệu lực chạm khoảng [from, to]. Đơn phép năm tăng ngày mà không đủ phép thì tách
 * phần dư sang không lương; đơn không còn ngày phải làm nào thì huỷ. Khoá hồ sơ theo thứ tự id nên không khoá chéo với lúc gửi đơn.
 */
export async function recountLeaves(q: Query, from: string, to: string, employeeId?: string): Promise<number> {
  const ids = (await q<{ employee_id: string }>(
    "SELECT DISTINCT employee_id FROM app.hr_leave WHERE status IN ('PENDING', 'APPROVED') AND start_date <= $2 AND end_date >= $1 AND ($3::uuid IS NULL OR employee_id = $3) ORDER BY employee_id", [from, to, employeeId ?? null],
  )).map((r) => r.employee_id);
  if (!ids.length) return 0;
  await q("SELECT id FROM app.hr_employee WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
  const cal = await loadCalendar(q), employees = await loadEmployees(q), adjustments = await loadAdjustments(q);
  let n = 0;
  for (const id of ids) {
    const e = employees.find((x) => x.id === id)!;
    let live = (await loadLeaves(q, id)).filter((l) => l.status === "PENDING" || l.status === "APPROVED").reverse();
    for (const l of live.filter((x) => x.startDate <= to && x.endDate >= from)) {
      const days = leaveDays(cal, e, l);
      if (days === l.days) continue;
      n++;
      if (!days) {
        await hrUpdate(q, "hr_leave", l.id, { status: "CANCELLED", decisionNote: "Không còn ngày phải làm trong khoảng này" });
        live = live.filter((x) => x.id !== l.id);
        continue;
      }
      const [first, ...rest] = days > l.days ? planLeave(cal, bookOf(e, live, adjustments), l, l.id) : [{ ...l, days }];
      const groupId = rest.length ? (l.groupId ?? randomUUID()) : l.groupId;
      await hrUpdate(q, "hr_leave", l.id, { ...partCols(first), groupId });
      live = live.map((x) => (x.id === l.id ? { ...x, ...partCols(first) } : x));
      for (const p of rest) await hrInsert(q, "hr_leave", { ...shared(l), ...partCols(p), employeeId: id, groupId });
    }
  }
  return n;
}

export const saveSaturdayRow = (q: Query, employeeId: string, month: string, dates: string[], source: SaturdayRow["source"], userId?: string) => q(
  `INSERT INTO app.hr_saturday (employee_id, month, dates, source, updated_by_id) VALUES ($1, $2, $3, $4, $5)
   ON CONFLICT (employee_id, month) DO UPDATE SET dates = EXCLUDED.dates, source = EXCLUDED.source, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`,
  [employeeId, month, JSON.stringify(dates), source, userId ?? null]);

const dayList = (dates: string[]) => dates.map((d) => fmtDate(d).slice(0, 5)).join(", ");

/**
 * Xếp thứ 7 cho người chưa đăng ký đủ của một tháng: thứ 7 ít người cùng phòng trực nhất, tránh ngày đang nghỉ phép.
 * Chạy khi vào tháng (việc hằng ngày) và trước khi tính lương. Báo cho người được xếp nếu tháng đó chưa qua.
 */
export async function fillSaturdays(q: Query, month: string, today: string): Promise<number> {
  const read = async () => {
    const cal = await loadCalendar(q), plans = (await loadEmployees(q)).map((e) => ({ e, p: saturdayPlan(cal, e, month) }));
    return { cal, plans, missing: plans.filter((x) => hasChoice(x.p) && !x.p.picked) };
  };
  if (!(await read()).missing.length) return 0;
  // Khoá rồi đọc lại: người vừa tự đăng ký xong không bị xếp đè
  await q("SELECT id FROM app.hr_employee ORDER BY id FOR UPDATE");
  const { cal, plans, missing } = await read();
  const leaves = (await loadLeaves(q)).filter((l) => l.status === "APPROVED" || l.status === "PENDING");
  const counts = new Map<string, Map<string, number>>();
  for (const { e, p } of plans) {
    const c = counts.get(e.department) ?? counts.set(e.department, new Map()).get(e.department)!;
    for (const d of p.picked ?? []) c.set(d, (c.get(d) ?? 0) + 1);
  }
  for (const { e, p } of missing) {
    const dates = arrangeSaturdays(p, { keep: cal.saturdays[satKey(e.id, month)], count: counts.get(e.department)!, away: (d) => leaves.some((l) => l.employeeId === e.id && l.startDate <= d && l.endDate >= d), today });
    await saveSaturdayRow(q, e.id, month, dates, "AUTO");
    if (lastDayOf(month) >= today) await notifyHr(q, [e.userId], undefined, `App đã xếp thứ 7 đi làm tháng ${fmtMonth(month)}: ${dayList(dates)}. Cần đổi thì báo quản lý`, "/hr");
  }
  await recountLeaves(q, `${month}-01`, lastDayOf(month));
  return missing.length;
}
