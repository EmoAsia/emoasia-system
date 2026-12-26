"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db } from "@/lib/data/repo";
import { sql, type Query } from "@/lib/data/sql";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { canApproveLeave, canEditPay, canManageHR } from "@/lib/hr/access";
import { leaveDays, leaveDaysInMonth, leaveStartOf } from "@/lib/hr/calendar";
import { DEPARTMENTS, LEAVE_LIMIT, LEAVE_TYPES, UNPAID_TYPES, isEmployed, leavesOverlap, leaveTypeText, type Employee, type Leave, type SalaryLevel } from "@/lib/hr/domain";
import { contractDrift, type EmployeeProfile } from "@/lib/hr/contract";
import { loadContracts } from "@/lib/hr/contract-data";
import { bookOf, partDays, planLeave, type LeavePart } from "@/lib/hr/leave";
import { notifyHr } from "@/lib/hr/notify";
import { NO_KEY, loadProfile, profileChanges, profileCols, readProfile, secretBlocked } from "@/lib/hr/private";
import { hrData, hrInsert, hrUpdate, loadCalendar, lockLeaves } from "@/lib/hr/repo";
import { partCols } from "@/lib/hr/schedule-data";
import { TAX_METHODS } from "@/lib/hr/statutory";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string; noticeHref?: string };

const opt = z.string().trim().max(500).optional().transform((v) => (v ? v : undefined));
const num = z.coerce.number({ invalid_type_error: "Nhập số" }).min(0, "Không âm");
const vnd = z.preprocess(stripThousands, num);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const dateOpt = z.union([z.literal(""), date]).optional().transform((v) => v || undefined);
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Chọn tháng");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

const done = () => revalidatePath("/hr", "layout");
const only = { error: "Chỉ Quản trị / Quản lý" };

/* ---------------- Nghỉ phép ---------------- */

const LeaveSchema = z
  .object({
    employeeId: opt,
    type: z.enum(LEAVE_TYPES),
    startDate: date,
    endDate: date,
    startHalf: z.string().optional(),
    endHalf: z.string().optional(),
    reason: z.string().trim().min(2, "Nhập lý do").max(500),
    handover: opt,
    handoverToId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
  })
  .refine((v) => v.endDate >= v.startDate, { message: "Ngày kết thúc phải sau ngày bắt đầu", path: ["endDate"] });

/** Đơn chạm tháng đã chốt lương: ngày công được truy trừ / hoàn ở kỳ lương sau — báo cho người thao tác biết */
async function closedMonthNote(ls: Pick<Leave, "type" | "startDate" | "endDate" | "startHalf" | "endHalf">[], e: Employee): Promise<string | undefined> {
  const { payrolls, cal } = await hrData();
  const closed = payrolls.filter((p) => p.status !== "DRAFT" && ls.some((l) => UNPAID_TYPES.includes(l.type) && leaveDaysInMonth(cal, e, l, p.month) > 0)).map((p) => fmtMonth(p.month));
  return closed.length ? `Lương ${closed.join(", ")} đã chốt: ngày công được bù trừ ở kỳ lương sau` : undefined;
}

const dayText = (n: number) => `${String(n).replace(".", ",")} ngày`;
const spanText = (l: Pick<Leave, "startDate" | "endDate" | "days">) => `${fmtDate(l.startDate)}${l.endDate > l.startDate ? ` – ${fmtDate(l.endDate)}` : ""} (${dayText(l.days)})`;
/** Các phần của một đơn (phép năm + không lương) gộp lại thành khoảng nghỉ chung */
const whole = <T extends Pick<Leave, "startDate" | "endDate" | "days">>(parts: T[]) => ({ startDate: parts.map((p) => p.startDate).sort()[0], endDate: parts.map((p) => p.endDate).sort().at(-1)!, days: parts.reduce((t, p) => t + p.days, 0) });
const typesText = (parts: Pick<Leave, "type" | "days">[]) => (parts.length > 1 ? parts.map((p) => `${dayText(p.days)} ${leaveTypeText(p.type).toLowerCase()}`).join(", ") : leaveTypeText(parts[0].type));

