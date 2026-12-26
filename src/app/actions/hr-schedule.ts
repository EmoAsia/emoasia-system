"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/data/repo";
import { patchSettings } from "@/lib/data/settings-store";
import { sql, type Query } from "@/lib/data/sql";
import { syncTransportCatalog } from "@/lib/data/transport";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { canApproveLeave, canManageHR } from "@/lib/hr/access";
import {
  SURCHARGES, canPickSaturdays, hasChoice, lastDayOf, leaveStartOf, makeupDays, paidDates, ruleAt, saturdayPlan, shiftMonth, stateHolidays, withRule, type Holiday, type HrRule, type HrSettings,
} from "@/lib/hr/calendar";
import { notifyHr } from "@/lib/hr/notify";
import { hrData, hrInsert, hrUpdate, loadCalendar, loadHolidays, loadHrSettings, lockLeaves } from "@/lib/hr/repo";
import { fillSaturdays, recountLeaves, saveSaturdayRow } from "@/lib/hr/schedule-data";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";
import { numField } from "@/lib/zod-num";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

const only = { error: "Chỉ Quản trị / Quản lý" };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}
const done = () => revalidatePath("/", "layout");
const leavesChanged = (n: number) => (n ? `Đã tính lại số ngày của ${n} đơn nghỉ` : undefined);

/** Lịch lễ / quy định đổi trong [from, to]: tháng này có người thừa, thiếu thứ 7 thì xếp lại ngay (tháng tới họ tự đăng ký lại), rồi tính lại đơn nghỉ */
async function calendarChanged(q: Query, from: string, to: string): Promise<number> {
  const today = todayISO(), month = today.slice(0, 7);
  if (from.slice(0, 7) <= month && month <= to.slice(0, 7)) await fillSaturdays(q, month, today);
  return recountLeaves(q, `${from.slice(0, 7)}-01`, lastDayOf(to.slice(0, 7)));
}
/** Hai người sửa lịch lễ cùng lúc thì xếp hàng */
const lockHolidays = async (q: Query) => { await q("LOCK TABLE app.holiday IN SHARE ROW EXCLUSIVE MODE"); return loadHolidays(q); };

/* ---------------- Thứ 7 đi làm ---------------- */

/** Đăng ký thứ 7: nhân viên tự chọn cho tháng tới; sau hạn / trong tháng thì trưởng phòng đổi các thứ 7 chưa tới, Quản lý đổi mọi thứ 7 khi lương tháng đó chưa chốt */
export async function saveSaturdays(employeeId: string, month: string, dates: string[]): Promise<FormState> {
  const me = await requireUser();
  if (!MONTH.test(month) || !Array.isArray(dates) || dates.length > 5) return { error: "Tháng không hợp lệ" };
  const today = todayISO();
  const { employees, payrolls } = await hrData();
  const emp = employees.find((e) => e.id === employeeId);
  if (!emp) return { error: "Không tìm thấy nhân viên" };
  const own = emp.userId === me.id, manage = canManageHR(me), approver = canApproveLeave(me, emp);
  if (!own && !manage && !approver) return { error: "Bạn không có quyền đổi lịch của người này" };
  if (payrolls.some((p) => p.month === month && p.status !== "DRAFT")) return { error: `Lương ${fmtMonth(month)} đã chốt` };
  const picked = [...new Set(dates)].sort();
  const r = await (await sql()).tx(async (q): Promise<{ from: string[]; n: number } | FormState> => {
    await lockLeaves(q, emp.id);
    const cal = await loadCalendar(q), plan = saturdayPlan(cal, emp, month);
    if (!hasChoice(plan)) return { error: "Tháng này không phải chọn thứ 7" };
    if (picked.some((d) => !plan.dates.includes(d))) return { error: "Lịch vừa đổi, tải lại trang" };
    if (picked.length !== plan.need) return { error: `Chọn đúng ${plan.need} thứ 7` };
    const was = plan.picked ?? [];
    if (!manage) {
      if (own && !canPickSaturdays(cal.settings, month, today, !!plan.picked)) return { error: "Đã quá hạn đăng ký, nhờ quản lý đổi" };
      if (!own && plan.dates.some((d) => d <= today && was.includes(d) !== picked.includes(d))) return { error: "Chỉ đổi được thứ 7 chưa tới" };
    }
    await saveSaturdayRow(q, emp.id, month, picked, own ? "SELF" : "MANAGER", me.id);
    const n = await recountLeaves(q, `${month}-01`, lastDayOf(month), emp.id);
    if (!own) await notifyHr(q, [emp.userId], me.id, `${me.name} đổi thứ 7 đi làm tháng ${fmtMonth(month)} của bạn: ${picked.map((d) => fmtDate(d).slice(0, 5)).join(", ")}`, "/hr");
    return { from: was, n };
  });
  if (!("from" in r)) return r;
  await audit(me.id, "hr_saturday", emp.id, "update", { month, from: r.from, to: picked });
  done();
  return { ok: true, notice: leavesChanged(r.n) };
}

