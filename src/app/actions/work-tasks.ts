"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-dialog";
import { db, impersonatorTag } from "@/lib/data/repo";
import { sql, type Query } from "@/lib/data/sql";
import { TaskError, createWorkTasks, deleteWorkTask, getWorkTask, updateWorkTask, type TaskCtx } from "@/lib/data/work-tasks";
import { textMatcher } from "@/lib/search-text";
import { fmtDate } from "@/lib/domain/dates";
import { taskSchemas, type TaskPatch, type WorkStatus, type WorkTask, type WorkTeam } from "@/lib/domain/work-task";
import { tasksEnabled } from "@/lib/features";
import { OPENED } from "@/lib/form-merge";
import { canManageTasks, canSeeBooking, canUseTasks } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Trang Công việc — cùng bộ hàm với REST / MCP (docs/TASKS.md); quyền kiểm trong `work-tasks.ts` */
async function run(fn: (q: Query, c: TaskCtx) => Promise<unknown>): Promise<ActionState> {
  const user = await requireUser();
  const [d, tag] = await Promise.all([db(), impersonatorTag()]);
  if (!tasksEnabled(d.settings)) return { error: "Module Công việc đang tắt (Quản trị › Tính năng)" };
  try {
    await (await sql()).tx((q) => fn(q, { user, d, tag }));
  } catch (e) {
    if (e instanceof TaskError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

const FIELDS = ["title", "detail", "team", "assigneeIds", "dueDate", "dueTime", "booking", "link"] as const;
type Field = (typeof FIELDS)[number];
const LABEL: Record<Field, string> = { title: "Tiêu đề", detail: "Chi tiết", team: "Team", assigneeIds: "Người phụ trách", dueDate: "Hạn", dueTime: "Giờ", booking: "Booking", link: "Link" };
const now = (t: WorkTask, k: Field) => (k === "booking" ? t.bookingId : k === "assigneeIds" ? [...t.assigneeIds].sort().join(",") : t[k]) ?? "";
/** Ô người phụ trách gửi các id nối bằng dấu phẩy, đã xếp thứ tự */
const ids = (x: string) => x.split(",").filter(Boolean);
const errorsOf = (issues: { path: (string | number)[]; message: string }[]): ActionState => ({ error: "Kiểm tra lại các ô báo đỏ", fieldErrors: Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message])) });
/** Ô chữ nhiều dòng của trình duyệt gửi \r\n */
const text = (x: unknown) => (typeof x === "string" ? x.replace(/\r\n/g, "\n").trim() : "");

/** Thêm (không có `id`) hoặc sửa. Sửa: chỉ ghi ô vừa đổi so với lúc mở form, ô người khác vừa đổi thì báo lại */
export async function saveTask(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  await requireUser();
  const sent = Object.fromEntries(FIELDS.filter((k) => form.has(k)).map((k) => [k, text(form.get(k))])) as Partial<Record<Field, string>>;
  if (!id) {
    // Form có ô người phụ trách mà để Chưa giao = chủ ý; không có ô (Sales) thì app tự giao theo booking
    const v = taskSchemas.create.safeParse(Object.fromEntries(Object.entries(sent).filter(([k, x]) => x || k === "title" || k === "assigneeIds").map(([k, x]) => [k, k === "assigneeIds" ? ids(x) : x])));
    if (!v.success) return errorsOf(v.error.issues);
    return run((q, c) => createWorkTasks(q, c, [v.data]));
  }
  let was: Partial<Record<Field, unknown>> = {};
  try { was = JSON.parse(String(form.get(OPENED) ?? "{}")); } catch { /* không có bản lúc mở: so với DB */ }
  const opened = (k: Field) => (k in was ? text(was[k]) : undefined);
  const changed = FIELDS.filter((k) => sent[k] !== undefined && sent[k] !== opened(k));
  const v = taskSchemas.patch.safeParse(Object.fromEntries(changed.map((k) => [k, k === "assigneeIds" ? ids(sent[k]!) : sent[k] || (k === "title" ? "" : null)])));
  if (!v.success) return errorsOf(v.error.issues);
  if (!changed.length) return { ok: true };
  return run(async (q, c) => {
    const t = await getWorkTask(q, c, id, true);
    const clash = changed.filter((k) => opened(k) !== undefined && now(t, k) !== opened(k) && now(t, k) !== sent[k]);
    if (clash.length) throw new TaskError(409, `Chưa lưu. Người khác vừa đổi ${clash.map((k) => LABEL[k]).join(", ")}. Đóng và mở lại form để sửa trên bản mới`);
    const p = v.data as TaskPatch;
    // Đổi team trong form: giữ đúng những người đang chọn trên màn, không tự bỏ ai
    if (p.team && !p.assigneeIds && sent.assigneeIds !== undefined && canManageTasks(c.user, p.team)) p.assigneeIds = ids(sent.assigneeIds);
    await updateWorkTask(q, c, id, p);
  });
}

/** Thao tác một chạm: tick xong / mở lại / bắt đầu làm, nhận / rời việc, chuyển team */
export async function patchTask(id: string, p: { status?: WorkStatus; team?: WorkTeam; join?: boolean }): Promise<ActionState> {
  await requireUser();
  const v = taskSchemas.patch.safeParse({ status: p.status, team: p.team });
  if (!v.success) return { error: "Thao tác không hợp lệ" };
  return run(async (q, c) => {
    if (p.join === undefined) return updateWorkTask(q, c, id, v.data);
    const others = (await getWorkTask(q, c, id, true)).assigneeIds.filter((x) => x !== c.user.id);
    return updateWorkTask(q, c, id, { assigneeIds: p.join ? [...others, c.user.id] : others });
  });
}

export async function removeTask(id: string): Promise<ActionState> {
  return run((q, c) => deleteWorkTask(q, c, id));
}

export interface TaskBooking { id: string; name: string; ref: string }
/** Ô chọn booking trong form: tìm theo tên khách, số booking, code tour trong số booking xem được */
export async function findTaskBookings(query: string): Promise<TaskBooking[]> {
  const user = await requireUser();
  if (!canUseTasks(user)) return [];
  const hit = textMatcher(query);
  return (await db()).bookings
    .filter((b) => b.status !== "CANCELLED" && canSeeBooking(user, b) && hit(`${b.customerName} ${b.bookingNo} ${b.code}`))
    .sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 8)
    .map((b) => ({ id: b.id, name: b.customerName, ref: `${b.bookingNo} · ${b.code} · đến ${fmtDate(b.startDate)}` }));
}
