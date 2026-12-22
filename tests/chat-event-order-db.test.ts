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
const { processChatEvents } = await import("@/lib/integrations/process");

let ch: string;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  ch = (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name) VALUES ('p1', 'Trang') RETURNING id"))[0].id;
}, 60_000);

let n = 0;
const event = (ts: number, conv: Record<string, unknown>) =>
  q("INSERT INTO app.chat_event (channel_id, event_type, dedupe_key, payload) VALUES ($1, 'conversation', $2, $3)", [
    ch, `k${++n}`, JSON.stringify({ event_type: "conversation", page_id: "p1", timestamp: ts, data: { conversation: { id: "c1", ...conv } } }),
  ]);
const state = async () => (await q<{ tag_ids: number[]; assignee_ids: string[] }>("SELECT tag_ids, assignee_ids FROM app.chat_conversation WHERE external_id = 'c1'"))[0];

describe("webhook Pancake đến sai thứ tự", () => {
  it("sự kiện cũ đến sau không ghi đè tag / người gán mới hơn", async () => {
    await event(2000, { tags: [3, 25], assignee_ids: ["u2"] });
    await processChatEvents();
    await event(1000, { tags: [], assignee_ids: ["u1"] }); // cũ hơn, đến muộn
    await processChatEvents();
    expect(await state()).toEqual({ tag_ids: [3, 25], assignee_ids: ["u2"] });
  });
  it("sự kiện mới hơn thì ghi đè; sự kiện không có tag giữ nguyên tag", async () => {
    await event(3000, { tags: [7] });
    await processChatEvents();
    expect(await state()).toEqual({ tag_ids: [7], assignee_ids: ["u2"] });
    await event(4000, {});
    await processChatEvents();
    expect((await state()).tag_ids).toEqual([7]);
  });
});
