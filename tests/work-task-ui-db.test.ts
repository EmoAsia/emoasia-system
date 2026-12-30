import { beforeAll, describe, expect, it, vi } from "vitest";

/** Trang Công việc: form, tick, chuyển team, số trên menu — server action thật trên Postgres nhúng */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
import { findTaskBookings, patchTask, removeTask, saveTask } from "@/app/actions/work-tasks";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { shellCounts, watchVersion } from "@/lib/data/shell-counts";
import { sql } from "@/lib/data/sql";
import { taskItem } from "@/lib/data/task-item";
import { taskBoard } from "@/lib/data/work-tasks";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { dueText, taskGroup, taskOrder } from "@/lib/domain/work-task";
import { OPENED } from "@/lib/form-merge";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const U = {} as Record<"admin" | "ops" | "saleA" | "saleB" | "acc", User>;
const board = async (u: User, b?: string) => taskBoard((await sql()).query, u, b ? (await db()).bookings.find((x) => x.id === b) : undefined);
const byTitle = async (title: string) => (await q<{ id: string; team: string; detail: string | null; status: string; who: string[]; due: string | null }>("SELECT id, team, detail, status, ARRAY(SELECT a.user_id::text FROM app.work_task_assignee a WHERE a.task_id = work_task.id ORDER BY 1) AS who, to_char(due_date, 'YYYY-MM-DD') AS due FROM app.work_task WHERE title = $1", [title]))[0];
const today = todayISO();

beforeAll(async () => {
  const s = await sql(), id = {} as Record<string, string>;
  for (const [k, role, teams] of [["admin", "ADMIN", []], ["ops", "OPERATOR", ["OPS"]], ["saleA", "SALES", ["SALES"]], ["saleB", "SALES", ["SALES"]], ["acc", "ACCOUNTANT", []]] as const) id[k] = await insertRow(s.query, "app_user", { email: `ui-${k}@task.test`, name: `UI ${k}`, role, teams: [...teams] });
  const d = await db();
  for (const k of Object.keys(id)) U[k as keyof typeof U] = d.users.find((u) => u.id === id[k])!;
}, 120_000);

