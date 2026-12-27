import type { Query } from "../data/sql";
import { TaskError, createWorkTasks, deleteWorkTask, getWorkTask, listWorkTasks, updateWorkTask, type TaskCtx } from "../data/work-tasks";
import type { TaskCreate, TaskFilter, TaskPatch, WorkTask } from "../domain/work-task";
import { canSeeBooking, canSeeRequest, canSeeTask } from "../rbac";
import { bookingUrl, leadUrl } from "../trip-nav";
import { hasHidden, maskContacts } from "./mask";
import type { Tx } from "./write-tools";

/** Công việc cho bên ngoài: MCP (server.ts) và REST /api/v1/tasks trả cùng một dạng — docs/TASKS.md */
export type TaskApiCtx = TaskCtx & { baseUrl: string };

export function taskView(c: TaskApiCtx, t: WorkTask) {
  const person = (id?: string) => (id ? { id, name: c.d.users.find((u) => u.id === id)?.name ?? null } : null);
  const url = (p: string) => c.baseUrl.replace(/\/$/, "") + p;
  // Người nhận việc chưa chắc xem được booking / request gắn kèm (vd. Ops không xem request)
  const b = c.d.bookings.find((x) => x.id === t.bookingId), r = c.d.requests.find((x) => x.id === t.requestId);
  return {
    id: t.id, team: t.team, title: maskContacts(t.title), detail: maskContacts(t.detail) ?? null, status: t.status,
    assignees: t.assigneeIds.map((id) => person(id)!), dueDate: t.dueDate ?? null, dueTime: t.dueTime ?? null,
    booking: b && canSeeBooking(c.user, b) ? { id: b.id, bookingNo: b.bookingNo, code: b.code, url: url(bookingUrl(b)) } : null,
    request: r && canSeeRequest(c.user, r) ? { id: r.id, code: r.code ?? null, url: url(leadUrl(r)) } : null,
    link: t.link ?? null, externalRef: t.externalRef ?? null,
    createdBy: person(t.createdBy), createdAt: t.createdAt, updatedAt: t.updatedAt, doneBy: person(t.doneBy), doneAt: t.doneAt ?? null,
    // false = việc của người khác trong booking mình cùng phụ trách, chỉ xem
    canEdit: canSeeTask(c.user, t),
  };
}

const noHidden = (v: unknown) => { if (hasHidden(v)) throw new TaskError(400, "Nội dung có chữ đã bị che ([SĐT ẩn]…) — bỏ phần đó, không thì mất số thật"); };

export async function findTasks(q: Query, c: TaskApiCtx, f: TaskFilter) {
  const { total, tasks } = await listWorkTasks(q, c, f);
  return { total, count: tasks.length, offset: f.offset ?? 0, tasks: tasks.map((t) => taskView(c, t)) };
}
export const oneTask = async (q: Query, c: TaskApiCtx, id: string) => taskView(c, await getWorkTask(q, c, id));
export async function addTasks(tx: Tx, c: TaskApiCtx, input: TaskCreate[]) {
  noHidden(input);
  const out = await tx((q) => createWorkTasks(q, c, input));
  return { created: out.filter((x) => x.created).length, tasks: out.map((x) => ({ created: x.created, ...taskView(c, x.task) })) };
}
export async function patchTask(tx: Tx, c: TaskApiCtx, id: string, v: TaskPatch) {
  noHidden(v);
  return taskView(c, await tx((q) => updateWorkTask(q, c, id, v)));
}
export async function removeTask(tx: Tx, c: TaskApiCtx, id: string) {
  const t = await tx((q) => deleteWorkTask(q, c, id));
  return { ok: true, id: t.id };
}
