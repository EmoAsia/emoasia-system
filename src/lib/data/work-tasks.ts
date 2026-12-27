import { findBookingByRef, findRequestByRef } from "../domain/code";
import type { Booking, ISODate, Lead, Role, User } from "../domain/types";
import { WORK_TEAM_LABEL, type TaskCreate, type TaskFilter, type TaskPatch, type WorkTask, type WorkTeam } from "../domain/work-task";
import { canDeleteTask, canManageTasks, canSeeBooking, canSeeRequest, canSeeTask, canSeeTasksOf, canTakeTask, canUseTasks, taskTeams } from "../rbac";
import { fromRow, insertRow, updateRow } from "./rows";
import type { Query } from "./sql";
import { notifyRoles, notifyUsers } from "./trip-notify";

/**
 * Công việc: một bộ hàm cho giao diện, REST (/api/v1/tasks) và MCP — cùng quyền, thông báo, nhật ký (docs/TASKS.md).
 * Hàm ghi chạy trong transaction của nơi gọi, chỉ dùng `q`.
 */
export interface TaskCtx {
  user: User;
  d: { users: User[]; bookings: Booking[]; requests: Lead[] };
  /** Đang đăng nhập thay (`impersonatorTag`): ghi kèm nhật ký */
  tag?: Record<string, unknown>;
}

/** Lỗi báo cho người gọi; `status` = mã HTTP */
export class TaskError extends Error {
  constructor(public status: 400 | 403 | 404 | 409, message: string, /** Gửi nhiều việc: từng việc sai, `index` đếm từ 0 */ public details?: { index: number; message: string }[]) { super(message); }
}

