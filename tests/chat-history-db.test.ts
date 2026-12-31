import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/integrations/store", () => ({ channelToken: async () => ({ pageId: "p1", token: "tok-secret" }) }));
const { historyJobs, pauseHistory, runChatHistory, startHistory } = await import("@/lib/integrations/history-job");
const { customerWrote, upsertMessage } = await import("@/lib/integrations/process");
const { watchVersion } = await import("@/lib/data/shell-counts");

const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString().slice(0, 19);
/** Pancake giả: hội thoại theo số ngày trước, 3 / trang */
let convs: { id: string; days: number }[] = [];
let broken = new Set<string>();
let down = false;
let calls: string[] = [];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
vi.stubGlobal("fetch", async (url: string | URL) => {
  const u = new URL(String(url));
  calls.push(u.pathname + u.search);
  if (down) return json({ success: false }, 500);
  const m = /conversations\/([^/]+)\/messages/.exec(u.pathname);
  if (m) {
    const c = convs.find((x) => x.id === m[1]);
    if (broken.has(m[1])) return json({ success: false, message: "not found" });
    if (!c || u.searchParams.get("current_count")) return json({ messages: [] });
    return json({ messages: [
      { id: `${c.id}-1`, message: "Hello", from: { id: "u" }, inserted_at: ago(c.days + 1) },
      { id: `${c.id}-2`, message: "Hi", from: { id: "p1", admin_name: "Sales" }, inserted_at: ago(c.days) },
    ] });
  }
  const sorted = [...convs].sort((a, b) => a.days - b.days);
  const i = sorted.findIndex((c) => c.id === u.searchParams.get("last_conversation_id"));
  return json({ conversations: sorted.slice(i + 1, i + 4).map((c) => ({ id: c.id, type: "INBOX", from: { id: `u-${c.id}`, name: c.id }, updated_at: ago(c.days), inserted_at: ago(c.days + 1) })) });
});

let ch: string, user: string;
const run = () => runChatHistory({ budgetMs: 20_000, gapMs: 0 });
const row = async (ext: string) => (await q<Record<string, unknown>>("SELECT * FROM app.chat_conversation WHERE external_id = $1", [ext]))[0];
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  user = (await q<{ id: string }>("INSERT INTO app.app_user (name, email, role) VALUES ('A', 'a@x.vn', 'ADMIN') RETURNING id"))[0].id;
}, 60_000);
beforeEach(async () => {
  await pg.exec("DELETE FROM app.chat_history_job; DELETE FROM app.chat_conversation; DELETE FROM app.integration_channel;");
  ch = (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name, token_enc) VALUES ('p1', 'Trang', 'x') RETURNING id"))[0].id;
  convs = [1, 3, 20, 40, 60, 80, 100, 200].map((days) => ({ id: `c${days}`, days }));
  broken = new Set();
  down = false;
  calls = [];
});

