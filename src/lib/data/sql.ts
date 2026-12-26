import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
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

/**
 * Đang trong tx() mà gọi db() / sql().query là xin thêm một kết nối: vài người cùng bấm là mọi kết nối chờ nhau và cả app treo
 * (đã xảy ra ở "Đã huỷ với NCC", 12/2026). Trong tx() chỉ dùng `q` của transaction. Test thì báo lỗi ngay, chạy thật thì ghi log.
 */
const insideTx = new AsyncLocalStorage<true>();
function noNested(text: string) {
  if (!insideTx.getStore()) return;
  const msg = `Truy vấn ngoài transaction khi đang trong tx(): ${text.replace(/\s+/g, " ").slice(0, 120)}`;
  if (process.env.NODE_ENV === "test") throw new Error(msg);
  console.error(`[sql] ${msg}`);
}

const g = globalThis as unknown as { __emoSql?: Promise<Sql> };

export function sql(): Promise<Sql> {
  g.__emoSql ??= process.env.DATABASE_URL ? createPg(process.env.DATABASE_URL) : createPglite();
  return g.__emoSql;
}

/**
 * Mở transaction kèm hạn chờ: hàm Vercel bị dừng giữa chừng có thể để lại transaction đang khoá dòng → sau 60 giây DB tự huỷ,
 * người khác đang chờ khoá thì báo lỗi sau 15 giây thay vì treo. SET LOCAL chỉ có hiệu lực trong transaction này.
 */
const TX_BEGIN = "BEGIN; SET LOCAL lock_timeout = '15s'; SET LOCAL idle_in_transaction_session_timeout = '60s'";

async function createPg(url: string): Promise<Sql> {
  const pg = await import("pg");
  const { Pool, types } = pg.default ?? pg;
  types.setTypeParser(1082, (v: string) => v); // date
  types.setTypeParser(1700, (v: string) => Number(v)); // numeric
  types.setTypeParser(20, (v: string) => Number(v)); // int8 (count)
  // Chứng chỉ gốc của Supabase (Database › SSL Configuration): có thì kiểm máy chủ đúng là Supabase, chưa đặt thì vẫn mã hoá nhưng không kiểm
  const ca = process.env.DATABASE_CA?.replace(/\\n/g, "\n");
  if (!ca && process.env.VERCEL_ENV === "production") console.warn("[sql] Chưa đặt DATABASE_CA: kết nối database chưa kiểm chứng chỉ máy chủ");
  const pool = new Pool({
    connectionString: url.replace(/[?&]sslmode=[^&]*/, ""),
    ssl: ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 10_000,
    // Hết kết nối thì báo lỗi sau 15 giây, không treo mãi. Trong tx() chỉ dùng `q` của transaction — gọi db() / sql() ở đó là xin thêm kết nối
    connectionTimeoutMillis: 15_000,
  });
  // Supabase ngắt kết nối đang nhàn rỗi: không bắt sự kiện này là cả tiến trình Node sập
  pool.on("error", (e) => console.error(`[sql] kết nối nhàn rỗi bị ngắt: ${e.message}`));
  const query: Query = async (text, params) => (noNested(text), await pool.query(text, params as unknown[])).rows;
  return {
    kind: "postgres",
    query,
    async tx(fn) {
      noNested("BEGIN");
      const client = await pool.connect();
      let broken: Error | undefined;
      const onError = (e: Error) => { broken = e; };
      client.on("error", onError);
      try {
        await client.query(TX_BEGIN);
        const r = await insideTx.run(true, () => fn(async (text, params) => (await client.query(text, params as unknown[])).rows));
        await client.query("COMMIT");
        return r;
      } catch (e) {
        // Kết nối đã đứt thì ROLLBACK cũng lỗi: giữ lỗi gốc, bỏ kết nối hỏng thay vì trả lại pool
        broken = await client.query("ROLLBACK").then(() => undefined, (x: Error) => x);
        throw e;
      } finally {
        client.off("error", onError);
        client.release(broken);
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
  const query: Query = async (text, params) => (noNested(text), await db.query(text, params as unknown[])).rows as never[];
  const s: Sql = {
    kind: "pglite",
    query,
    async tx(fn) {
      noNested("BEGIN");
      return db.transaction(async (t) => insideTx.run(true, () => fn(async (text, params) => (await t.query(text, params as unknown[])).rows as never[])));
    },
  };
  const { seedDatabase } = await import("./seed-db");
  await seedDatabase(s);
  return s;
}
