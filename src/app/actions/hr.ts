"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db } from "@/lib/data/repo";
import { sql, type Query } from "@/lib/data/sql";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { leaveWorkText, workDuringLeave } from "@/lib/domain/open-work";
import { canApproveLeave, canEditPay, canManageHR } from "@/lib/hr/access";
import {
  DEPARTMENTS, LEAVE_LIMIT, LEAVE_TYPES, UNPAID_TYPES, isEmployed, leaveBalance, leaveDaysInMonth, leaveDaysInYear, leavesOverlap, leaveTypeText, workingDays,
  type Employee, type Holidays, type Leave, type LeaveAdjustment,
} from "@/lib/hr/domain";
import { notifyHr } from "@/lib/hr/notify";
import { monthRange } from "@/lib/hr/payroll";
import { hrData, hrInsert, hrUpdate, loadHolidays, lockLeaves } from "@/lib/hr/repo";
import { TAX_METHODS } from "@/lib/hr/statutory";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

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

type Range = Pick<Leave, "type" | "startDate" | "endDate" | "startHalf" | "endHalf" | "days">;

/** Trùng đơn khác, vượt phép năm — kiểm trên dữ liệu vừa khoá. `skipId` = đơn đang sửa */
function leaveError(emp: Employee, range: Range, leaves: Leave[], adjustments: LeaveAdjustment[], holidays: Holidays, skipId?: string): Record<string, string> | undefined {
  const others = leaves.filter((l) => l.id !== skipId);
  if (others.some((l) => ["PENDING", "APPROVED"].includes(l.status) && leavesOverlap(l, range))) return { startDate: "Trùng với đơn nghỉ khác" };
  if (range.type !== "ANNUAL") return undefined;
  const from = Number(range.startDate.slice(0, 4)), to = Number(range.endDate.slice(0, 4));
  for (let y = from; y <= to; y++) {
    const b = leaveBalance(emp, others, adjustments, `${y}-12-31`, holidays);
    const left = b.yearEnd - b.pending;
    if (leaveDaysInYear(range, y, holidays) > left) return { endDate: `Vượt số phép năm${from < to ? ` ${y}` : ""} còn lại (${left} ngày). Chọn "Không lương" cho phần dư` };
  }
  return undefined;
}

/** Đơn chạm tháng đã chốt lương: ngày công được truy trừ / hoàn ở kỳ lương sau — báo cho người thao tác biết */
async function closedMonthNote(l: Range, before?: Leave): Promise<string | undefined> {
  const { payrolls, holidaySet } = await hrData();
  const months = new Set([l, ...(before ? [before] : [])].filter((x) => UNPAID_TYPES.includes(x.type)).flatMap((x) => monthRange(x.startDate.slice(0, 7), x.endDate.slice(0, 7)).filter((m) => leaveDaysInMonth(x, m, holidaySet))));
  const closed = payrolls.filter((p) => p.status !== "DRAFT" && months.has(p.month)).map((p) => fmtMonth(p.month));
  return closed.length ? `Lương ${closed.join(", ")} đã chốt: ngày công được bù trừ ở kỳ lương sau` : undefined;
}

const spanText = (l: Pick<Leave, "startDate" | "endDate" | "days">) => `${fmtDate(l.startDate)}${l.endDate > l.startDate ? ` – ${fmtDate(l.endDate)}` : ""} (${String(l.days).replace(".", ",")} ngày)`;

