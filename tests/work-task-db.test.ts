import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Module Công việc qua REST và MCP thật. Chạy được trên Postgres local để thử song song:
 * `DATABASE_URL=postgres://… DEMO_SEED=1 npx vitest run tests/work-task-db.test.ts` (không phải production).
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET as LIST, POST } from "@/app/api/v1/tasks/route";
import { DELETE, GET, PATCH } from "@/app/api/v1/tasks/[id]/route";
import { createApiToken } from "@/lib/auth/api-token";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import type { Role } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
type Who = "admin" | "opsMgr" | "ops" | "salesMgr" | "saleA" | "saleB" | "acc";
const ROLE: Record<Who, [Role, string[]]> = { admin: ["ADMIN", []], opsMgr: ["OPS_MANAGER", ["OPS"]], ops: ["OPERATOR", ["OPS"]], salesMgr: ["SALES_MANAGER", ["SALES"]], saleA: ["SALES", ["SALES"]], saleB: ["SALES", ["SALES"]], acc: ["ACCOUNTANT", ["ACCOUNTING"]] };
const U = {} as Record<Who, { id: string; token: string }>;
let bkA = "", noA = "", n = 0;

const access = (write: boolean) => Object.fromEntries((Object.values(ROLE)).map(([r]) => [r, { read: true, write }]));
const setting = (v: unknown) => q("UPDATE app.setting SET value = value || $1::jsonb", [JSON.stringify(v)]);
const features = (o: Record<string, boolean>) => setting({ features: { mcp: true, tasks: true, ...o } });