const isUuid = (s: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
const TS = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;
const COLS = `id, team, title, detail, status, ARRAY(SELECT a.user_id::text FROM app.work_task_assignee a WHERE a.task_id = work_task.id ORDER BY a.created_at, a.user_id) AS assignee_ids, to_char(due_date, 'YYYY-MM-DD') AS due_date, due_time, booking_id, request_id, link, external_ref,
  created_by, done_by, ${TS("done_at")}, ${TS("created_at")}, ${TS("updated_at")}`;
const read = async (q: Query, where: string, params: unknown[]) => (await q(`SELECT ${COLS} FROM app.work_task WHERE ${where}`, params)).map((r) => fromRow<WorkTask>(r));

const NOT_FOUND = "Không tìm thấy việc (hoặc bạn không có quyền xem)";
const mustUse = (user: User) => { if (!canUseTasks(user)) throw new TaskError(403, "Vai trò của bạn không dùng module Công việc"); };

function bookingOf(c: TaskCtx, ref: string): Booking {
  const seen = c.d.bookings.filter((b) => canSeeBooking(c.user, b));
  const b = seen.find((x) => x.id === ref) ?? findBookingByRef(seen, ref);
  if (b === "AMBIGUOUS") throw new TaskError(400, `Code "${ref}" trùng nhiều booking — dùng số booking (EA26-0142) hoặc id`);
  if (!b) throw new TaskError(400, `Không tìm thấy booking "${ref}" (hoặc bạn không có quyền xem)`);
  return b;
}
const bookingId = (c: TaskCtx, ref: string) => bookingOf(c, ref).id;
function requestId(c: TaskCtx, ref: string): string {
  const r = findRequestByRef(c.d.requests.filter((x) => canSeeRequest(c.user, x)), c.d.bookings, ref);
  if (r === "AMBIGUOUS") throw new TaskError(400, `Mã "${ref}" trùng nhiều request — dùng id`);
  if (!r) throw new TaskError(400, `Không tìm thấy request "${ref}" (hoặc bạn không có quyền xem)`);
  return r.id;
}

/** Người này nhận việc được: đang hoạt động, thuộc team Điều hành hoặc Sales. Việc nhiều vai trò nên không bắt cùng team với việc */
const canBeAssigned = (u: User | undefined): boolean => !!u && (canTakeTask(u, "OPS") || canTakeTask(u, "SALES"));

/** Không ghi ai phụ trách: Sales tự thêm việc sales thì là của mình; việc có booking thì về sales chính / điều hành phụ trách, người đó đã khoá hoặc rời team thì để trống */
function defaultAssignees(c: TaskCtx, team: WorkTeam, b: Booking | undefined, both = false): string[] {
  const ready = (id?: string) => (id && canBeAssigned(c.d.users.find((u) => u.id === id)) ? [id] : []);
  if (both) return [...new Set([...ready(b?.salesId), ...ready(b?.opsOwnerId)])];
  if (team === "SALES" && c.user.role === "SALES") return [c.user.id];
  return ready(team === "SALES" ? b?.salesId : b?.opsOwnerId);
}
/** Kiểm thay đổi người phụ trách. Người không quản lý team của việc chỉ thêm / bỏ được chính mình */
function checkAssignees(c: TaskCtx, team: WorkTeam, to: string[], from: string[]) {
  const added = to.filter((x) => !from.includes(x)), removed = from.filter((x) => !to.includes(x));
  for (const id of added) {
    const u = c.d.users.find((x) => x.id === id);
    // Tự nhận việc thì chỉ cần dùng được module (vd. tài khoản quản lý chưa gắn team)
    if (id !== c.user.id && !canBeAssigned(u)) throw new TaskError(400, `Người phụ trách ${u ? `"${u.name}"` : `"${id}"`} không hoạt động hoặc không thuộc team Điều hành / Sales`);
  }
  if (!canManageTasks(c.user, team) && [...added, ...removed].some((x) => x !== c.user.id)) throw new TaskError(403, "Bạn chỉ nhận việc về mình hoặc rời việc, không thêm / bỏ được người khác");
}
async function setAssignees(q: Query, taskId: string, to: string[]) {
  await q("DELETE FROM app.work_task_assignee WHERE task_id = $1 AND NOT (user_id = ANY($2::uuid[]))", [taskId, to]);
  if (to.length) await q("INSERT INTO app.work_task_assignee (task_id, user_id) SELECT $1::uuid, x FROM unnest($2::uuid[]) AS x ON CONFLICT DO NOTHING", [taskId, to]);
}

const audit = (q: Query, c: TaskCtx, id: string, action: string, detail: Record<string, unknown>) =>
  insertRow(q, "audit_log", { userId: c.user.id, entity: "work_task", entityId: id, action, detail: { ...detail, ...c.tag } });

/** Báo người nhận: một lần ghi nhiều việc thì mỗi người một tin. Việc đưa sang team mình không quản mà chưa có người nhận thì báo quản lý team đó */
async function notify(q: Query, actor: User, tasks: (Pick<WorkTask, "team" | "title" | "assigneeIds"> & { added: string[] })[]) {
  const text = (verb: string, xs: { title: string }[]) => `${actor.name} ${verb} ${xs.length === 1 ? `việc: ${xs[0].title}` : `${xs.length} việc`}`;
  const by = new Map<string, typeof tasks>();
  for (const t of tasks) for (const id of t.added) by.set(id, [...(by.get(id) ?? []), t]);
  for (const [uid, xs] of by) await notifyUsers(q, [uid], actor.id, text("giao bạn", xs), "/tasks");
  for (const team of ["OPS", "SALES"] as const) {
    const xs = tasks.filter((t) => !t.assigneeIds.length && t.team === team);
    if (!xs.length || taskTeams(actor).includes(team)) continue;
    const role: Role = team === "OPS" ? "OPS_MANAGER" : "SALES_MANAGER";
    const has = (await q("SELECT 1 FROM app.app_user WHERE active AND role = $1 LIMIT 1", [role])).length > 0;
    await notifyRoles(q, [has ? role : "MANAGER"], actor.id, text(`chuyển sang ${WORK_TEAM_LABEL[team]}`, xs), "/tasks");
  }
}

const mineSql = (n: string) => `EXISTS (SELECT 1 FROM app.work_task_assignee a WHERE a.task_id = work_task.id AND a.user_id = ${n}::uuid)`;
/** Điều kiện SQL ứng với `canSeeTask` */
function scope(user: User, params: unknown[]) {
  params.push(taskTeams(user), user.id);
  const n = params.length;
  return `(team = ANY($${n - 1}::text[]) OR ${mineSql(`$${n}`)} OR created_by = $${n}::uuid)`;
}

export async function listWorkTasks(q: Query, c: TaskCtx, f: TaskFilter = {}): Promise<{ total: number; tasks: WorkTask[] }> {
  mustUse(c.user);
  const p: unknown[] = [];
  // Hỏi đúng một booking mình phụ trách: thấy cả việc của team kia (chỉ xem)
  const b = f.booking ? bookingOf(c, f.booking) : undefined;
  const w = b && canSeeTasksOf(c.user, b) ? [] : [scope(c.user, p)];
  const add = (sql: (n: string) => string, v: unknown) => { p.push(v); w.push(sql(`$${p.length}`)); };
  if (f.team) add((n) => `team = ${n}`, f.team);
  if (f.status?.length) add((n) => `status = ANY(${n}::text[])`, f.status);
  if (f.assignee === "none") w.push("NOT EXISTS (SELECT 1 FROM app.work_task_assignee a WHERE a.task_id = work_task.id)");
  else if (f.assignee) {
    const id = f.assignee === "me" ? c.user.id : f.assignee;
    if (!isUuid(id)) throw new TaskError(400, "assignee phải là id người dùng, me hoặc none");
    add(mineSql, id);
  }
  if (b) add((n) => `booking_id = ${n}::uuid`, b.id);
  if (f.request) add((n) => `request_id = ${n}::uuid`, requestId(c, f.request));
  if (f.externalRef) add((n) => `external_ref = ${n}`, f.externalRef);
  if (f.dueFrom) add((n) => `due_date >= ${n}::date`, f.dueFrom);
  if (f.dueTo) add((n) => `due_date <= ${n}::date`, f.dueTo);
  if (f.updatedSince) add((n) => `updated_at >= ${n}::timestamptz`, f.updatedSince);
  if (f.query?.trim()) add((n) => `strpos(lower(title || ' ' || coalesce(detail, '')), lower(${n})) > 0`, f.query.trim());
  const where = w.join(" AND ");
  const [{ n }] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM app.work_task WHERE ${where}`, p);
  p.push(f.limit ?? 50, f.offset ?? 0);
  // Hạn gần trước, không hạn xuống cuối; thêm id để sang trang không lặp dòng
  const tasks = await read(q, `${where} ORDER BY work_task.due_date NULLS LAST, due_time NULLS LAST, work_task.created_at, id LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
  return { total: n, tasks };
}

/** Việc còn lại / quá hạn người này thấy được (số trên menu): mọi việc chưa xong có hạn tới hôm nay */
export async function dueTaskCount(q: Query, user: User, today: ISODate): Promise<number> {
  const p: unknown[] = [];
  const w = scope(user, p);
  p.push(today);
  const [r] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM app.work_task WHERE ${w} AND status <> 'DONE' AND due_date <= $${p.length}::date`, p);
  return r.n;
}

/** Trang Công việc: mọi việc chưa xong + việc xong trong 30 ngày. `booking`: chỉ việc chưa xong của booking đó (panel booking), người cùng phụ trách thấy cả việc của team kia */
export async function taskBoard(q: Query, user: User, booking?: Booking): Promise<{ open: WorkTask[]; done: WorkTask[] }> {
  const p: unknown[] = [];
  const w = booking && canSeeTasksOf(user, booking) ? "true" : scope(user, p);
  if (booking) p.push(booking.id);
  const [open, done] = await Promise.all([
    read(q, `${w} AND status <> 'DONE'${booking ? ` AND booking_id = $${p.length}::uuid` : ""} ORDER BY work_task.due_date NULLS LAST, due_time NULLS LAST, work_task.created_at, id LIMIT 1000`, p),
    booking ? [] : read(q, `${w} AND status = 'DONE' AND work_task.done_at > now() - interval '30 days' ORDER BY work_task.done_at DESC, id LIMIT 300`, p),
  ]);
  return { open, done };
}

/** `lock` = lấy để sửa: khoá dòng, việc chỉ xem được thì báo lỗi */
export async function getWorkTask(q: Query, c: TaskCtx, id: string, lock = false): Promise<WorkTask> {
  mustUse(c.user);
  const [t] = isUuid(id) ? await read(q, `id = $1${lock ? " FOR UPDATE" : ""}`, [id]) : [];
  if (t && canSeeTask(c.user, t)) return t;
  const b = t?.bookingId ? c.d.bookings.find((x) => x.id === t.bookingId) : undefined;
  if (!t || !b || !canSeeTasksOf(c.user, b)) throw new TaskError(404, NOT_FOUND);
  if (lock) throw new TaskError(403, "Việc của người khác trong booking này: bạn chỉ xem được");
  return t;
}

/** Một việc: ném lỗi gốc. Nhiều việc: gom mọi việc sai vào một lỗi để bên gọi sửa một lần */
function failAll(errors: { index: number; error: TaskError }[], total: number) {
  if (!errors.length) return;
  if (total === 1) throw errors[0].error;
  const details = errors.map((x) => ({ index: x.index, message: x.error.message }));
  throw new TaskError(400, `${details.length}/${total} việc sai, chưa ghi việc nào:\n${details.map((x) => `- Việc thứ ${x.index + 1}: ${x.message}`).join("\n")}`, details);
}

/** Tạo một hoặc nhiều việc; một việc sai thì không tạo việc nào. `created: false` = externalRef đã có, trả việc cũ nguyên trạng */
export async function createWorkTasks(q: Query, c: TaskCtx, input: TaskCreate[]): Promise<{ created: boolean; task: WorkTask }[]> {
  mustUse(c.user);
  // Bên gọi xếp việc gấp trước: giờ tạo cách nhau 1ms để danh sách giữ đúng thứ tự gửi khi cùng hạn
  const at = Date.now();
  const errors: { index: number; error: TaskError }[] = [], seen = new Set<string>();
  const rows = input.flatMap((v, i) => {
    try {
      if (v.externalRef && seen.has(v.externalRef)) throw new TaskError(400, `externalRef "${v.externalRef}" bị lặp trong cùng một lần gửi`);
      if (v.externalRef) seen.add(v.externalRef);
      if (v.dueTime && !v.dueDate) throw new TaskError(400, "Có giờ hạn thì phải có ngày hạn");
      if (v.both && v.assigneeIds) throw new TaskError(400, "Gửi both hoặc assigneeIds, không gửi cả hai");
      if (v.both && !v.booking) throw new TaskError(400, "both cần có booking để biết sales và điều hành nào");
      const b = v.booking ? bookingOf(c, v.booking) : undefined;
      const assigneeIds = v.assigneeIds ? [...new Set(v.assigneeIds)] : defaultAssignees(c, v.team, b, v.both);
      if (v.assigneeIds) checkAssignees(c, v.team, assigneeIds, []);
      const done = v.status === "DONE";
      return [{
        team: v.team, title: v.title, detail: v.detail || undefined, status: v.status ?? "TODO", assigneeIds, dueDate: v.dueDate, dueTime: v.dueTime, link: v.link, externalRef: v.externalRef,
        bookingId: b?.id, requestId: v.request ? requestId(c, v.request) : undefined,
        createdBy: c.user.id, createdAt: new Date(at + i).toISOString(), ...(done ? { doneAt: new Date().toISOString(), doneBy: c.user.id } : {}),
      }];
    } catch (e) {
      if (!(e instanceof TaskError)) throw e;
      errors.push({ index: i, error: e });
      return [];
    }
  });
  failAll(errors, input.length);
  const ids: { id: string; created: boolean }[] = new Array(rows.length);
  // Ghi theo thứ tự mã: hai lượt gửi cùng bộ mã theo thứ tự khác nhau không khoá chéo nhau
  const order = rows.map((_, i) => i).sort((a, b) => ((rows[a].externalRef ?? "") < (rows[b].externalRef ?? "") ? -1 : 1));
  for (const i of order) {
    const { externalRef, assigneeIds, ...r } = rows[i];
    if (externalRef) {
      // Giữ chỗ mã trước: lượt khác đang ghi cùng mã thì chờ xong rồi thấy việc đã có
      const [n] = await q<{ id: string }>("INSERT INTO app.work_task (team, title, external_ref) VALUES ($1, $2, $3) ON CONFLICT (external_ref) DO NOTHING RETURNING id", [r.team, r.title, externalRef]);
      if (!n) {
        const [old] = await read(q, "external_ref = $1", [externalRef]);
        if (!old || !canSeeTask(c.user, old)) errors.push({ index: i, error: new TaskError(409, `externalRef "${externalRef}" đã được dùng`) });
        else ids[i] = { id: old.id, created: false };
        continue;
      }
      await updateRow(q, "work_task", n.id, r);
      ids[i] = { id: n.id, created: true };
    } else ids[i] = { id: await insertRow(q, "work_task", r), created: true };
    await setAssignees(q, ids[i].id, assigneeIds);
  }
  failAll(errors.sort((a, b) => a.index - b.index), input.length);
  const by = new Map((await read(q, "id = ANY($1::uuid[])", [ids.map((x) => x.id)])).map((t) => [t.id, t]));
  const out = ids.map((x) => ({ created: x.created, task: by.get(x.id)! }));
  const fresh = out.filter((x) => x.created).map((x) => x.task);
  for (const t of fresh) await audit(q, c, t.id, "create", { title: t.title, team: t.team, assigneeIds: t.assigneeIds });
  await notify(q, c.user, fresh.filter((t) => t.status !== "DONE").map((t) => ({ ...t, added: t.assigneeIds })));
  return out;
}

export async function updateWorkTask(q: Query, c: TaskCtx, id: string, v: TaskPatch): Promise<WorkTask> {
  const t = await getWorkTask(q, c, id, true);
  const team = v.team ?? t.team;
  const moved = team !== t.team;
  const next: Record<string, unknown> = {};
  const set = (k: keyof WorkTask, val: unknown) => { if ((val ?? null) !== (t[k] ?? null)) next[k] = val ?? null; };
  // Chuyển team: chỉ giữ người thuộc team mới, trừ khi gửi kèm danh sách mới
  const kept = moved ? t.assigneeIds.filter((id) => { const u = c.d.users.find((x) => x.id === id); return !!u && canTakeTask(u, team); }) : t.assigneeIds;
  const people = v.assigneeIds ? [...new Set(v.assigneeIds)] : kept;
  checkAssignees(c, team, people, kept);
  const added = people.filter((x) => !t.assigneeIds.includes(x));
  const newPeople = added.length > 0 || people.length !== t.assigneeIds.length;
  set("team", team);
  if (v.title !== undefined) set("title", v.title);
  if (v.detail !== undefined) set("detail", v.detail || null);
  if (v.link !== undefined) set("link", v.link);
  if (v.booking !== undefined) set("bookingId", v.booking && bookingId(c, v.booking));
  if (v.request !== undefined) set("requestId", v.request && requestId(c, v.request));
  const dueDate = v.dueDate !== undefined ? v.dueDate : t.dueDate;
  if (v.dueTime && !dueDate) throw new TaskError(400, "Có giờ hạn thì phải có ngày hạn");
  if (v.dueDate !== undefined) set("dueDate", v.dueDate);
  if (!dueDate) set("dueTime", null);
  else if (v.dueTime !== undefined) set("dueTime", v.dueTime);
  if (v.status && v.status !== t.status) {
    next.status = v.status;
    if (v.status === "DONE" || t.status === "DONE") {
      next.doneAt = v.status === "DONE" ? new Date().toISOString() : null;
      next.doneBy = v.status === "DONE" ? c.user.id : null;
    }
  }
  const keys = Object.keys(next);
  if (!keys.length && !newPeople) return t;
  if (newPeople) await setAssignees(q, t.id, people);
  await updateRow(q, "work_task", t.id, { ...next, updatedAt: new Date().toISOString() });
  const [now] = await read(q, "id = $1", [t.id]);
  const old = t as unknown as Record<string, unknown>;
  await audit(q, c, t.id, "update", {
    from: { ...Object.fromEntries(keys.map((k) => [k, old[k] ?? null])), ...(newPeople ? { assigneeIds: t.assigneeIds } : {}) },
    to: { ...next, ...(newPeople ? { assigneeIds: people } : {}) },
  });
  if (now.status !== "DONE" && (moved || added.length)) await notify(q, c.user, [{ ...now, added }]);
  return now;
}

export async function deleteWorkTask(q: Query, c: TaskCtx, id: string): Promise<WorkTask> {
  const t = await getWorkTask(q, c, id, true);
  if (!canDeleteTask(c.user, t)) throw new TaskError(403, "Chỉ người tạo hoặc quản lý của team được xoá việc");
  await q("DELETE FROM app.work_task WHERE id = $1", [t.id]);
  await audit(q, c, t.id, "delete", { task: t });
  return t;
}