export async function requestLeave(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  const parsed = LeaveSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const [{ employees, holidaySet }, d] = await Promise.all([hrData(), db()]);
  const today = todayISO();
  // Quản lý HR có thể tạo đơn hộ nhân viên (vd. nghỉ ốm báo qua điện thoại)
  const emp = v.employeeId && canManageHR(me) ? employees.find((e) => e.id === v.employeeId) : employees.find((e) => e.userId === me.id && isEmployed(e, today));
  if (!emp) return { error: "Bạn chưa có hồ sơ nhân viên — nhờ Quản lý tạo hồ sơ trước" };
  if (emp.endDate && v.endDate > emp.endDate) return { fieldErrors: { endDate: `Làm việc tới hết ${fmtDate(emp.endDate)}` } };
  const halves = { startHalf: !!v.startHalf, endHalf: !!v.endHalf };
  const days = workingDays(v.startDate, v.endDate, halves.startHalf, halves.endHalf, holidaySet);
  if (days <= 0) return { fieldErrors: { endDate: "Khoảng ngày này toàn Chủ nhật / ngày lễ" } };
  const range = { type: v.type, startDate: v.startDate, endDate: v.endDate, ...halves, days };
  const managerCreates = canManageHR(me) && emp.userId !== me.id;
  if (v.handoverToId && (v.handoverToId === emp.userId || !d.users.some((u) => u.id === v.handoverToId && u.active))) return { fieldErrors: { handoverToId: "Chọn người khác" } };
  if (!managerCreates && emp.userId && !v.handoverToId) {
    const w = workDuringLeave(emp.userId, d, v.startDate, v.endDate);
    const text = leaveWorkText({ ops: w.ops.length, sales: w.sales.length, followUps: w.followUps.length });
    if (text) return { fieldErrors: { handoverToId: `Chọn người thay: ${text} trong lúc nghỉ` } };
  }
  // Khoá hồ sơ + đọc lại đơn trong transaction: bấm gửi 2 lần / 2 đơn cùng lúc không tạo trùng, không vượt phép
  const r = await (await sql()).tx(async (q): Promise<{ id: string } | FormState> => {
    const { leaves, adjustments } = await lockLeaves(q, emp.id);
    const bad = leaveError(emp, range, leaves, adjustments, holidaySet);
    if (bad) return { fieldErrors: bad };
    const id = await hrInsert(q, "hr_leave", {
      ...range, employeeId: emp.id, reason: v.reason, handover: v.handover, handoverToId: v.handoverToId, createdById: me.id,
      ...(managerCreates ? { status: "APPROVED", approverId: me.id, decidedAt: new Date().toISOString() } : {}),
    });
    const what = `${leaveTypeText(v.type)} ${spanText(range)}`;
    if (managerCreates) {
      await notifyHr(q, [emp.userId], me.id, `${me.name} đã tạo đơn nghỉ cho bạn: ${what}`, "/hr");
      await notifyHandover(q, emp, { ...range, handover: v.handover, handoverToId: v.handoverToId }, me.id);
    } else await notifyHr(q, d.users.filter((u) => canApproveLeave(u, emp)).map((u) => u.id), me.id, `${emp.fullName} xin nghỉ: ${what}`, "/hr/leaves");
    return { id };
  });
  if (!("id" in r)) return r;
  await audit(me.id, "hr_leave", r.id, "create", { days, type: v.type });
  done();
  const over = LEAVE_LIMIT[v.type] && days > LEAVE_LIMIT[v.type]! ? `Luật cho ${LEAVE_LIMIT[v.type]} ngày hưởng lương; người duyệt sẽ thấy đơn vượt mức` : undefined;
  return { ok: true, notice: [over, managerCreates ? await closedMonthNote(range) : undefined].filter(Boolean).join(". ") || undefined };
}

const notifyHandover = (q: Query, emp: Employee, l: Pick<Leave, "startDate" | "endDate" | "days" | "handover" | "handoverToId">, actorId: string) =>
  notifyHr(q, [l.handoverToId], actorId, `Bạn thay ${emp.fullName} nghỉ ${spanText(l)}${l.handover ? `: ${l.handover}` : ""}`, "/bookings");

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
  // Chỉ ghi khi đơn vẫn đang chờ: người khác vừa duyệt / nhân viên vừa huỷ thì không đè lên
  const hit = await (await sql()).tx(async (q) => {
    const rows = await q(
      "UPDATE app.hr_leave SET status = $2, approver_id = $3, decided_at = $4, decision_note = $5 WHERE id = $1 AND status = 'PENDING' RETURNING id",
      [l.id, approve ? "APPROVED" : "REJECTED", me.id, new Date().toISOString(), why ?? null],
    );
    if (!rows.length) return false;
    await notifyHr(q, [emp.userId], me.id, approve ? `${me.name} đã duyệt đơn nghỉ ${spanText(l)}` : `${me.name} từ chối đơn nghỉ ${spanText(l)}: ${why}`, "/hr");
    if (approve) await notifyHandover(q, emp, l, me.id);
    return true;
  });
  if (!hit) return { error: "Đơn đã được xử lý" };
  await audit(me.id, "hr_leave", l.id, approve ? "approve" : "reject", { note: why });
  done();
  return { ok: true, notice: approve ? await closedMonthNote(l) : undefined };
}