const req = (who: Who | null, method: string, path: string, body?: unknown) =>
  new Request(`https://x/api/v1/tasks${path}`, { method, headers: who ? { authorization: `Bearer ${U[who].token}` } : {}, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: any };
const out = async (r: Response): Promise<Res> => ({ status: r.status, body: await r.json() });
const list = async (w: Who | null, qs = "") => out(await LIST(req(w, "GET", qs)));
const post = async (w: Who, b: unknown) => out(await POST(req(w, "POST", "", b)));
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const get = async (w: Who, id: string) => out(await GET(req(w, "GET", `/${id}`), p(id)));
const patch = async (w: Who, id: string, b: unknown) => out(await PATCH(req(w, "PATCH", `/${id}`, b), p(id)));
const del = async (w: Who, id: string) => out(await DELETE(req(w, "DELETE", `/${id}`), p(id)));
const mk = async (w: Who, o: Record<string, unknown> = {}) => (await post(w, { team: "OPS", title: `Việc ${++n}`, ...o })).body;
const notes = (w: Who) => q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 ORDER BY created_at", [U[w].id]);
const mcp = async (w: Who, method: string, params: unknown = {}) => {
  const r = await mcpPost(new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${U[w].token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  return (await r.json()).result;
};
const toolNames = async (w: Who) => ((await mcp(w, "tools/list")).tools as { name: string }[]).map((t) => t.name).filter((x) => /_tasks?$/.test(x) && x !== "today_tasks").sort();

beforeAll(async () => {
  const s = await sql();
  const tag = Date.now();
  for (const [k, [role, teams]] of Object.entries(ROLE) as [Who, [Role, string[]]][]) {
    const id = await insertRow(s.query, "app_user", { email: `${k}-${tag}@task.test`, name: `T ${k}`, role, teams });
    U[k] = { id, token: (await createApiToken(s.query, id, "test")).token };
  }
  bkA = await insertRow(s.query, "booking", { code: `TASK-${tag}`, customerName: "Khach", salesId: U.saleA.id, adults: 2, closedAt: "2026-12-01", startDate: "2027-08-01", endDate: "2027-08-05", landTourVN: 1, currency: "VND", fxRate: 1 });
  noA = (await q<{ no: string }>("SELECT booking_no AS no FROM app.booking WHERE id = $1", [bkA]))[0].no;
  await features({});
  await setting({ mcpAccess: access(true) });
}, 120_000);

describe("CRUD qua REST", () => {
  it("tạo → xem → sửa → xong → mở lại → xoá", async () => {
    const c = await post("saleA", { team: "SALES", title: "  Xin hộ chiếu ", dueDate: "2027-01-05", dueTime: "09:30", booking: noA, link: "https://docs.google.com/x" });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ title: "Xin hộ chiếu", status: "TODO", dueDate: "2027-01-05", dueTime: "09:30", assignees: [{ id: U.saleA.id }], booking: { id: bkA, url: `https://x/bookings/${bkA}` } });
    const id = c.body.id as string;
    expect((await get("saleA", id)).body.id).toBe(id);
    expect((await patch("saleA", id, { status: "DONE" })).body).toMatchObject({ status: "DONE", doneBy: { id: U.saleA.id }, title: "Xin hộ chiếu", dueTime: "09:30" });
    expect((await patch("saleA", id, { status: "DOING", dueDate: null, booking: null })).body).toMatchObject({ status: "DOING", doneAt: null, doneBy: null, dueDate: null, dueTime: null, booking: null });
    expect((await del("saleA", id)).body).toEqual({ ok: true, id });
    expect((await get("saleA", id)).status).toBe(404);
    expect((await q<{ action: string }>("SELECT action FROM app.audit_log WHERE entity = 'work_task' AND entity_id = $1 ORDER BY created_at", [id])).map((x) => x.action)).toEqual(["create", "update", "update", "delete"]);
  });

  it("dữ liệu sai → 400, báo đúng ô, không ghi gì", async () => {
    const before = (await list("admin")).body.total;
    for (const b of [{ team: "OPS" }, { team: "HR", title: "x" }, { team: "OPS", title: " " }, { team: "OPS", title: "x", dueDate: "2027-02-30" }, { team: "OPS", title: "x", dueTime: "09:00" }, { team: "OPS", title: "x", link: "javascript:alert(1)" },
      { team: "OPS", title: "x", created_by: "y" }, { team: "OPS", title: "x", booking: "EA99-9999" }, { team: "OPS", title: "Gọi [SĐT ẩn]" }, "{sai", { tasks: [] }]) {
      const r = await post("admin", b);
      expect([JSON.stringify(b), r.status, r.body.error?.code]).toEqual([JSON.stringify(b), 400, "bad_request"]);
    }
    // Nhiều việc: một việc sai thì không việc nào được tạo
    expect((await post("admin", { tasks: [{ team: "OPS", title: "đúng" }, { team: "OPS", title: "sai", booking: "EA99-9999" }] })).body.error.message).toContain("Việc thứ 2");
    expect((await list("admin")).body.total).toBe(before);
    expect((await list("admin", "?limit=abc")).status).toBe(400);
    expect((await get("admin", "khong-phai-id")).status).toBe(404);
  });

  it("lọc, sang trang, che liên hệ khách", async () => {
    const ref = `loc-${Date.now()}`;
    await post("admin", { tasks: [3, 1, 2].map((i) => ({ team: "OPS", title: `${ref} ${i}`, dueDate: `2027-03-0${i}`, detail: "Gọi 0912 345 678" })) });
    const all = (await list("admin", `?query=${ref}`)).body;
    expect(all.tasks.map((t: { dueDate: string }) => t.dueDate)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03"]);
    expect(all.tasks[0].detail).toBe("Gọi [SĐT ẩn]");
    expect((await list("admin", `?query=${ref}&limit=1&offset=1`)).body).toMatchObject({ total: 3, count: 1, tasks: [{ dueDate: "2027-03-02" }] });
    expect((await list("admin", `?query=${ref}&dueFrom=2027-03-02&status=TODO,DOING&assignee=none&team=OPS`)).body.total).toBe(2);
    expect((await list("admin", `?query=${ref}&status=DONE`)).body.total).toBe(0);
    expect((await list("admin", `?query=${ref}&updatedSince=2099-01-01T00:00:00Z`)).body.total).toBe(0);
    expect((await list("saleA", `?booking=${noA}`)).status).toBe(200);
  });
});

it("cùng hạn: giữ thứ tự bên gọi gửi, kể cả khi externalRef xếp khác", async () => {
  const k = `tt-${Date.now().toString(36)}x`, names = ["c", "a", "d", "b", "e"].map((x) => `${k} ${x}`);
  await post("admin", { tasks: names.map((title) => ({ team: "OPS", title, dueDate: "2027-04-01", externalRef: title })) });
  expect((await list("admin", `?query=${k}`)).body.tasks.map((t: { title: string }) => t.title)).toEqual(names);
});

it("nhiều việc sai: báo đủ trong một lần, không ghi việc nào; một việc giữ nguyên mã lỗi", async () => {
  const before = (await list("admin")).body.total;
  const r = await post("admin", { tasks: [{ team: "OPS", title: "đúng" }, { team: "OPS", title: "a", booking: "EA99-9999" }, { team: "OPS", title: "b", assigneeIds: [U.acc.id] }, { team: "OPS", title: "c", dueTime: "09:00" }] });
  expect(r.status).toBe(400);
  expect(r.body.error.details.map((x: { index: number }) => x.index)).toEqual([1, 2, 3]);
  expect(r.body.error.message).toMatch(/^3\/4 việc sai[\s\S]*Việc thứ 2: .*EA99-9999[\s\S]*Việc thứ 3[\s\S]*Việc thứ 4/);
  // Mã đã dùng ở việc không được xem: cũng gom đủ, việc hợp lệ gửi kèm không lọt vào DB
  const k = `gom-${Date.now()}`;
  await post("admin", { tasks: [1, 2].map((i) => ({ team: "OPS", title: "x", externalRef: `${k}-${i}` })) });
  const c = await post("saleA", { tasks: [{ team: "SALES", title: `${k} mới` }, ...[2, 1].map((i) => ({ team: "SALES", title: "x", externalRef: `${k}-${i}` }))] });
  expect(c.body.error.details.map((x: { index: number }) => x.index)).toEqual([1, 2]);
  expect((await list("admin")).body.total).toBe(before + 2);
  expect((await post("admin", { team: "OPS", title: "x", booking: "EA99-9999" })).body.error.details).toBeUndefined();
});

describe("tự giao theo booking", () => {
  const who = async (w: Who, o: Record<string, unknown>) => ((await mk(w, { booking: noA, ...o })).assignees as { id: string }[]).map((x) => x.id);
  it("việc Sales về sales chính, việc Điều hành về người phụ trách; ghi rõ người hoặc [] thì theo đúng", async () => {
    await q("UPDATE app.booking SET ops_owner_id = $2 WHERE id = $1", [bkA, U.ops.id]);
    const n = (await notes("ops")).length;
    expect([await who("admin", { team: "SALES" }), await who("admin", { team: "OPS" }), await who("saleA", { team: "OPS" })]).toEqual([[U.saleA.id], [U.ops.id], [U.ops.id]]);
    expect((await notes("ops")).length).toBe(n + 2);
    expect([await who("admin", { team: "SALES", assigneeIds: [] }), await who("admin", { team: "SALES", assigneeIds: [U.saleB.id] })]).toEqual([[], [U.saleB.id]]);
    expect((await mk("admin", { team: "SALES" })).assignees).toEqual([]); // không có booking
  });
  it("both: giao cả sales chính và điều hành của booking; thiếu booking hoặc kèm assigneeIds thì báo lỗi", async () => {
    const n = { a: (await notes("saleA")).length, o: (await notes("ops")).length };
    expect((await who("admin", { team: "OPS", both: true })).sort()).toEqual([U.saleA.id, U.ops.id].sort());
    expect([(await notes("saleA")).length - n.a, (await notes("ops")).length - n.o]).toEqual([1, 1]);
    expect(await who("admin", { team: "OPS", both: false })).toEqual([U.ops.id]);
    expect([(await post("admin", { team: "OPS", title: "x", both: true })).status, (await post("admin", { team: "OPS", title: "x", booking: noA, both: true, assigneeIds: [] })).status]).toEqual([400, 400]);
  });
  it("người phụ trách booking đã khoá: để trống, không báo lỗi", async () => {
    await q("UPDATE app.app_user SET active = false WHERE id = $1", [U.saleA.id]);
    expect(await who("admin", { team: "SALES" })).toEqual([]);
    expect(await who("admin", { team: "OPS", both: true })).toEqual([U.ops.id]);
    await q("UPDATE app.app_user SET active = true WHERE id = $1", [U.saleA.id]);
    await q("UPDATE app.booking SET ops_owner_id = NULL WHERE id = $1", [bkA]);
    expect(await who("admin", { team: "OPS" })).toEqual([]);
  });
});

describe("externalRef", () => {
  it("gửi lại cùng mã: trả việc cũ, giữ trạng thái và chữ người dùng đã sửa", async () => {
    const externalRef = `ref-${Date.now()}`;
    const a = await post("admin", { team: "OPS", title: "Gốc", externalRef });
    await patch("ops", a.body.id, { status: "DONE", title: "Đã sửa" });
    const b = await post("admin", { team: "OPS", title: "Gốc", externalRef });
    expect([b.status, b.body.created, b.body.id, b.body.status, b.body.title]).toEqual([200, false, a.body.id, "DONE", "Đã sửa"]);
    // Người không xem được việc đó chỉ biết mã đã dùng
    expect((await post("saleB", { team: "SALES", title: "x", externalRef })).status).toBe(409);
    expect((await post("admin", { tasks: [1, 2].map(() => ({ team: "OPS", title: "x", externalRef: "lap" })) })).status).toBe(400);
  });
  it("gửi song song, khác thứ tự: không trùng, không khoá chéo", async () => {
    const t = Date.now(), tasks = Array.from({ length: 20 }, (_, i) => ({ team: "OPS", title: `S${i}`, externalRef: `par-${t}-${i}` }));
    const rs = await Promise.all([post("admin", { tasks }), post("admin", { tasks: [...tasks].reverse() }), post("opsMgr", { tasks })]);
    expect(rs.map((r) => r.status).every((x) => x === 200 || x === 201)).toBe(true);
    expect(rs.reduce((s, r) => s + r.body.created, 0)).toBe(20);
    expect((await q("SELECT 1 FROM app.work_task WHERE external_ref LIKE $1", [`par-${t}-%`])).length).toBe(20);
  });
});

describe("quyền", () => {
  it("sales A không xem, sửa, xoá, lọc ra việc của sales B", async () => {
    const t = await mk("saleB", { team: "SALES" });
    expect([(await get("saleA", t.id)).status, (await patch("saleA", t.id, { status: "DONE" })).status, (await del("saleA", t.id)).status]).toEqual([404, 404, 404]);
    for (const w of ["saleA", "ops", "opsMgr"] as const) expect((await list(w, `?query=${encodeURIComponent(t.title)}`)).body.total).toBe(0);
    for (const w of ["saleB", "salesMgr", "admin"] as const) expect((await list(w, `?query=${encodeURIComponent(t.title)}`)).body.total).toBe(1);
  });
  it("cùng booking: thấy việc của nhau, chỉ xem; người ngoài booking không thấy", async () => {
    await q("UPDATE app.booking SET ops_owner_id = $2 WHERE id = $1", [bkA, U.ops.id]);
    const o = await mk("admin", { booking: noA, assigneeIds: [U.ops.id] }), s = await mk("saleA", { team: "SALES", booking: noA }), free = await mk("admin", { assigneeIds: [U.ops.id] });
    const seen = async (w: Who) => Object.fromEntries((await list(w, `?booking=${noA}&limit=200`)).body.tasks.map((t: { id: string; canEdit: boolean }) => [t.id, t.canEdit]));
    expect(await seen("saleA")).toMatchObject({ [o.id]: false, [s.id]: true });
    for (const w of ["ops", "opsMgr"] as const) expect(await seen(w)).toMatchObject({ [o.id]: true, [s.id]: false });
    expect(await seen("salesMgr")).toMatchObject({ [o.id]: false, [s.id]: true });
    // Chỉ xem: mở được, không sửa / xoá được
    expect([(await get("saleA", o.id)).status, (await patch("saleA", o.id, { status: "DONE" })).status, (await del("saleA", o.id)).status, (await patch("ops", s.id, { status: "DONE" })).status]).toEqual([200, 403, 403, 403]);
    // Danh sách việc của mình không lẫn việc team kia; việc không gắn booking vẫn kín
    expect((await list("saleA", `?query=${encodeURIComponent(o.title)}`)).body.total).toBe(0);
    expect((await get("saleA", free.id)).status).toBe(404);
    // Sales khác, và sales hỗ trợ sau khi được thêm vào booking
    expect([(await get("saleB", o.id)).status, (await list("saleB", `?booking=${noA}`)).status]).toEqual([404, 400]);
    await q("UPDATE app.booking SET support_sales_id = $2 WHERE id = $1", [bkA, U.saleB.id]);
    expect(await seen("saleB")).toMatchObject({ [o.id]: false, [s.id]: false });
    await q("UPDATE app.booking SET support_sales_id = NULL, ops_owner_id = NULL WHERE id = $1", [bkA]);
  });
  it("kế toán không dùng được; không gắn được booking không thấy", async () => {
    expect((await list("acc")).status).toBe(403);
    expect((await post("saleB", { team: "SALES", title: "x", booking: noA })).status).toBe(400);
  });
  it("Ops thấy mọi việc điều hành, tự nhận được, không giao người khác, không xoá việc người khác tạo", async () => {
    const t = await mk("admin");
    expect((await patch("ops", t.id, { assigneeIds: [U.opsMgr.id] })).status).toBe(403);
    expect((await patch("ops", t.id, { assigneeIds: [U.ops.id] })).body.assignees.map((x: { id: string }) => x.id)).toEqual([U.ops.id]);
    expect((await del("ops", t.id)).status).toBe(403);
    expect((await patch("ops", t.id, { assigneeIds: [] })).body.assignees).toEqual([]);
    const x = await mk("opsMgr", { assigneeIds: [U.opsMgr.id] });
    expect((await patch("ops", x.id, { assigneeIds: [U.ops.id] })).status).toBe(403); // không gạt người đang làm ra
    expect((await patch("ops", x.id, { assigneeIds: [U.opsMgr.id, U.ops.id] })).body.assignees).toHaveLength(2); // vào làm cùng thì được
    expect((await del("opsMgr", t.id)).status).toBe(200);
  });
  it("chỉ giao cho người thuộc Điều hành / Sales, đang hoạt động", async () => {
    expect((await post("admin", { team: "OPS", title: "x", assigneeIds: [U.acc.id] })).status).toBe(400);
    expect((await post("admin", { team: "OPS", title: "x", assigneeIds: ["la"] })).status).toBe(400);
    expect((await post("salesMgr", { team: "SALES", title: "x", assigneeIds: [U.saleA.id] })).status).toBe(201);
  });
  it("nhiều người, cả sales lẫn điều hành: ai cũng thấy và sửa được, một người tick là xong chung, mỗi người mới một tin", async () => {
    const n0 = { a: (await notes("saleA")).length, o: (await notes("ops")).length };
    const t = await mk("admin", { assigneeIds: [U.ops.id, U.saleA.id, U.ops.id] });
    expect(t.assignees.map((x: { id: string }) => x.id).sort()).toEqual([U.ops.id, U.saleA.id].sort());
    expect([(await notes("saleA")).length - n0.a, (await notes("ops")).length - n0.o]).toEqual([1, 1]);
    for (const w of ["saleA", "ops"] as const) expect((await list(w, `?assignee=me&query=${encodeURIComponent(t.title)}`)).body.total).toBe(1);
    expect((await get("saleB", t.id)).status).toBe(404);
    // Sales không thêm / bỏ người khác; quản lý thêm người thì chỉ người mới được báo
    expect([(await patch("saleA", t.id, { assigneeIds: [U.saleA.id] })).status, (await patch("saleA", t.id, { assigneeIds: [U.saleA.id, U.ops.id, U.saleB.id] })).status]).toEqual([403, 403]);
    await patch("admin", t.id, { assigneeIds: [U.saleA.id, U.ops.id, U.saleB.id] });
    expect((await notes("saleA")).length - n0.a).toBe(1);
    expect((await notes("saleB")).at(-1)?.text).toBe(`T admin giao bạn việc: ${t.title}`);
    expect((await patch("saleA", t.id, { status: "DONE" })).body).toMatchObject({ status: "DONE", doneBy: { id: U.saleA.id } });
    expect((await get("ops", t.id)).body.status).toBe("DONE");
    // Tự rời việc → hết thấy
    expect((await patch("saleB", t.id, { assigneeIds: [U.saleA.id, U.ops.id] })).status).toBe(200);
    expect((await get("saleB", t.id)).status).toBe(404);
  });
  it("sales chuyển sang điều hành: bỏ người cũ, Ops thấy, quản lý điều hành được báo", async () => {
    const t = await mk("salesMgr", { team: "SALES", assigneeIds: [U.saleA.id] });
    const m = await patch("saleA", t.id, { team: "OPS" });
    expect(m.body).toMatchObject({ team: "OPS", assignees: [] });
    expect((await get("ops", t.id)).status).toBe(200);
    expect((await get("saleA", t.id)).status).toBe(404);
    expect((await notes("opsMgr")).at(-1)?.text).toBe(`T saleA chuyển sang Điều hành việc: ${t.title}`);
  });
});

describe("thông báo", () => {
  it("50 việc một lần gửi: mỗi người một tin; việc đã xong không báo", async () => {
    const before = { ops: (await notes("ops")).length, mgr: (await notes("opsMgr")).length };
    await post("admin", { tasks: Array.from({ length: 50 }, (_, i) => ({ team: "OPS", title: `N${i}`, assigneeIds: [i % 2 ? U.ops.id : U.opsMgr.id] })) });
    const a = await notes("ops");
    expect(a.length).toBe(before.ops + 1);
    expect(a.at(-1)?.text).toBe("T admin giao bạn 25 việc");
    expect((await notes("opsMgr")).length).toBe(before.mgr + 1);
    await post("admin", { team: "OPS", title: "đã xong", status: "DONE", assigneeIds: [U.ops.id] });
    expect((await notes("ops")).length).toBe(before.ops + 1);
  });
});

describe("cổng vào", () => {
  it("không token → 401; cờ tắt → 403 và MCP không khai báo tool; chưa được Ghi → chỉ đọc", async () => {
    expect((await list(null)).status).toBe(401);
    expect(await toolNames("admin")).toEqual(["create_tasks", "delete_task", "get_task", "list_tasks", "update_task"]);
    await setting({ mcpAccess: access(false) });
    expect([(await list("admin")).status, (await post("admin", { team: "OPS", title: "x" })).status]).toEqual([200, 403]);
    expect(await toolNames("admin")).toEqual(["get_task", "list_tasks"]);
    await setting({ mcpAccess: access(true) });
    await features({ tasks: false });
    expect((await list("admin")).status).toBe(403);
    expect(await toolNames("admin")).toEqual([]);
    await features({});
  });
  it("MCP: tạo, liệt kê, sửa, xoá cùng kết quả với REST; lỗi quyền trả về AI", async () => {
    const call = async (w: Who, name: string, args: unknown) => { const r = await mcp(w, "tools/call", { name, arguments: args }); return { isError: !!r.isError, text: r.content[0].text as string }; };
    const c = JSON.parse((await call("ops", "create_tasks", { tasks: [{ team: "OPS", title: "Qua MCP <b>x</b>" }] })).text);
    const id = c.tasks[0].id as string;
    expect((await get("ops", id)).body.title).toBe("Qua MCP <b>x</b>");
    expect(JSON.parse((await call("ops", "list_tasks", { query: "Qua MCP" })).text).total).toBe(1);
    expect(await call("saleA", "get_task", { id })).toMatchObject({ isError: true });
    expect(JSON.parse((await call("ops", "update_task", { id, status: "DONE" })).text).status).toBe("DONE");
    expect(JSON.parse((await call("ops", "delete_task", { id })).text).ok).toBe(true);
  });
});