export async function requestLeave(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  const parsed = LeaveSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const [{ employees, cal }, d] = await Promise.all([hrData(), db()]);
  const today = todayISO();
  // Quản lý HR có thể tạo đơn hộ nhân viên (vd. nghỉ ốm báo qua điện thoại)
  const emp = v.employeeId && canManageHR(me) ? employees.find((e) => e.id === v.employeeId) : employees.find((e) => e.userId === me.id && isEmployed(e, today));
  if (!emp) return { error: "Bạn chưa có hồ sơ nhân viên — nhờ Quản lý tạo hồ sơ trước" };
  if (emp.endDate && v.endDate > emp.endDate) return { fieldErrors: { endDate: `Làm việc tới hết ${fmtDate(emp.endDate)}` } };
  const halves = { startHalf: !!v.startHalf, endHalf: !!v.endHalf };
  const range = { startDate: v.startDate, endDate: v.endDate, ...halves };
  if (leaveDays(cal, emp, range) <= 0) return { fieldErrors: { endDate: "Khoảng này không có ngày phải làm (Chủ nhật, ngày lễ, thứ 7 không đăng ký)" } };
  const managerCreates = canManageHR(me) && emp.userId !== me.id;
  if (v.handoverToId && (v.handoverToId === emp.userId || !d.users.some((u) => u.id === v.handoverToId && u.active))) return { fieldErrors: { handoverToId: "Chọn người khác" } };
  // Khoá hồ sơ + đọc lại đơn trong transaction: bấm gửi 2 lần / 2 đơn cùng lúc không tạo trùng, không dùng một ngày phép hai lần
  const r = await (await sql()).tx(async (q): Promise<{ parts: LeavePart[]; ids: string[] } | FormState> => {
    const { leaves, adjustments } = await lockLeaves(q, emp.id);
    if (leaves.some((l) => (l.status === "PENDING" || l.status === "APPROVED") && leavesOverlap(l, range))) return { fieldErrors: { startDate: "Trùng với đơn nghỉ khác" } };
    const parts = planLeave(await loadCalendar(q), bookOf(emp, leaves, adjustments), { ...range, type: v.type });
    const groupId = parts.length > 1 ? randomUUID() : undefined;
    const ids: string[] = [];
    for (const p of parts) ids.push(await hrInsert(q, "hr_leave", {
      ...partCols(p), groupId, employeeId: emp.id, reason: v.reason, handover: v.handover, handoverToId: v.handoverToId, createdById: me.id,
      ...(managerCreates ? { status: "APPROVED", approverId: me.id, decidedAt: new Date().toISOString() } : {}),
    }));
    const what = `${typesText(parts)} ${spanText(whole(parts))}`;
    if (managerCreates) {
      await notifyHr(q, [emp.userId], me.id, `${me.name} đã tạo đơn nghỉ cho bạn: ${what}`, "/hr");
      await notifyHandover(q, emp, { ...whole(parts), handover: v.handover, handoverToId: v.handoverToId }, me.id);
    } else await notifyHr(q, d.users.filter((u) => canApproveLeave(u, emp)).map((u) => u.id), me.id, `${emp.fullName} xin nghỉ: ${what}`, "/hr/leaves");
    return { parts, ids };
  });
  if (!("parts" in r)) return r;
  const { parts } = r, days = whole(parts).days;
  for (const [i, p] of parts.entries()) await audit(me.id, "hr_leave", r.ids[i], "create", { days: p.days, type: p.type });
  done();
  const notes = [
    LEAVE_LIMIT[v.type] && days > LEAVE_LIMIT[v.type]! && `Luật cho ${LEAVE_LIMIT[v.type]} ngày hưởng lương; người duyệt sẽ thấy đơn vượt mức`,
    v.type === "ANNUAL" && partDays(parts, "UNPAID") > 0 && `Không đủ phép năm: ${dayText(partDays(parts, "UNPAID"))} tính không lương`,
    managerCreates && (await closedMonthNote(parts, emp)),
  ];
  return { ok: true, notice: notes.filter(Boolean).join(". ") || undefined };
}

