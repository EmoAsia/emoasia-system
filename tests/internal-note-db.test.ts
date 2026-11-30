import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/** Chạy toàn bộ migration trên Postgres nhúng và kiểm tra ràng buộc của internal_note */
let db: PGlite;
let noteId: string;

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  const u = await db.query<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('a@x', 'A', 'SALES') RETURNING id");
  const r = await db.query<{ id: string }>("INSERT INTO app.request (customer_name, received_at) VALUES ('K', '2026-11-30') RETURNING id");
  const n = await db.query<{ id: string }>("INSERT INTO app.internal_note (request_id, author_id, body) VALUES ($1, $2, 'Khách muốn đổi KS') RETURNING id", [r.rows[0].id, u.rows[0].id]);
  noteId = n.rows[0].id;
}, 60_000);

describe("internal_note bất biến", () => {
  it("không sửa được", async () => {
    await expect(db.query("UPDATE app.internal_note SET body = 'sửa' WHERE id = $1", [noteId])).rejects.toThrow(/append-only/);
  });
  it("không xoá được", async () => {
    await expect(db.query("DELETE FROM app.internal_note WHERE id = $1", [noteId])).rejects.toThrow(/append-only/);
  });
  it("không TRUNCATE được", async () => {
    await expect(db.query("TRUNCATE app.internal_note CASCADE")).rejects.toThrow(/append-only/);
  });
  it("không xoá được request đang có note", async () => {
    await expect(db.query("DELETE FROM app.request")).rejects.toThrow();
  });
  it("không cho note rỗng", async () => {
    const u = await db.query<{ id: string }>("SELECT id FROM app.app_user LIMIT 1");
    const r = await db.query<{ id: string }>("SELECT id FROM app.request LIMIT 1");
    await expect(db.query("INSERT INTO app.internal_note (request_id, author_id, body) VALUES ($1, $2, '   ')", [r.rows[0].id, u.rows[0].id])).rejects.toThrow();
  });
  it("chỉ reset DEMO (cờ app.demo_reset trong transaction) mới xoá được", async () => {
    await db.transaction(async (t) => {
      await t.query("SELECT set_config('app.demo_reset', 'on', true)");
      await t.query("DELETE FROM app.internal_note");
    });
    expect((await db.query("SELECT count(*)::int AS n FROM app.internal_note")).rows[0]).toEqual({ n: 0 });
  });
});
