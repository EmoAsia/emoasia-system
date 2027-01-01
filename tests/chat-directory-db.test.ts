import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
let pg: PGlite;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;
vi.mock("@/lib/data/sql", () => ({
  sql: async () => ({
    kind: "pglite",
    query: q,
    tx: (fn: (x: typeof q) => Promise<unknown>) => pg.transaction((t) => fn(async (text, params) => (await t.query(text, params)).rows as never)),
  }),
}));
vi.mock("@/lib/integrations/store", () => ({ channelToken: async () => ({ pageId: "12345", token: "tok" }) }));
const { directoryJobs, openPancakeChat, runChatDirectory, searchPancakeDirectory, startDirectory } = await import("@/lib/integrations/directory");
const { runChatHistory, startHistory } = await import("@/lib/integrations/history-job");

const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 19);
const convs = [
  { id: "12345_1", name: "Maria Santos", days: 2, who: [] as string[] },
  { id: "12345_2", name: "Nguyễn Văn Đạt", days: 100, who: ["st1"] },
  { id: "12345_3", name: "Maria Lopez", days: 200, who: ["st2"] },
  { id: "777_888", name: "Maria Cruz", days: 210, who: [], type: "COMMENT" },
  { id: "12345_4", name: "Maria Old", days: 400, who: [] },
];
let calls: string[] = [];
const json = (b: unknown) => new Response(JSON.stringify(b));
vi.stubGlobal("fetch", async (url: string | URL) => {
  const u = new URL(String(url));
  calls.push(u.pathname);
  const m = /conversations\/([^/]+)\/messages/.exec(u.pathname);
  if (m) {
    const c = convs.find((x) => x.id === m[1]);
    return json({ messages: !c || u.searchParams.get("current_count") ? [] : [{ id: `${c.id}-m`, message: "Hi", from: { id: "u", name: c.name }, inserted_at: ago(c.days) }] });
  }
  const i = convs.findIndex((c) => c.id === u.searchParams.get("last_conversation_id"));
  return json({ conversations: convs.slice(i + 1, i + 3).map((c) => ({ id: c.id, type: c.type ?? "INBOX", from: { id: `u${c.id}`, name: c.name }, assignee_ids: c.who, updated_at: ago(c.days) })) });
});

let ch: string, sales: string;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  ch = (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name, token_enc) VALUES ('12345', 'Trang', 'x') RETURNING id"))[0].id;
  sales = (await q<{ id: string }>("INSERT INTO app.app_user (name, email, role) VALUES ('S', 's@x.vn', 'SALES') RETURNING id"))[0].id;
  await q("INSERT INTO app.pancake_staff (id, name, user_id) VALUES ('st1', 'S', $1)", [sales]);
  await q("INSERT INTO app.chat_conversation (channel_id, external_id, customer_name) VALUES ($1, '12345_1', 'Maria Santos')", [ch]);
}, 60_000);

describe("danh bạ hội thoại Pancake", () => {
  it("tải tên tới ngày đã chọn, bỏ hội thoại đã có trong app, không tải tin; tải chat cũ chờ danh bạ xong", async () => {
    await startDirectory(ch, ago(300) + "Z");
    await startHistory(ch, ago(3) + "Z", sales);
    expect(await runChatHistory({ gapMs: 0 })).toBe(0);
    expect(calls).toEqual([]);
    await runChatDirectory({ gapMs: 0 });
    expect((await directoryJobs())[0]).toMatchObject({ status: "DONE", count: 3 });
    expect(calls.some((c) => c.includes("/messages"))).toBe(false);
    await q("DELETE FROM app.chat_history_job");
  });

  it("tìm không dấu, mới trước, kèm phạm vi danh bạ; Sales chỉ thấy hội thoại gán cho mình", async () => {
    const r = await searchPancakeDirectory("maria");
    expect(r.hits.map((h) => h.ref)).toEqual(["12345_3", "777_888"]);
    expect(r).toMatchObject({ total: 2, coverage: { done: true } });
    expect((await searchPancakeDirectory("van dat")).hits[0]?.name).toBe("Nguyễn Văn Đạt");
    expect((await searchPancakeDirectory("maria", sales)).total).toBe(0);
    expect((await searchPancakeDirectory("dat", sales)).total).toBe(1);
    expect((await searchPancakeDirectory("100%")).total).toBe(0);
  });

  it("mở = tải đúng một cuộc về, nằm ở Chat cũ; mở lại không tải nữa; hết hiện trong danh bạ", async () => {
    calls = [];
    const a = await openPancakeChat("12345_3");
    expect(a).toMatchObject({ added: 1, name: "Maria Lopez" });
    const id = (a as { id: string }).id;
    expect((await q("SELECT status, ignored_reason, customer_name, assignee_ids, customer_message_count AS n FROM app.chat_conversation WHERE id = $1", [id]))[0])
      .toEqual({ status: "IGNORED", ignored_reason: "OLD", customer_name: "Maria Lopez", assignee_ids: ["st2"], n: 1 });
    const n = calls.length;
    expect(await openPancakeChat("https://pancake.vn/12345?c_id=12345_3")).toEqual({ id });
    expect(calls).toHaveLength(n);
    expect((await searchPancakeDirectory("lopez")).total).toBe(0);
  });

  it("bình luận: mã không mở đầu bằng mã trang vẫn mở được; link ngoài danh bạ vẫn mở được; Sales không mở được hội thoại của người khác", async () => {
    expect(await openPancakeChat("777_888", sales)).toHaveProperty("error");
    expect(await openPancakeChat("777_888")).toMatchObject({ added: 1 });
    expect((await q("SELECT type FROM app.chat_conversation WHERE external_id = '777_888'"))[0]).toEqual({ type: "COMMENT" });
    expect(await openPancakeChat("https://pancake.vn/12345?c_id=12345_4", sales)).toHaveProperty("error");
    expect(await openPancakeChat("https://pancake.vn/12345?c_id=12345_4")).toMatchObject({ added: 1, name: "Maria Old" });
    expect(await openPancakeChat("12345_2", sales)).toMatchObject({ added: 1 });
    expect(await openPancakeChat("12345_999")).toHaveProperty("error");
  });
});