/* ---------------- Làm ngày lễ ---------------- */

const HolidayWorkSchema = z.object({ employeeId: z.string().uuid("Chọn nhân viên"), date, days: z.enum(["1", "0.5"]).transform(Number), note: z.string().trim().max(200).optional().transform((v) => v || undefined) });

export async function saveHolidayWork(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const p = HolidayWorkSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const { employees, cal, payrolls } = await hrData();
  const emp = employees.find((e) => e.id === v.employeeId);
  if (!emp) return { fieldErrors: { employeeId: "Chọn nhân viên" } };
  if (emp.userId === me.id && me.role !== "ADMIN") return { fieldErrors: { employeeId: "Ngày làm của chính bạn do Quản trị ghi" } };
  if (!cal.holidays.has(v.date)) return { fieldErrors: { date: "Không phải ngày lễ" } };
  if ((emp.startDate && v.date < emp.startDate) || (emp.endDate && v.date > emp.endDate)) return { fieldErrors: { date: "Ngoài thời gian làm việc" } };
  const [row] = await (await sql()).query<{ id: string }>(
    `INSERT INTO app.hr_holiday_work (employee_id, date, days, note, created_by_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (employee_id, date) DO UPDATE SET days = EXCLUDED.days, note = EXCLUDED.note, created_by_id = EXCLUDED.created_by_id RETURNING id`, [v.employeeId, v.date, v.days, v.note ?? null, me.id]);
  await audit(me.id, "hr_holiday_work", row.id, "create", v);
  done();
  return { ok: true, notice: lateNote(payrolls, v.date) };
}

const lateNote = (payrolls: { month: string; status: string }[], day: string) =>
  payrolls.some((p) => p.month === day.slice(0, 7) && p.status !== "DRAFT") ? `Lương ${fmtMonth(day.slice(0, 7))} đã chốt: phần chênh vào kỳ lương sau` : undefined;

export async function deleteHolidayWork(id: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { holidayWork, employees, payrolls } = await hrData();
  const w = holidayWork.find((x) => x.id === id);
  if (!w) return { error: "Không tìm thấy" };
  if (employees.find((e) => e.id === w.employeeId)?.userId === me.id && me.role !== "ADMIN") return { error: "Ngày làm của chính bạn do Quản trị ghi" };
  await (await sql()).query("DELETE FROM app.hr_holiday_work WHERE id = $1", [id]);
  await audit(me.id, "hr_holiday_work", id, "delete", { ...w });
  done();
  return { ok: true, notice: lateNote(payrolls, w.date) };
}

/* ---------------- Lịch lễ dùng chung (Thông số kinh doanh › Nhân sự) ---------------- */