/** Nhân viên huỷ đơn chờ duyệt hoặc đơn chưa tới ngày; người duyệt huỷ đơn chưa tới ngày của phòng mình; Quản lý huỷ mọi đơn */
export async function cancelLeave(leaveId: string, note?: string): Promise<FormState> {
  const me = await requireUser();
  const [{ employees, leaves }, d] = await Promise.all([hrData(), db()]);
  const l = leaves.find((x) => x.id === leaveId);
  const emp = l && employees.find((e) => e.id === l.employeeId);
  if (!l || !emp) return { error: "Không tìm thấy đơn" };
  const own = emp.userId === me.id;
  const ahead = l.startDate > todayISO();
  const anyOpen = canManageHR(me) || ahead;
  if (!canManageHR(me) && !(own && (l.status === "PENDING" || ahead)) && !(canApproveLeave(me, emp) && ahead)) return { error: "Không thể huỷ đơn này" };
  if (l.status === "CANCELLED" || l.status === "REJECTED") return { error: "Đơn đã đóng" };
  const why = note?.trim().slice(0, 500);
  if (!own && !why) return { fieldErrors: { note: "Nhập lý do" } };
  const hit = await (await sql()).tx(async (q) => {
    const rows = await q<{ status: string }>("UPDATE app.hr_leave SET status = 'CANCELLED', decision_note = COALESCE($3, decision_note) WHERE id = $1 AND status = ANY($2::text[]) RETURNING id", [
      l.id, anyOpen ? ["PENDING", "APPROVED"] : ["PENDING"], why ?? null,
    ]);
    if (!rows.length) return false;
    if (!own) await notifyHr(q, [emp.userId, l.handoverToId], me.id, `${me.name} đã huỷ đơn nghỉ ${spanText(l)} của ${emp.fullName}: ${why}`, "/hr");
    else if (l.status === "APPROVED") await notifyHr(q, [l.handoverToId, ...d.users.filter((u) => canApproveLeave(u, emp)).map((u) => u.id)], me.id, `${emp.fullName} huỷ đơn nghỉ đã duyệt ${spanText(l)}`, "/hr/leaves");
    return true;
  });
  if (!hit) return { error: "Đơn vừa được xử lý — tải lại trang" };
  await audit(me.id, "hr_leave", l.id, "cancel", { note: why });
  done();
  return { ok: true, notice: l.status === "APPROVED" ? await closedMonthNote(l) : undefined };
}

/** Quản lý sửa loại / ngày của đơn (đi làm lại sớm, đổi phép năm sang không lương…) */
export async function editLeave(leaveId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = LeaveSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees, leaves: all, holidaySet } = await hrData();
  const before = all.find((x) => x.id === leaveId);
  const emp = before && employees.find((e) => e.id === before.employeeId);
  if (!before || !emp) return { error: "Không tìm thấy đơn" };
  if (emp.userId === me.id && me.role !== "ADMIN") return { error: "Đơn của chính bạn do người khác sửa" };
  const halves = { startHalf: !!v.startHalf, endHalf: !!v.endHalf };
  const days = workingDays(v.startDate, v.endDate, halves.startHalf, halves.endHalf, holidaySet);
  if (days <= 0) return { fieldErrors: { endDate: "Khoảng ngày này toàn Chủ nhật / ngày lễ" } };
  const range = { type: v.type, startDate: v.startDate, endDate: v.endDate, ...halves, days };
  const bad = await (await sql()).tx(async (q): Promise<FormState | undefined> => {
    const { leaves, adjustments } = await lockLeaves(q, emp.id);
    if (!["PENDING", "APPROVED"].includes(leaves.find((x) => x.id === leaveId)?.status ?? "")) return { error: "Đơn đã đóng" };
    const err = leaveError(emp, range, leaves, adjustments, holidaySet, leaveId);
    if (err) return { fieldErrors: err };
    await hrUpdate(q, "hr_leave", leaveId, { ...range, reason: v.reason, handover: v.handover ?? null, handoverToId: v.handoverToId ?? null });
    await notifyHr(q, [emp.userId], me.id, `${me.name} đã sửa đơn nghỉ của bạn: ${leaveTypeText(v.type)} ${spanText(range)}`, "/hr");
  });
  if (bad) return bad;
  const pick = (l: Range) => ({ type: l.type, startDate: l.startDate, endDate: l.endDate, days: l.days });
  await audit(me.id, "hr_leave", leaveId, "update", { from: pick(before), to: pick(range) });
  done();
  return { ok: true, notice: before.status === "APPROVED" ? await closedMonthNote(range, before) : undefined };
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
  const { employees } = await hrData();
  const emp = employees.find((e) => e.id === v.employeeId);
  if (!emp) return { error: "Không tìm thấy nhân viên" };
  if (!canEditPay(me, emp)) return { error: "Phép của chính bạn do Quản trị điều chỉnh" };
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