const notifyHandover = (q: Query, emp: Employee, l: Pick<Leave, "startDate" | "endDate" | "days" | "handover" | "handoverToId">, actorId: string) =>
  notifyHr(q, [l.handoverToId], actorId, `Bạn thay ${emp.fullName} nghỉ ${spanText(l)}${l.handover ? `: ${l.handover}` : ""}`, "/bookings");

/** Đơn xin quá số phép được tách thành nhiều dòng: duyệt / huỷ là cả đơn */
const partsOf = (l: Leave, leaves: Leave[]) => (l.groupId ? leaves.filter((x) => x.groupId === l.groupId && x.status === l.status) : [l]);

export async function decideLeave(leaveId: string, approve: boolean, note?: string): Promise<FormState> {
  const me = await requireUser();
  const { employees, leaves } = await hrData();
  const l = leaves.find((x) => x.id === leaveId);
  const emp = l && employees.find((e) => e.id === l.employeeId);
  if (!l || !emp) return { error: "Không tìm thấy đơn" };
  if (!canApproveLeave(me, emp)) return { error: "Bạn không có quyền duyệt đơn này" };
  const why = note?.trim().slice(0, 500);
  if (!approve && !why) return { fieldErrors: { note: "Nhập lý do" } };
  if (l.status !== "PENDING") return { error: "Đơn đã được xử lý" };
  const parts = partsOf(l, leaves);
  // Chỉ ghi khi đơn vẫn đang chờ: người khác vừa duyệt / nhân viên vừa huỷ thì không đè lên
  const hit = await (await sql()).tx(async (q) => {
    const rows = await q(
      "UPDATE app.hr_leave SET status = $2, approver_id = $3, decided_at = $4, decision_note = $5 WHERE id = ANY($1::uuid[]) AND status = 'PENDING' RETURNING id",
      [parts.map((p) => p.id), approve ? "APPROVED" : "REJECTED", me.id, new Date().toISOString(), why ?? null],
    );
    if (!rows.length) return false;
    await notifyHr(q, [emp.userId], me.id, approve ? `${me.name} đã duyệt đơn nghỉ ${spanText(whole(parts))}` : `${me.name} từ chối đơn nghỉ ${spanText(whole(parts))}: ${why}`, "/hr");
    if (approve) await notifyHandover(q, emp, { ...l, ...whole(parts) }, me.id);
    return true;
  });
  if (!hit) return { error: "Đơn đã được xử lý" };
  await audit(me.id, "hr_leave", l.id, approve ? "approve" : "reject", { note: why });
  done();
  return { ok: true, notice: approve ? await closedMonthNote(parts, emp) : undefined };
}