const HolidaySchema = z.object({
  name: z.string().trim().min(2, "Nhập tên").max(100),
  dateFrom: date,
  dateTo: z.union([z.literal(""), date]).optional(),
  paid: z.string().optional(),
  surcharge: z.union([z.literal(""), z.enum(SURCHARGES)]).optional(),
}).transform((v) => ({ name: v.name, dateFrom: v.dateFrom, dateTo: v.dateTo || v.dateFrom, paid: !!v.paid, surcharge: v.surcharge || undefined }))
  .refine((v) => v.dateTo >= v.dateFrom, { message: "Sau ngày bắt đầu", path: ["dateTo"] })
  .refine((v) => Date.parse(v.dateTo) - Date.parse(v.dateFrom) <= 30 * 86_400_000, { message: "Tối đa 31 ngày", path: ["dateTo"] })
  .refine((v) => v.paid || v.surcharge, { message: "Chọn nghỉ có lương hoặc phụ thu xe", path: ["surcharge"] });

/** Hai dịp phụ thu xe trùng ngày thì một ngày ra hai giá */
const surchargeClash = (h: Omit<Holiday, "id">, others: Holiday[]) => h.surcharge && others.find((o) => o.surcharge && o.dateFrom <= h.dateTo && o.dateTo >= h.dateFrom);

export async function saveHoliday(id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const p = HolidaySchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const r = await (await sql()).tx(async (q): Promise<{ old?: Holiday; n: number; sunday: string[] } | FormState> => {
    const all = await lockHolidays(q), old = id ? all.find((h) => h.id === id) : undefined, others = all.filter((h) => h.id !== id);
    if (id && !old) return { error: "Không tìm thấy ngày lễ" };
    const clash = surchargeClash(v, others);
    if (clash) return { fieldErrors: { surcharge: `Trùng ngày với ${clash.name} (${fmtDate(clash.dateFrom)})` } };
    const row = { ...v, surcharge: v.surcharge ?? null };
    if (old) await hrUpdate(q, "holiday", old.id, row);
    else await hrInsert(q, "holiday", row);
    const range = [v.dateFrom, v.dateTo, ...(old ? [old.dateFrom, old.dateTo] : [])].sort();
    if (v.surcharge || old?.surcharge) await syncTransportCatalog(q);
    const n = await calendarChanged(q, range[0], range.at(-1)!);
    return { old, n, sunday: v.paid && !old ? makeupDays(v, paidDates([...others, { ...v, id: "" }])) : [] };
  });
  if (!("n" in r)) return r;
  await audit(me.id, "holiday", id ?? undefined, id ? "update" : "create", { from: r.old ?? null, to: v });
  done();
  return { ok: true, notice: [leavesChanged(r.n), r.sunday.length && `Có Chủ nhật: gợi ý nghỉ bù ${r.sunday.map((d) => fmtDate(d)).join(", ")}, thêm thành một dòng riêng`].filter(Boolean).join(". ") || undefined };
}

export async function deleteHoliday(id: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const r = await (await sql()).tx(async (q) => {
    const h = (await lockHolidays(q)).find((x) => x.id === id);
    if (!h) return null;
    await q("DELETE FROM app.holiday WHERE id = $1", [id]);
    if (h.surcharge) await syncTransportCatalog(q);
    return { h, n: await calendarChanged(q, h.dateFrom, h.dateTo) };
  });
  if (!r) return { error: "Không tìm thấy ngày lễ" };
  await audit(me.id, "holiday", id, "delete", { ...r.h });
  done();
  return { ok: true, notice: leavesChanged(r.n) };
}

/** Lấy lịch nhà nước cho một năm: thêm các dòng đã tick, bỏ qua dòng trùng ngày với dịp đã có */
export async function addStateHolidays(year: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  if (!Number.isInteger(year) || year < 2026 || year > 2100) return { error: "Năm không hợp lệ" };
  const wanted = new Set(form.getAll("pick").map(String));
  const rows = stateHolidays(year).filter((h) => wanted.has(h.dateFrom));
  if (!rows.length) return { error: "Chọn ít nhất một ngày lễ" };
  const n = await (await sql()).tx(async (q) => {
    const all = await lockHolidays(q);
    const fresh = rows.filter((h) => !all.some((o) => o.dateFrom <= h.dateTo && o.dateTo >= h.dateFrom));
    for (const h of fresh) await hrInsert(q, "holiday", { ...h });
    if (fresh.some((h) => h.surcharge)) await syncTransportCatalog(q);
    return fresh.length ? await calendarChanged(q, `${year}-01-01`, `${year}-12-31`) : 0;
  });
  await audit(me.id, "holiday", undefined, "state", { year, rows: rows.map((h) => ({ name: h.name, dateFrom: h.dateFrom, dateTo: h.dateTo })) });
  done();
  return { ok: true, notice: leavesChanged(n) };
}