describe("tải chat cũ", () => {
  it("tải tin cũ của hội thoại đang có, thêm hội thoại tới ngày đã chọn, không đụng trạng thái đang có", async () => {
    await q("INSERT INTO app.chat_conversation (channel_id, external_id, last_message_at, updated_at) VALUES ($1, 'c20', now() - interval '20 days', '2026-01-01')", [ch]);
    await startHistory(ch, ago(90) + "Z", user);
    const before = await watchVersion("leads");
    await run();
    const [j] = await historyJobs();
    // c1 tải lại thành Mới nên có đổi; chat cũ thì không báo tải lại trang
    expect(before).toBeTruthy();
    expect(j).toMatchObject({ status: "DONE", listed: true, added: 5, messages: 12, pending: 0 });
    expect(await row("c20")).toMatchObject({ status: "NEW", customer_message_count: 1 });
    expect((await row("c20")).history_synced_at).toBeTruthy();
    expect(new Date((await row("c20")).updated_at as string).getUTCFullYear()).toBe(2026);
    expect((await row("c20")).updated_at).toEqual((await q<{ t: Date }>("SELECT '2026-01-01'::timestamptz AS t"))[0].t);
    expect(await row("c40")).toMatchObject({ status: "IGNORED", ignored_reason: "OLD", customer_message_count: 1 });
    expect(await row("c1")).toMatchObject({ status: "NEW", ignored_reason: null });
    expect(await row("c100")).toBeUndefined();
    expect(await q("SELECT 1 FROM app.notification")).toHaveLength(0);
  });

  it("chat cũ thêm vào không làm trang Pancake Leads đang mở tải lại", async () => {
    convs = convs.filter((c) => c.days >= 20);
    await q("INSERT INTO app.chat_conversation (channel_id, external_id) VALUES ($1, 'c20')", [ch]);
    const before = await watchVersion("leads");
    await startHistory(ch, ago(300) + "Z", user);
    await run();
    expect((await historyJobs())[0]).toMatchObject({ status: "DONE", added: 5 });
    expect(await watchVersion("leads")).toBe(before);
  });

  it("chọn ngày xa hơn thì đi tiếp từ chỗ đã tới; mốc vừa có tin mới thì dùng mốc khác", async () => {
    await startHistory(ch, ago(50) + "Z", user);
    await run();
    expect((await historyJobs())[0]).toMatchObject({ status: "DONE", added: 4 });
    // Hội thoại cũ nhất đã tới (mốc đầu) nhắn tin mới → nhảy lên đầu danh sách
    convs.find((c) => c.id === "c40")!.days = 0;
    calls = [];
    await startHistory(ch, ago(300) + "Z", user);
    await run();
    expect((await historyJobs())[0]).toMatchObject({ status: "DONE" });
    for (const c of ["c60", "c80", "c100"]) expect(await row(c)).toBeTruthy();
    expect(await row("c200")).toBeTruthy();
    expect(calls.some((c) => c.includes("/v2/") && !c.includes("last_conversation_id"))).toBe(false);
  });

  it("khách cũ nhắn lại thì về Mới", async () => {
    await startHistory(ch, ago(90) + "Z", user);
    await run();
    const id = String((await row("c60")).id);
    const m = { externalId: "new", fromCustomer: true, body: "Hi again", sentAt: new Date().toISOString(), phones: [], emails: [] };
    await pg.transaction(async (t) => {
      const tq = (async (text: string, p?: unknown[]) => (await t.query(text, p)).rows) as never;
      await upsertMessage(tq, id, m);
      await customerWrote(tq, id, m);
    });
    expect(await row("c60")).toMatchObject({ status: "NEW", ignored_reason: null });
  });

  it("một hội thoại lỗi: thử vài lần rồi bỏ, các hội thoại khác vẫn tải", async () => {
    broken.add("c40");
    await startHistory(ch, ago(90) + "Z", user);
    for (let i = 0; i < 4 && (await historyJobs())[0].status === "RUNNING"; i++) {
      await q("UPDATE app.chat_history_job SET next_at = now()");
      await run();
    }
    expect((await historyJobs())[0]).toMatchObject({ status: "DONE", pending: 0 });
    expect((await row("c40")).history_synced_at).toBeNull();
    expect((await row("c60")).history_synced_at).toBeTruthy();
  });

  it("Pancake lỗi: nghỉ rồi thử lại, lỗi mãi thì dừng; lỗi không lộ token", async () => {
    down = true;
    await startHistory(ch, ago(90) + "Z", user);
    await run();
    calls = [];
    expect(await run()).toBe(0); // đang nghỉ
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 11; i++) { await q("UPDATE app.chat_history_job SET next_at = now()"); await run(); }
    const [j] = await historyJobs();
    expect(j.status).toBe("ERROR");
    expect(j.lastError).not.toContain("tok-secret");
  });

  it("đang có nơi khác chạy / đã dừng / database gần đầy thì không gọi Pancake", async () => {
    await startHistory(ch, ago(90) + "Z", user);
    await q("UPDATE app.chat_history_job SET lease_until = now() + interval '1 minute'");
    await run();
    await q("UPDATE app.chat_history_job SET lease_until = NULL");
    expect(await pauseHistory(ch)).toBe(true);
    await run();
    await startHistory(ch, ago(90) + "Z", user);
    vi.stubEnv("CHAT_HISTORY_MAX_DB_MB", "1");
    await run();
    vi.unstubAllEnvs();
    expect(calls).toHaveLength(0);
    expect((await historyJobs())[0]).toMatchObject({ status: "PAUSED" });
    expect((await historyJobs())[0].lastError).toContain("Database");
  });
});