/** Nhân viên huỷ đơn chờ duyệt hoặc đơn chưa tới ngày; người duyệt huỷ đơn chưa tới ngày của phòng mình; Quản lý huỷ mọi đơn */
export async function cancelLeave(leaveId: string, note?: string): Promise<FormState> {
  const me = await requireUser();
  const [{ employees, leaves }, d] = await Promise.all([hrData(), db()]);
  const l = leaves.find((x) => x.id === leaveId);
  const emp = l && employees.find((e) => e.id === l.employeeId);
  if (!l || !emp) return { error: "Không tìm thấy đơn" };
  const own = emp.userId === me.id;
  const parts = partsOf(l, leaves), span = spanText(whole(parts));
  const ahead = whole(parts).startDate > todayISO();
  const anyOpen = canManageHR(me) || ahead;
  if (!canManageHR(me) && !(own && (l.status === "PENDING" || ahead)) && !(canApproveLeave(me, emp) && ahead)) return { error: "Không thể huỷ đơn này" };
  if (l.status === "CANCELLED" || l.status === "REJECTED") return { error: "Đơn đã đóng" };
  const why = note?.trim().slice(0, 500);
  if (!own && !why) return { fieldErrors: { note: "Nhập lý do" } };
  const hit = await (await sql()).tx(async (q) => {
    const rows = await q<{ status: string }>("UPDATE app.hr_leave SET status = 'CANCELLED', decision_note = COALESCE($3, decision_note) WHERE id = ANY($1::uuid[]) AND status = ANY($2::text[]) RETURNING id", [
      parts.map((p) => p.id), anyOpen ? ["PENDING", "APPROVED"] : ["PENDING"], why ?? null,
    ]);
    if (!rows.length) return false;
    if (!own) await notifyHr(q, [emp.userId, l.handoverToId], me.id, `${me.name} đã huỷ đơn nghỉ ${span} của ${emp.fullName}: ${why}`, "/hr");
    else if (l.status === "APPROVED") await notifyHr(q, [l.handoverToId, ...d.users.filter((u) => canApproveLeave(u, emp)).map((u) => u.id)], me.id, `${emp.fullName} huỷ đơn nghỉ đã duyệt ${span}`, "/hr/leaves");
    return true;
  });
  if (!hit) return { error: "Đơn vừa được xử lý — tải lại trang" };
  await audit(me.id, "hr_leave", l.id, "cancel", { note: why });
  done();
  return { ok: true, notice: l.status === "APPROVED" ? await closedMonthNote(parts, emp) : undefined };
}

const AdjustSchema = z.object({
  employeeId: z.string().uuid(),
  year: z.coerce.number().int().min(2020).max(2100),
  days: z.coerce.number({ invalid_type_error: "Nhập số" }).refine((v) => v !== 0, "Nhập số ngày (âm để trừ)").refine((v) => Math.abs(v) <= 60 && Number.isInteger(v * 2), "Theo nửa ngày, tối đa 60"),
  note: z.string().trim().min(2, "Nhập lý do").max(500),
});

export async function addLeaveAdjustment(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = AdjustSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees, cal } = await hrData();
  const emp = employees.find((e) => e.id === v.employeeId);
  if (!emp) return { error: "Không tìm thấy nhân viên" };
  if (!canEditPay(me, emp)) return { error: "Phép của chính bạn do Quản trị điều chỉnh" };
  const start = leaveStartOf(cal.settings);
  if (v.year < Number(start.slice(0, 4)) - 1) return { fieldErrors: { year: `App tính phép từ ${fmtMonth(start)}` } };
  const id = await hrInsert((await sql()).query, "hr_leave_adjustment", { ...v, createdById: me.id });
  await audit(me.id, "hr_leave_adjustment", id, "create", v);
  done();
  return { ok: true };
}

export async function deleteLeaveAdjustment(id: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { adjustments, employees } = await hrData();
  const a = adjustments.find((x) => x.id === id);
  if (!a) return { error: "Không tìm thấy" };
  if (!canEditPay(me, employees.find((e) => e.id === a.employeeId))) return { error: "Phép của chính bạn do Quản trị điều chỉnh" };
  await (await sql()).query("DELETE FROM app.hr_leave_adjustment WHERE id = $1", [id]);
  await audit(me.id, "hr_leave_adjustment", id, "delete", { employeeId: a.employeeId, year: a.year, days: a.days, note: a.note });
  done();
  return { ok: true };
}

/* ---------------- Hồ sơ nhân viên ---------------- */

const SalaryFields = {
  baseSalary: vnd,
  insuranceBase: z.preprocess((v) => (v === "" ? undefined : stripThousands(v)), num.optional()),
  allowance: vnd.default(0),
  allowanceNontax: vnd.default(0),
  allowanceNote: z.string().trim().max(200).optional().transform((v) => v || undefined),
};
const nontaxOk = (v: { allowance: number; allowanceNontax: number }) => v.allowanceNontax <= v.allowance;