describe("nhóm theo hạn", () => {
  it("theo hạn của việc và ngày Việt Nam, không theo ngày khách đến", () => {
    // 02:00 sáng 05/01 ở Việt Nam = 19:00 04/01 UTC
    const t = todayISO(new Date("2027-01-04T19:00:00Z"));
    expect(t).toBe("2027-01-05");
    expect(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", undefined].map((x) => taskGroup(x, t))).toEqual(["LATE", "TODAY", "TOMORROW", "SOON", "SOON", "LATER", "NONE"]);
    expect(dueText({ dueDate: "2027-01-03", dueTime: "09:30" }, t)).toBe("03/01 09:30 · quá 2 ngày");
    expect(dueText({ dueDate: "2027-01-10" }, t)).toBe("10/01 · còn 5 ngày");
    expect(dueText({}, t)).toBe("");
    const xs = [{ n: 0 }, { dueDate: "2027-01-05", n: 1 }, { dueDate: "2027-01-05", dueTime: "09:30", n: 2 }, { dueDate: "2027-01-04", n: 12 }, { dueDate: "2027-01-04", n: 3 }];
    expect([...xs].sort((a, b) => (taskOrder(a) < taskOrder(b) ? -1 : 1)).map((x) => x.n)).toEqual([3, 12, 2, 1, 0]);
  });
});

describe("form", () => {
  it("thêm việc; ô sai báo đúng ô", async () => {
    expect((await actAs(U.saleA.id, () => saveTask(null, {}, fd({ title: "", team: "SALES" })))).fieldErrors).toHaveProperty("title");
    expect((await actAs(U.saleA.id, () => saveTask(null, {}, fd({ title: "x", team: "SALES", link: "abc" })))).fieldErrors).toHaveProperty("link");
    expect(await actAs(U.saleA.id, () => saveTask(null, {}, fd({ title: "UI một", team: "SALES", detail: "a\r\nb", dueDate: today, dueTime: "", booking: "", link: "" })))).toEqual({ ok: true });
    expect(await byTitle("UI một")).toMatchObject({ who: [U.saleA.id], detail: "a\nb", due: today, status: "TODO" });
  });
  it("sửa chỉ ghi ô mình đổi; ô người khác vừa đổi thì không đè", async () => {
    const t = await byTitle("UI một"), was = { title: "UI một", detail: "a\r\nb", team: "SALES", dueDate: today, dueTime: "", booking: "", link: "" };
    await q("UPDATE app.work_task SET due_date = $2 WHERE id = $1", [t.id, addDays(today, 3)]);
    const edit = (o: Record<string, string>) => actAs(U.saleA.id, () => saveTask(t.id, {}, fd({ ...was, ...o, [OPENED]: JSON.stringify(was) })));
    expect(await edit({ detail: "mới" })).toEqual({ ok: true });
    expect(await byTitle("UI một")).toMatchObject({ detail: "mới", due: addDays(today, 3) });
    expect((await edit({ dueDate: addDays(today, 9) })).error).toContain("Người khác vừa đổi Hạn");
    expect((await byTitle("UI một")).due).toBe(addDays(today, 3));
  });
});

describe("tick, chuyển, xoá", () => {
  it("sales khác không làm được gì; tick, mở lại, chuyển sang điều hành, Ops nhận việc", async () => {
    const { id } = await byTitle("UI một");
    for (const r of [await actAs(U.saleB.id, () => patchTask(id, { status: "DONE" })), await actAs(U.saleB.id, () => removeTask(id)), await actAs(U.acc.id, () => patchTask(id, { status: "DONE" }))]) expect(r.error).toBeTruthy();
    expect(await actAs(U.saleA.id, () => patchTask(id, { status: "DONE" }))).toEqual({ ok: true });
    expect((await board(U.saleA)).done.map((t) => t.id)).toContain(id);
    await actAs(U.saleA.id, () => patchTask(id, { status: "TODO" }));
    await actAs(U.saleA.id, () => patchTask(id, { team: "OPS" }));
    expect(await byTitle("UI một")).toMatchObject({ team: "OPS", who: [] });
    expect(await actAs(U.ops.id, () => patchTask(id, { join: true }))).toEqual({ ok: true });
    expect((await byTitle("UI một")).who).toEqual([U.ops.id]);
    expect((await actAs(U.ops.id, () => removeTask(id))).error).toBeTruthy();
    expect((await board(U.saleA)).open.map((t) => t.id)).toContain(id); // người tạo vẫn theo dõi được
    expect(await actAs(U.saleA.id, () => removeTask(id))).toEqual({ ok: true });
  });
  it("nhiều người: form chọn cả hai team, đổi team trong form giữ người đang chọn, tự rời việc", async () => {
    const two = [U.ops.id, U.saleA.id].sort();
    await actAs(U.admin.id, () => saveTask(null, {}, fd({ title: "UI chung", team: "OPS", assigneeIds: two.join(",") })));
    const t = await byTitle("UI chung"), was = { title: "UI chung", team: "OPS", assigneeIds: two.join(",") };
    expect(t.who).toEqual(two);
    expect(await actAs(U.admin.id, () => saveTask(t.id, {}, fd({ ...was, team: "SALES", [OPENED]: JSON.stringify(was) })))).toEqual({ ok: true });
    expect(await byTitle("UI chung")).toMatchObject({ team: "SALES", who: two });
    expect(await actAs(U.ops.id, () => patchTask(t.id, { join: false }))).toEqual({ ok: true });
    expect((await byTitle("UI chung")).who).toEqual([U.saleA.id]);
    expect((await actAs(U.ops.id, () => patchTask(t.id, { join: true }))).error).toBeTruthy(); // đã rời việc team kia thì không tự vào lại
  });
  it("tham số lạ từ client không ghi được ô khác", async () => {
    await actAs(U.saleA.id, () => saveTask(null, {}, fd({ title: "UI lạ", team: "SALES", createdBy: U.saleB.id })));
    const { id } = await byTitle("UI lạ");
    await actAs(U.saleA.id, () => patchTask(id, { status: "DOING", assigneeIds: [U.saleB.id] } as never));
    expect(await byTitle("UI lạ")).toMatchObject({ status: "DOING", who: [U.saleA.id] });
  });
});

describe("booking và menu", () => {
  it("việc của booking: người không xem được booking không thấy thông tin chuyến", async () => {
    const s = await sql();
    const b = await insertRow(s.query, "booking", { code: "UI-TASK-BK", customerName: "Khach UI", salesId: U.saleA.id, adults: 2, closedAt: "2026-12-01", startDate: "2027-09-01", endDate: "2027-09-05", landTourVN: 1, currency: "VND", fxRate: 1 });
    expect((await actAs(U.saleA.id, () => findTaskBookings("khach ui"))).map((x) => x.id)).toEqual([b]);
    expect(await actAs(U.saleB.id, () => findTaskBookings("khach ui"))).toEqual([]);
    expect(await actAs(U.acc.id, () => findTaskBookings("khach ui"))).toEqual([]);
    await actAs(U.admin.id, () => saveTask(null, {}, fd({ title: "UI bk", team: "SALES", assigneeIds: U.saleB.id, booking: b })));
    // Ô để "Chưa giao" thì giữ trống; form Sales không có ô thì việc điều hành về người phụ trách booking
    await q("UPDATE app.booking SET ops_owner_id = $2 WHERE id = $1", [b, U.ops.id]);
    await actAs(U.admin.id, () => saveTask(null, {}, fd({ title: "UI trống", team: "OPS", assigneeIds: "", booking: b })));
    await actAs(U.saleA.id, () => saveTask(null, {}, fd({ title: "UI nhờ ops", team: "OPS", booking: b })));
    expect([(await byTitle("UI trống")).who, (await byTitle("UI nhờ ops")).who]).toEqual([[], [U.ops.id]]);
    await q("DELETE FROM app.work_task WHERE title IN ('UI trống', 'UI nhờ ops')");
    const d = await db(), [t] = (await board(U.saleB, b)).open;
    expect(t.title).toBe("UI bk");
    expect(taskItem({ user: U.saleB, d }, t).trip).toBeUndefined();
    expect(taskItem({ user: U.admin, d }, t).trip).toMatchObject({ ref: "UI-TASK-BK" });
    // Sales chính của booking thấy việc giao cho người khác trong booking, chỉ xem; trang Công việc của mình không lẫn việc đó
    const [other] = (await board(U.saleA, b)).open;
    expect(taskItem({ user: U.saleA, d }, other)).toMatchObject({ title: "UI bk", canEdit: false, canDelete: false });
    expect((await board(U.saleA)).open.map((x) => x.id)).not.toContain(other.id);
    expect((await actAs(U.saleA.id, () => patchTask(other.id, { status: "DONE" }))).error).toContain("chỉ xem");
  });
  it("số trên menu = quá hạn + hôm nay người đó thấy; tắt cờ thì mất; trang đang mở biết có thay đổi", async () => {
    const n = async (u: User) => (await shellCounts(u)).badges["/tasks"];
    const before = await n(U.saleB), v = await watchVersion("tasks");
    for (const [title, dueDate] of [["b1", addDays(today, -2)], ["b2", today], ["b3", addDays(today, 1)], ["b4", ""]]) await actAs(U.saleB.id, () => saveTask(null, {}, fd({ title: `UI ${title}`, team: "SALES", dueDate })));
    expect(await n(U.saleB)).toBe(before + 2);
    expect(await watchVersion("tasks")).not.toBe(v);
    expect(await n(U.acc)).toBeUndefined();
    await q("UPDATE app.setting SET value = jsonb_set(value, '{features,tasks}', 'false')");
    expect(await n(U.saleB)).toBeUndefined();
    expect((await actAs(U.saleB.id, () => saveTask(null, {}, fd({ title: "tắt", team: "SALES" })))).error).toContain("đang tắt");
    await q("UPDATE app.setting SET value = jsonb_set(value, '{features,tasks}', 'true')");
  });
});