/** Chuyển phép tồn năm `year` sang năm sau: mỗi người 1 dòng, làm lại thì ghi đè số cũ */
export async function carryOverLeave(year: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return { error: "Năm không hợp lệ" };
  const { employees } = await hrData();
  const rows: { emp: Employee; days: number }[] = [];
  for (const e of employees) {
    const raw = form.get(`days-${e.id}`);
    if (raw === null) continue;
    const days = String(raw).trim() === "" ? 0 : Number(raw);
    if (!Number.isFinite(days) || days < 0 || days > 60 || !Number.isInteger(days * 2)) return { fieldErrors: { [`days-${e.id}`]: "Theo nửa ngày, tối đa 60" } };
    if (canEditPay(me, e)) rows.push({ emp: e, days });
  }
  await (await sql()).tx(async (q) => {
    for (const { emp, days } of rows) {
      if (days > 0)
        await q(
          `INSERT INTO app.hr_leave_adjustment (employee_id, year, days, note, kind, created_by_id) VALUES ($1, $2, $3, $4, 'CARRY', $5)
           ON CONFLICT (employee_id, year) WHERE kind = 'CARRY' DO UPDATE SET days = EXCLUDED.days, created_by_id = EXCLUDED.created_by_id, created_at = now()`,
          [emp.id, year + 1, days, `Phép tồn ${year}`, me.id],
        );
      else await q("DELETE FROM app.hr_leave_adjustment WHERE employee_id = $1 AND year = $2 AND kind = 'CARRY'", [emp.id, year + 1]);
    }
  });
  await audit(me.id, "hr_leave_adjustment", undefined, "carry_over", { year, rows: rows.filter((r) => r.days > 0).map((r) => ({ employeeId: r.emp.id, days: r.days })) });
  done();
  return { ok: true };
}

/* ---------------- Hồ sơ nhân viên ---------------- */

const SalaryFields = {
  baseSalary: vnd,
  insuranceBase: z.preprocess((v) => (v === "" ? undefined : stripThousands(v)), num.optional()),
  allowance: vnd.default(0),
  allowanceNontax: vnd.default(0),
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
    annualLeaveDays: num,
    bankName: opt,
    bankAccount: opt,
    bankHolder: opt,
    note: opt,
    kpiEligible: z.string().optional(),
  })
  .refine((v) => !v.endDate || !v.startDate || v.endDate >= v.startDate, { message: "Trước ngày vào làm", path: ["endDate"] })
  .refine((v) => !v.probationEnd || !v.startDate || v.probationEnd >= v.startDate, { message: "Trước ngày vào làm", path: ["probationEnd"] });