const EmployeeSchema = z
  .object({
    userId: opt,
    fullName: z.string().trim().min(2, "Nhập họ tên"),
    email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Email không hợp lệ")]).optional().transform((v) => v || undefined),
    department: z.enum(DEPARTMENTS),
    title: opt,
    grade: opt,
    startDate: dateOpt,
    probationEnd: dateOpt,
    endDate: dateOpt,
    probationRate: z.coerce.number().min(0).max(100, "Tối đa 100"),
    taxMethod: z.enum(TAX_METHODS),
    dependents: z.coerce.number().int().min(0),
    bankName: opt,
    bankHolder: opt,
    managerId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
    note: opt,
    kpiEligible: z.string().optional(),
  })
  .refine((v) => !v.endDate || !v.startDate || v.endDate >= v.startDate, { message: "Trước ngày vào làm", path: ["endDate"] })
  .refine((v) => !v.probationEnd || !v.startDate || v.probationEnd >= v.startDate, { message: "Trước ngày vào làm", path: ["probationEnd"] });

export async function saveEmployee(employeeId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý được sửa hồ sơ" };
  const raw = Object.fromEntries(form);
  const parsed = EmployeeSchema.safeParse(raw), personal = readProfile(raw);
  if (!parsed.success || "fieldErrors" in personal) return { fieldErrors: { ...("fieldErrors" in personal ? personal.fieldErrors : {}), ...(parsed.success ? {} : fe(parsed.error)) } };
  const v = parsed.data;
  const { employees, salaries } = await hrData();
  if (v.managerId && (v.managerId === employeeId || !employees.some((e) => e.id === v.managerId))) return { fieldErrors: { managerId: "Chọn người khác" } };
  if (v.userId && employees.some((e) => e.userId === v.userId && e.id !== employeeId)) return { fieldErrors: { userId: "Tài khoản này đã gắn với hồ sơ khác" } };
  const data = { ...v, kpiEligible: !!v.kpiEligible };
  const s = await sql();
  if (employeeId) {
    const old = employees.find((e) => e.id === employeeId);
    if (!old) return { error: "Không tìm thấy nhân viên" };
    const keys = Object.keys(data) as (keyof typeof data)[];
    const changed = keys.filter((k) => (data[k] ?? null) !== (old[k] ?? null));
    if (!canEditPay(me, old) && changed.some((k) => ["userId", "kpiEligible", "probationEnd", "probationRate", "startDate", "endDate", "taxMethod", "dependents"].includes(k)))
      return { error: "Phần tính lương của chính bạn do Quản trị sửa" };
    // Ô cá nhân chỉ ghi khi thật sự đổi; nhật ký nêu tên ô, không ghi nội dung
    const patch = profileChanges(await loadProfile(s.query, employeeId), personal.patch), blocked = secretBlocked(patch);
    if (blocked) return { fieldErrors: { [blocked]: NO_KEY } };
    // null để xoá giá trị cũ khi bỏ trống
    await hrUpdate(s.query, "hr_employee", employeeId, { ...Object.fromEntries(keys.map((k) => [k, data[k] ?? null])), ...profileCols(patch) });
    const show = (o: Partial<Employee>) => Object.fromEntries(changed.map((k) => [k, o[k] ?? null]));
    await audit(me.id, "hr_employee", employeeId, "update", { from: show(old), to: show(data), ...(Object.keys(patch).length ? { personal: Object.keys(patch) } : {}) });
    if (changed.includes("title")) { done(); return { ok: true, ...(await driftNotice({ ...old, title: data.title }, salaries)) }; }
  } else {
    const pay = z.object(SalaryFields).safeParse(raw);
    if (!pay.success) return { fieldErrors: fe(pay.error) };
    if (!nontaxOk(pay.data)) return { fieldErrors: { allowanceNontax: "Lớn hơn phụ cấp" } };
    const blocked = secretBlocked(personal.patch);
    if (blocked) return { fieldErrors: { [blocked]: NO_KEY } };
    const fromMonth = (v.startDate ?? todayISO()).slice(0, 7);
    const id = await s.tx(async (q) => {
      const eid = await hrInsert(q, "hr_employee", { ...data, ...profileCols(personal.patch) });
      await hrInsert(q, "hr_salary", { employeeId: eid, fromMonth, ...pay.data, createdById: me.id });
      return eid;
    });
    await audit(me.id, "hr_employee", id, "create", { fullName: data.fullName, ...pay.data });
  }
  done();
  return { ok: true };
}

