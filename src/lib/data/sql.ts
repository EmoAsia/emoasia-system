import "server-only";
import fs from "node:fs";
import path from "node:path";

/**
 * Lớp truy cập SQL tối giản:
 * - Có DATABASE_URL → node-postgres tới Supabase (qua connection pooler).
 * - Không có → PGlite (Postgres nhúng, trong bộ nhớ) chạy cùng file migration, nạp dữ liệu mẫu.
 * Ngày (DATE) trả về dạng chuỗi "YYYY-MM-DD", NUMERIC trả về number.
 */
export type Row = Record<string, unknown>;
export type Query = <T = Row>(text: string, params?: unknown[]) => Promise<T[]>;

export interface Sql {
  query: Query;
  /** Chạy nhiều câu lệnh trong 1 transaction */
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  kind: "postgres" | "pglite";
}

const g = globalThis as unknown as { __emoSql?: Promise<Sql> };

export function sql(): Promise<Sql> {
  g.__emoSql ??= process.env.DATABASE_URL ? createPg(process.env.DATABASE_URL) : createPglite();
  return g.__emoSql;
}

async function createPg(url: string): Promise<Sql> {
  const pg = await import("pg");
  const { Pool, types } = pg.default ?? pg;
  types.setTypeParser(1082, (v: string) => v); // date
  types.setTypeParser(1700, (v: string) => Number(v)); // numeric
  types.setTypeParser(20, (v: string) => Number(v)); // int8 (count)
  const pool = new Pool({
    connectionString: url.replace(/[?&]sslmode=[^&]*/, ""),
    ssl: { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 10_000,
  });
  const query: Query = async (text, params) => (await pool.query(text, params as unknown[])).rows;
  return {
    kind: "postgres",
    query,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const r = await fn(async (text, params) => (await client.query(text, params as unknown[])).rows);
        await client.query("COMMIT");
        return r;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

async function createPglite(): Promise<Sql> {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite({
    parsers: { 1082: (v: string) => v, 1700: (v: string) => Number(v), 20: (v: string) => Number(v) },
  });
  // Role của Supabase không có trong PGlite
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(process.cwd(), "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  const query: Query = async (text, params) => (await db.query(text, params as unknown[])).rows as never[];
  const s: Sql = {
    kind: "pglite",
    query,
    async tx(fn) {
      return db.transaction(async (t) => fn(async (text, params) => (await t.query(text, params as unknown[])).rows as never[]));
    },
  };
  const { seedDatabase } = await import("./seed-db");
  await seedDatabase(s);
  return s;
}
