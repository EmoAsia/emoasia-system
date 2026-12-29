import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, expect, it } from "vitest";

let pg: PGlite, ch: string;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;
const dir = path.join(__dirname, "..", "db");
const file = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
const run = () => pg.transaction((t) => t.exec(file("0212_chat_auto_backfill.sql")));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(file(f));
  ch = (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name) VALUES ('p1', 'Trang') RETURNING id"))[0].id;
}, 60_000);

/** Hội thoại: khách nhắn lúc `cust` giờ trước, rồi các tin của trang [giờ trước, from trong webhook, cờ auto đang lưu] */
async function conv(ext: string, cust: number, page: [number, Record<string, unknown>, boolean][], reply: number) {
  const [{ id }] = await q<{ id: string }>(
    "INSERT INTO app.chat_conversation (channel_id, external_id, type, last_customer_message_at, last_reply_at) VALUES ($1, $2, 'INBOX', $3, $4) RETURNING id", [ch, ext, ago(cust), ago(reply)]);
  for (const [i, [h, from, auto]] of page.entries()) {
    const mid = `${ext}-m${i}`;
    await q("INSERT INTO app.chat_message (conversation_id, external_id, from_customer, body, sent_at, auto) VALUES ($1, $2, false, 'x', $3, $4)", [id, mid, h === reply ? (await q<{ t: string }>("SELECT last_reply_at::text t FROM app.chat_conversation WHERE id = $1", [id]))[0].t : ago(h), auto]);
    await q("INSERT INTO app.chat_event (channel_id, event_type, dedupe_key, payload) VALUES ($1, 'messaging', $2, $3)", [ch, mid, JSON.stringify({ data: { message: { id: mid, from: { id: "p1", ...from } } } })]);
  }
  return async () => (await q<{ replied: boolean; autos: boolean[] }>(
    "SELECT last_reply_at IS NOT NULL AND last_reply_at >= last_customer_message_at AS replied, (SELECT array_agg(auto ORDER BY external_id) FROM app.chat_message WHERE conversation_id = c.id) AS autos FROM app.chat_conversation c WHERE id = $1", [id]))[0];
}

it("gắn lại cờ tự động từ webhook gốc, chỉ mở lại hội thoại trong 7 ngày", async () => {
  const bot = await conv("bot", 30, [[29, { uid: null }, false]], 29);
  const old = await conv("old", 300, [[299, {}, false]], 299);
  const staff = await conv("staff", 30, [[29, {}, false], [28, { uid: "u1" }, false]], 28);
  const manual = await conv("manual", 30, [[29, {}, false]], 5); // bấm "Đã trả lời" sau đó
  const named = await conv("named", 30, [[29, { uid: null, admin_name: "Sales" }, true]], 40);
  await run();
  expect(await bot()).toEqual({ replied: false, autos: [true] });
  expect(await old()).toEqual({ replied: true, autos: [true] });
  expect(await staff()).toEqual({ replied: true, autos: [true, false] });
  expect(await manual()).toEqual({ replied: true, autos: [true] });
  expect(await named()).toEqual({ replied: true, autos: [false] });
  const log = () => q<{ a: number; s: number; r: number }>("SELECT jsonb_array_length(detail->'toAuto') a, jsonb_array_length(detail->'toStaff') s, (SELECT count(*)::int FROM jsonb_object_keys(detail->'lastReply')) r FROM app.audit_log WHERE action = 'chat_auto_backfill'");
  expect(await log()).toEqual([{ a: 4, s: 1, r: 2 }]);
  await run();
  expect(await log()).toHaveLength(1);
});