export async function saveEmployee(employeeId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return { error: "Chỉ Quản trị / Quản lý được sửa hồ sơ" };
  const raw = Object.fromEntries(form);
  const parsed = EmployeeSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const { employees } = await hrData();
  if (v.userId && employees.some((e) => e.userId === v.userId && e.id !== employeeId)) return { fieldErrors: { userId: "Tài khoản này đã gắn với hồ sơ khác" } };
  const data = { ...v, kpiEligible: !!v.kpiEligible };
  const s = await sql();
  if (employeeId) {
    const old = employees.find((e) => e.id === employeeId);
    if (!old) return { error: "Không tìm thấy nhân viên" };
    const keys = Object.keys(data) as (keyof typeof data)[];
    const changed = keys.filter((k) => (data[k] ?? null) !== (old[k] ?? null));
    if (!canEditPay(me, old) && changed.some((k) => ["userId", "kpiEligible", "probationEnd", "probationRate", "startDate", "endDate", "taxMethod", "dependents", "annualLeaveDays"].includes(k)))
      return { error: "Phần tính lương của chính bạn do Quản trị sửa" };
    // null để xoá giá trị cũ khi bỏ trống
    await hrUpdate(s.query, "hr_employee", employeeId, Object.fromEntries(keys.map((k) => [k, data[k] ?? null])));
    const show = (o: Partial<Employee>) => Object.fromEntries(changed.map((k) => [k, k === "bankAccount" ? (o[k] ? `…${String(o[k]).slice(-4)}` : null) : (o[k] ?? null)]));
    await audit(me.id, "hr_employee", employeeId, "update", { from: show(old), to: show(data) });
  } else {
    const pay = z.object(SalaryFields).safeParse(raw);
    if (!pay.success) return { fieldErrors: fe(pay.error) };
    if (!nontaxOk(pay.data)) return { fieldErrors: { allowanceNontax: "Lớn hơn phụ cấp" } };
    const fromMonth = (v.startDate ?? todayISO()).slice(0, 7);
    const id = await s.tx(async (q) => {
      const eid = await hrInsert(q, "hr_employee", data);
      await hrInsert(q, "hr_salary", { employeeId: eid, fromMonth, ...pay.data, createdById: me.id });
      return eid;
    });
    await audit(me.id, "hr_employee", id, "create", { fullName: data.fullName, ...pay.data });
  }
  done();
  return { ok: true };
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
    `INSERT INTO app.hr_salary (employee_id, from_month, base_salary, insurance_base, allowance, allowance_nontax, note, created_by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (employee_id, from_month) DO UPDATE SET base_salary = EXCLUDED.base_salary, insurance_base = EXCLUDED.insurance_base, allowance = EXCLUDED.allowance,
       allowance_nontax = EXCLUDED.allowance_nontax, note = EXCLUDED.note, created_by_id = EXCLUDED.created_by_id, created_at = now() RETURNING id`,
    [employeeId, v.fromMonth, v.baseSalary, v.insuranceBase ?? null, v.allowance, v.allowanceNontax, v.note ?? null, me.id],
  );
  await audit(me.id, "hr_salary", row.id, old ? "update" : "create", { employeeId, from: old ?? null, to: v });
  done();
  const closed = payrolls.filter((p) => p.status !== "DRAFT" && p.month >= v.fromMonth).map((p) => fmtMonth(p.month)).sort();
  return { ok: true, notice: closed.length ? `Lương ${closed.join(", ")} đã chốt, không tính lại theo mức mới` : undefined };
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

/* ---------------- Ngày lễ, tham số thuế & bảo hiểm (Thông số kinh doanh › Lương & ngày lễ) ---------------- */

/** Tính lại số ngày của đơn còn hiệu lực chạm các ngày lễ vừa đổi; đơn chỉ còn toàn ngày lễ thì huỷ */
async function refreshLeaveDays(q: Query, dates: string[]) {
  const holidays = new Set((await loadHolidays(q)).map((h) => h.date));
  const rows = await q<{ id: string; start_date: string; end_date: string; start_half: boolean; end_half: boolean; days: number }>(
    "SELECT id, start_date, end_date, start_half, end_half, days FROM app.hr_leave WHERE status IN ('PENDING', 'APPROVED') AND start_date <= $2 AND end_date >= $1 FOR UPDATE", [dates[0], dates.at(-1)],
  );
  let n = 0;
  for (const l of rows) {
    const days = workingDays(l.start_date, l.end_date, l.start_half, l.end_half, holidays);
    if (days === Number(l.days)) continue;
    n++;
    if (days > 0) await hrUpdate(q, "hr_leave", l.id, { days });
    else await hrUpdate(q, "hr_leave", l.id, { status: "CANCELLED", decisionNote: "Trùng ngày lễ" });
  }
  return n;
}
const leavesChanged = (n: number) => (n ? `Đã tính lại số ngày của ${n} đơn nghỉ` : undefined);

const HolidaySchema = z.object({ name: z.string().trim().min(2, "Nhập tên").max(100), start: date, end: dateOpt }).refine((v) => !v.end || v.end >= v.start, { message: "Sau ngày bắt đầu", path: ["end"] });