/** Hồ sơ đổi mà hợp đồng lao động đã ký ghi khác → nhắc lập phụ lục */
async function driftNotice(e: Pick<Employee, "id" | "title">, salaries: SalaryLevel[]): Promise<Pick<FormState, "notice" | "noticeHref">> {
  const drift = contractDrift(await loadContracts((await sql()).query), e, salaries);
  return drift.length ? { notice: `Khác hợp đồng đã ký: ${drift.map((d) => d.label.toLowerCase()).join(", ")}. Cần lập phụ lục`, noticeHref: `/hr/employees?hd=${e.id}` } : {};
}

/** Thông tin cá nhân để mở form hồ sơ: đọc lúc bấm Sửa, không gửi kèm danh sách */
export async function employeeProfile(employeeId: string): Promise<EmployeeProfile | { error: string }> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  return loadProfile((await sql()).query, employeeId);
}

const SalarySchema = z.object({ fromMonth: monthStr, ...SalaryFields, note: opt }).refine(nontaxOk, { message: "Lớn hơn phụ cấp", path: ["allowanceNontax"] });

/** Đổi lương từ một tháng: thêm mức mới, mức cũ giữ lại làm lịch sử; cùng tháng thì ghi đè */
export async function saveSalary(employeeId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = SalarySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees, salaries, payrolls } = await hrData();
  const emp = employees.find((e) => e.id === employeeId);
  if (!emp) return { error: "Không tìm thấy nhân viên" };
  if (!canEditPay(me, emp)) return { error: "Lương của chính bạn do Quản trị sửa" };
  const old = salaries.find((s) => s.employeeId === employeeId && s.fromMonth === v.fromMonth);
  const [row] = await (await sql()).query<{ id: string }>(
    `INSERT INTO app.hr_salary (employee_id, from_month, base_salary, insurance_base, allowance, allowance_nontax, note, created_by_id, allowance_note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (employee_id, from_month) DO UPDATE SET base_salary = EXCLUDED.base_salary, insurance_base = EXCLUDED.insurance_base, allowance = EXCLUDED.allowance,
       allowance_nontax = EXCLUDED.allowance_nontax, allowance_note = EXCLUDED.allowance_note, note = EXCLUDED.note, created_by_id = EXCLUDED.created_by_id, created_at = now() RETURNING id`,
    [employeeId, v.fromMonth, v.baseSalary, v.insuranceBase ?? null, v.allowance, v.allowanceNontax, v.note ?? null, me.id, v.allowanceNote ?? null],
  );
  await audit(me.id, "hr_salary", row.id, old ? "update" : "create", { employeeId, from: old ?? null, to: v });
  done();
  const closed = payrolls.filter((p) => p.status !== "DRAFT" && p.month >= v.fromMonth).map((p) => fmtMonth(p.month)).sort();
  const drift = await driftNotice(emp, [...salaries.filter((x) => x.id !== old?.id), { ...v, id: row.id, employeeId }]);
  return { ok: true, ...drift, notice: [closed.length && `Lương ${closed.join(", ")} đã chốt, không tính lại theo mức mới`, drift.notice].filter(Boolean).join(". ") || undefined };
}

export async function deleteSalary(id: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { employees, salaries } = await hrData();
  const s = salaries.find((x) => x.id === id);
  if (!s) return { error: "Không tìm thấy" };
  if (!canEditPay(me, employees.find((e) => e.id === s.employeeId))) return { error: "Lương của chính bạn do Quản trị sửa" };
  if (salaries.filter((x) => x.employeeId === s.employeeId).length < 2) return { error: "Phải còn ít nhất một mức lương" };
  await (await sql()).query("DELETE FROM app.hr_salary WHERE id = $1", [id]);
  await audit(me.id, "hr_salary", id, "delete", { ...s });
  done();
  return { ok: true };
}
