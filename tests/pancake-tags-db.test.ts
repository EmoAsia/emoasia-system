import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
// Trang "prod" giải mã được token; trang "preview" thì không (môi trường thiếu khoá)
vi.mock("@/lib/integrations/store", () => ({
  channelToken: async (id: string) => {
    const [r] = await q<{ page_id: string }>("SELECT page_id FROM app.integration_channel WHERE id = $1", [id]);
    if (r.page_id === "no-key") throw new Error("APP_ENCRYPTION_KEY missing");
    return { pageId: r.page_id, token: "tok" };
  },
}));
const { refreshPancakeTags, pancakeTagMap, resolveTags } = await import("@/lib/integrations/tags");

let ok: string;
let noKey: string;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  const ch = async (page: string) => (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name, token_enc) VALUES ($1, $1, 'v1:x') RETURNING id", [page]))[0].id;
  ok = await ch("page-1");
  noKey = await ch("no-key");
  await q("INSERT INTO app.chat_conversation (channel_id, external_id, type, tag_ids) VALUES ($1, 'c1', 'INBOX', '[3, 9, 25]'::jsonb), ($2, 'c2', 'INBOX', '[1]'::jsonb)", [ok, noKey]);
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

describe("đồng bộ tag Pancake", () => {
  it("lưu tên tag; mã tag không còn trên trang ghi là đã xoá; trang không giải mã được thì không đánh dấu đã tải", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ tags: [{ id: 3, text: "7D6N", color: "#4b5577" }, { id: 25, text: "VIP" }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshPancakeTags()).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/v1/pages/page-1/tags?page_access_token=tok");
    const rows = await q("SELECT id, text, removed FROM app.pancake_tag WHERE channel_id = $1 ORDER BY id", [ok]);
    expect(rows).toEqual([{ id: 3, text: "7D6N", removed: false }, { id: 9, text: "#9", removed: true }, { id: 25, text: "VIP", removed: false }]);
    const synced = await q<{ page_id: string; t: boolean }>("SELECT page_id, tags_synced_at IS NOT NULL AS t FROM app.integration_channel ORDER BY page_id");
    expect(synced).toEqual([{ page_id: "no-key", t: false }, { page_id: "page-1", t: true }]);
    // Tag đã xoá không hiện
    const map = await pancakeTagMap();
    expect(resolveTags([3, 9, 25, 3], map.get(ok)).map((t) => t.text)).toEqual(["7D6N", "VIP"]);
  });

  it("đã tải, không còn mã tag lạ → không gọi Pancake lại", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await refreshPancakeTags();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