/* ---------------- Quy định làm việc & phép năm ---------------- */

const need = <T extends number | null>(v: T, ctx: z.RefinementCtx): number => { if (v === null) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nhập số" }); return v ?? 0; };
const RuleSchema = z.object({
  from: z.string().regex(MONTH, "Chọn tháng"),
  leaveStart: z.string().regex(MONTH, "Chọn tháng"),
  satOff: numField("INT", { max: 5 }).transform(need),
  satWork: z.enum(["1", "0.5"]).transform(Number),
  satDeadline: numField("INT", { min: 1, max: 31 }).transform(need),
  leavePerMonth: numField("NUM", { max: 5 }).transform(need),
  leaveCutoff: numField("INT", { min: 1, max: 31 }).transform(need),
  leaveExpiryMonth: numField("INT", { min: 1, max: 12 }).transform(need),
  seniorityYears: numField("INT", { max: 30 }).transform(need),
  probationLeave: z.string().optional().transform((v) => !!v),
  holidayPct: numField("PCT", { max: 1000 }).transform(need),
  // Tháng nào cũng có ngày 28
  payDay: numField("INT", { min: 1, max: 28 }).transform(need),
  closeDay: numField("INT", { min: 1, max: 28 }).transform(need),
  probationDays: numField("INT", { max: 180 }).transform(need),
  probationPct: numField("PCT", { min: 85, max: 100 }).transform(need),
  leaverPct: numField("PCT", { max: 100 }).transform(need),
}).refine((v) => v.closeDay <= v.payDay, { message: "Không sau ngày trả lương", path: ["closeDay"] });

/** Đổi quy định: áp dụng từ tháng này hoặc tháng sau, số của các tháng trước giữ nguyên */
export async function saveHrRules(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const p = RuleSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const { from, leaveStart, ...rule } = p.data;
  const today = todayISO(), month = today.slice(0, 7);
  if (from !== month && from !== shiftMonth(month, 1)) return { fieldErrors: { from: "Chọn tháng này hoặc tháng sau" } };
  if ((await hrData()).payrolls.some((x) => x.month >= from && x.status !== "DRAFT")) return { fieldErrors: { from: `Lương ${fmtMonth(from)} đã chốt` } };
  const r = await (await sql()).tx(async (q) => {
    const old = await loadHrSettings(q), was = ruleAt(old, from);
    const changed = (Object.keys(rule) as (keyof HrRule)[]).filter((k) => rule[k] !== was[k]);
    if (!changed.length && leaveStart === leaveStartOf(old)) return null;
    await patchSettings(q, (o) => { const cur = (o.hr ?? {}) as HrSettings; return { hr: { ...(changed.length ? withRule(cur, from, { ...ruleAt(cur, from), ...rule }) : cur), leaveStart } }; });
    return { was: { ...Object.fromEntries(changed.map((k) => [k, was[k]])), leaveStart: leaveStartOf(old) }, to: { ...Object.fromEntries(changed.map((k) => [k, rule[k]])), leaveStart }, n: changed.some((k) => k === "satOff" || k === "satWork") ? await calendarChanged(q, `${from}-01`, `${from.slice(0, 4)}-12-31`) : 0 };
  });
  if (!r) return { error: "Chưa đổi gì" };
  await audit(me.id, "setting", undefined, "hr", { applyFrom: from, from: r.was, to: r.to });
  done();
  return { ok: true, notice: leavesChanged(r.n) };
}
