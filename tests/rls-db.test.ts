import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

/** App trên Supabase chạy bằng role emo_app (chịu RLS), còn PGlite mặc định là superuser nên các test khác không thấy lỗi quyền */
describe("RLS với role của app", () => {
  it("mọi bảng bật RLS đều cho emo_app đọc / ghi", async () => {
    const db = new PGlite();
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE emo_app;");
    const dir = path.join(process.cwd(), "db");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await db.exec("GRANT USAGE ON SCHEMA app TO emo_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO emo_app;");

    const missing = await db.query<{ t: string }>(
      `SELECT c.relname AS t FROM pg_class c WHERE c.relnamespace = 'app'::regnamespace AND c.relrowsecurity
          AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) ORDER BY 1`,
    );
    expect(missing.rows.map((r) => r.t)).toEqual([]);

    // Ghi vào bảng có trigger data_change (db/0165) dưới quyền app
    await db.exec("SET ROLE emo_app");
    await db.exec(`INSERT INTO app.content_block (kind, title, body_en, sort, active) VALUES ('POLICY', 'x', 'x', 1, true)`);
    const n = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM app.data_change WHERE tbl = 'content_block'");
    expect(n.rows[0].n).toBeGreaterThan(0);
  }, 120_000);
});
