import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_BOOKED_TEXT, notifyAllBooked, notifyBookingSales, notifyManagers, notifyRequestAssigned, opsRecipients, sendNotice } from "@/lib/data/trip-notify";

// Người nhận phải đọc qua chính kết nối truyền vào (không qua repo/db())
vi.mock("@/lib/data/repo", () => ({ db: async () => { throw new Error("không được gọi db() khi gửi thông báo"); } }));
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

describe("người nhận (đọc qua kết nối đang dùng, chạy được trong transaction)", () => {
  it("chưa phân công điều hành → team Ops có vai trò xem mọi booking (Ops chỉ thấy booking mình phụ trách)", async () => {
    const o2 = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role, teams) VALUES ('o2@x', 'O2', 'ADMIN', ARRAY['OPS']) RETURNING id"))[0].id;
    await q("INSERT INTO app.app_user (email, name, role, teams, active) VALUES ('o3@x', 'O3', 'OPERATOR', ARRAY['OPS'], false)");
    await q("INSERT INTO app.app_user (email, name, role, teams) VALUES ('o4@x', 'O4', 'SALES', ARRAY['OPS'])"); // team Ops nhưng vai trò không điều hành
    await q("INSERT INTO app.app_user (email, name, role, teams) VALUES ('o5@x', 'O5', 'OPERATOR', ARRAY['OPS'])"); // Ops không xem được booking chưa phân công
    expect(await opsRecipients(q, { ...b, opsOwnerId: undefined })).toEqual([o2]);
    expect(await opsRecipients(q, b)).toEqual([ops]);
  });
  it("notifyManagers trong transaction → Quản lý + Ops Manager đang hoạt động", async () => {
    const m = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('m@x', 'M', 'MANAGER') RETURNING id"))[0].id;
    const om = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('om@x', 'OM', 'OPS_MANAGER') RETURNING id"))[0].id;
    await pg.transaction(async (tx) => {
      const tq = async <T,>(text: string, params?: unknown[]) => (await tx.query<T>(text, params)).rows;
      await notifyManagers(tq, b, { id: ops }, "Op mở lại phiếu điều tour: test");
    });
    const to = (await q<{ user_id: string }>("SELECT user_id FROM app.notification WHERE text LIKE 'Op mở lại%'")).map((r) => r.user_id).sort();
    expect(to).toEqual([m, om].sort());
  });
});

describe("báo đặt xong toàn bộ dịch vụ", () => {
  it("không lặp lại khi sales chưa đọc tin trước; đã đọc thì báo lại", async () => {
    const count = async () => (await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND text = $2", [sales, ALL_BOOKED_TEXT])).length;
    await notifyAllBooked(q, b, { id: ops });
    await notifyAllBooked(q, b, undefined);
    expect(await count()).toBe(1);
    await pg.query("UPDATE app.notification SET read_at = now() WHERE user_id = $1", [sales]);
    await notifyAllBooked(q, b, { id: ops });
    expect(await count()).toBe(2);
  });
});

describe("báo sales được giao request / booking", () => {
  it("giao request cho người khác → LEAD_ASSIGNED; tự giao / bỏ chia → không báo", async () => {
    const rid = (await q<{ id: string }>("INSERT INTO app.request (customer_name, received_at, status) VALUES ('Mr. A', '2026-12-01', 'NEW') RETURNING id"))[0].id;
    await notifyRequestAssigned(q, { id: ops, name: "Quản lý" }, sales, { id: rid, customerName: "Mr. A", code: "C-1" });
    await notifyRequestAssigned(q, { id: sales, name: "S" }, sales, { id: rid, customerName: "Mr. A" });
    await notifyRequestAssigned(q, { id: ops, name: "Quản lý" }, null, { id: rid, customerName: "Mr. A" });
    expect(await q("SELECT kind, text FROM app.notification WHERE request_id = $1", [rid])).toEqual([{ kind: "LEAD_ASSIGNED", text: "Quản lý giao bạn request: Mr. A (C-1)" }]);
  });
  it("chốt booking cho sales khác → báo sales phụ trách + sales hỗ trợ; người chốt không nhận", async () => {
    const other = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('s2@x', 'S2', 'SALES') RETURNING id"))[0].id;
    await notifyBookingSales(q, { id: b.id, code: "CODE-1" }, { id: other, name: "S2" }, sales, other);
    expect(await q("SELECT user_id AS u, text FROM app.notification WHERE booking_id = $1 AND text LIKE '%chốt booking%'", [b.id])).toEqual([
      { u: sales, text: "S2 chốt booking CODE-1 — bạn là sales phụ trách" },
    ]);
  });
});
