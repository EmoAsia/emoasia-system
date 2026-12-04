import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sendNotice } from "@/lib/data/trip-notify";

// Chỉ thử phần ghi thông báo; repo (đọc dữ liệu cho người nhận) không cần ở đây
vi.mock("@/lib/data/repo", () => ({ db: async () => ({ users: [] }) }));
import type { Booking } from "@/lib/domain/types";

/** Thông báo phối hợp sales ↔ điều hành: gom thông báo danh sách khách (chạy trên Postgres nhúng với toàn bộ migration) */
let pg: PGlite;
let ops: string;
let sales: string;
let b: Booking;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;
const texts = async () => (await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 ORDER BY created_at, text", [ops])).map((x) => x.text);

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  ops = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('op@x', 'Op', 'OPERATOR') RETURNING id"))[0].id;
  sales = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('s@x', 'S', 'SALES') RETURNING id"))[0].id;
  const id = (await q<{ id: string }>(
    `INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, ops_status, ops_owner_id)
     VALUES ('CODE-1', 'K', $1, 2, '2026-11-01', '2026-12-20', '2026-12-25', 'IN_PROGRESS', $2) RETURNING id`, [sales, ops]))[0].id;
  b = { id, salesId: sales, opsOwnerId: ops, opsStatus: "IN_PROGRESS" } as Booking;
}, 60_000);

describe("gom thông báo danh sách khách", () => {
  it("cùng người, chưa đọc, trong 30 phút → nối vào 1 thông báo; người gây ra không nhận", async () => {
    await sendNotice(q, b, sales, [ops, sales], "S thêm A", "BOOKING_CHANGED", "Danh sách khách");
    await sendNotice(q, b, sales, [ops], "S thêm B", "BOOKING_CHANGED", "Danh sách khách");
    expect(await texts()).toEqual(["Danh sách khách: S thêm A · S thêm B"]);
    expect(await q("SELECT 1 FROM app.notification WHERE user_id = $1", [sales])).toHaveLength(0);
  });
  it("đã đọc / quá 30 phút / không gom → thông báo mới", async () => {
    await pg.query("UPDATE app.notification SET read_at = now()");
    await sendNotice(q, b, sales, [ops], "S xoá A", "BOOKING_CHANGED", "Danh sách khách");
    await pg.query("UPDATE app.notification SET created_at = now() - interval '31 minutes' WHERE read_at IS NULL");
    await sendNotice(q, b, sales, [ops], "S thêm C", "BOOKING_CHANGED", "Danh sách khách");
    await sendNotice(q, b, sales, [ops], "S sửa booking: Người lớn 2 → 3", "BOOKING_CHANGED");
    expect((await texts()).sort()).toEqual([
      "Danh sách khách: S thêm A · S thêm B",
      "Danh sách khách: S xoá A",
      "Danh sách khách: S thêm C",
      "S sửa booking: Người lớn 2 → 3",
    ].sort());
  });
});