export async function addHoliday(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = HolidaySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const { name, start, end = start } = parsed.data;
  const dates: string[] = [];
  for (let d = new Date(`${start}T00:00:00Z`); d.toISOString().slice(0, 10) <= end && dates.length < 32; d = new Date(d.getTime() + 86_400_000)) if (d.getUTCDay() !== 0) dates.push(d.toISOString().slice(0, 10));
  if (!dates.length) return { fieldErrors: { start: "Chủ nhật vốn đã nghỉ, chọn ngày nghỉ bù" } };
  if (dates.length > 31) return { fieldErrors: { end: "Tối đa 31 ngày" } };
  const n = await (await sql()).tx(async (q) => {
    for (const d of dates) await q("INSERT INTO app.hr_holiday (date, name) VALUES ($1, $2) ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name", [d, name]);
    return refreshLeaveDays(q, dates);
  });
  await audit(me.id, "hr_holiday", undefined, "create", { name, dates });
  revalidatePath("/", "layout");
  return { ok: true, notice: leavesChanged(n) };
}

export async function deleteHoliday(day: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  if (!date.safeParse(day).success) return { error: "Ngày không hợp lệ" };
  const n = await (await sql()).tx(async (q) => {
    await q("DELETE FROM app.hr_holiday WHERE date = $1", [day]);
    return refreshLeaveDays(q, [day]);
  });
  await audit(me.id, "hr_holiday", undefined, "delete", { date: day });
  revalidatePath("/", "layout");
  return { ok: true, notice: leavesChanged(n) };
}

const pctField = z.coerce.number({ invalid_type_error: "Nhập số" }).min(0).max(100);
const StatutorySchema = z.object({
  fromMonth: monthStr, personalDeduction: vnd, dependentDeduction: vnd, flatTaxRate: pctField, flatTaxFrom: vnd, insuranceCap: vnd, regionMinWage: vnd,
  empSocial: pctField, empHealth: pctField, empUnemployment: pctField, coSocial: pctField, coHealth: pctField, coUnemployment: pctField, unionFee: pctField, note: opt,
});

/** Tham số thuế + bảo hiểm của một kỳ (từ tháng …). Trùng tháng thì ghi đè */
export async function saveStatutory(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const parsed = StatutorySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const brackets: [number | null, number][] = [];
  for (let i = 0; i < 7; i++) {
    const to = stripThousands(form.get(`to${i}`) ?? ""), pct = String(form.get(`pct${i}`) ?? "").trim();
    if (!pct) continue;
    if (!(Number(pct) >= 0 && Number(pct) <= 100) || (to !== "" && !(Number(to) > (brackets.at(-1)?.[0] ?? 0)))) return { fieldErrors: { brackets: "Mức sau phải cao hơn mức trước, thuế suất từ 0 đến 100" } };
    brackets.push([to === "" ? null : Number(to), Number(pct)]);
  }
  if (!brackets.length || brackets.at(-1)![0] !== null || brackets.slice(0, -1).some((b) => b[0] === null)) return { fieldErrors: { brackets: "Chỉ bậc cuối cùng để trống mức trên" } };
  const { statutory } = await hrData();
  const old = statutory.find((x) => x.fromMonth === v.fromMonth);
  const row = { ...v, note: v.note ?? null, taxBrackets: JSON.stringify(brackets) };
  const q = (await sql()).query, e = Object.entries(row), col = (k: string) => `"${k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}"`;
  await q(
    `INSERT INTO app.hr_statutory (${e.map(([k]) => col(k)).join(", ")}) VALUES (${e.map((_, i) => `$${i + 1}`).join(", ")})
     ON CONFLICT (from_month) DO UPDATE SET ${e.filter(([k]) => k !== "fromMonth").map(([k]) => `${col(k)} = EXCLUDED.${col(k)}`).join(", ")}`, e.map(([, x]) => x),
  );
  await audit(me.id, "hr_statutory", undefined, old ? "update" : "create", { from: old ?? null, to: { ...v, taxBrackets: brackets } });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteStatutory(fromMonth: string): Promise<FormState> {
  const me = await requireUser();
  if (!canManageHR(me)) return only;
  const { statutory } = await hrData();
  const old = statutory.find((x) => x.fromMonth === fromMonth);
  if (!old) return { error: "Không tìm thấy" };
  if (statutory.length < 2) return { error: "Phải còn ít nhất một kỳ" };
  await (await sql()).query("DELETE FROM app.hr_statutory WHERE from_month = $1", [fromMonth]);
  await audit(me.id, "hr_statutory", undefined, "delete", { ...old });
  revalidatePath("/", "layout");
  return { ok: true };
}
