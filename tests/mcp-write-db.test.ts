import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { DB } from "@/lib/data/seed";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { AI_SCOPES, type AiScope } from "@/lib/mcp/scopes";
import { ToolError, type ToolCtx } from "@/lib/mcp/tools";
import { addFollowUp, addInternalNote, type Tx } from "@/lib/mcp/write-tools";

/** Tool ghi của AI: ghi follow-up / ghi chú nội bộ đúng như nút trên giao diện, kiểm quyền từng request (Postgres nhúng) */
let pg: PGlite;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;
const tx: Tx = (fn) => pg.transaction((t) => fn(async (text, params) => (await t.query(text, params)).rows as never));
let d: DB;
let sales: User;
let other: User;
let ops: User;
let req: Lead;
let otherReq: Lead;
let bk: Booking;
const today = "2026-12-09";

const user = async (email: string, name: string, role: User["role"]): Promise<User> => {
  const [r] = await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ($1, $2, $3) RETURNING id", [email, name, role]);
  return { id: r.id, email, name, role, active: true, teams: [] } as unknown as User;
};

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  sales = await user("s@x", "Sales An", "SALES");
  other = await user("o@x", "Sales Bình", "SALES");
  ops = await user("op@x", "Ops Chi", "OPERATOR");
  const mkReq = async (code: string, salesId: string): Promise<Lead> => {
    const [r] = await q<{ id: string }>("INSERT INTO app.request (code, customer_name, sales_id, received_at, status) VALUES ($1, 'K', $2, $3, 'QUOTED') RETURNING id", [code, salesId, today]);
    return { id: r.id, code, salesId, customerName: "K", receivedAt: today, status: "QUOTED" };
  };
  req = await mkReq("REQ-A", sales.id);
  otherReq = await mkReq("REQ-B", other.id);
  const [b] = await q<{ id: string }>(
    `INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, ops_status, ops_owner_id, request_id)
     VALUES ('BK-A', 'K', $1, 2, $2, '2026-12-20', '2026-12-25', 'IN_PROGRESS', $3, $4) RETURNING id`, [sales.id, today, ops.id, req.id]);
  bk = { id: b.id, code: "BK-A", salesId: sales.id, opsOwnerId: ops.id, requestId: req.id, opsStatus: "IN_PROGRESS" } as Booking;
  d = { users: [sales, other, ops], requests: [req, otherReq], bookings: [bk] } as unknown as DB;
}, 60_000);

const ctx = (u: User, scopes: readonly AiScope[] = AI_SCOPES): ToolCtx => ({ user: u, d, today, baseUrl: "https://x", scopes: new Set(scopes) });

describe("ghi follow-up", () => {
  it("sales phụ trách ghi được: thêm follow-up, request chuyển Đang follow-up, hẹn mặc định +3 ngày", async () => {
    const r = await addFollowUp(ctx(sales), tx, { requestIdOrCode: "req-a", feedback: "  Khách hỏi thêm Sapa  " });
    expect(r).toMatchObject({ ok: true, request: "REQ-A", date: today });
    expect(await q("SELECT feedback, by_id AS \"byId\" FROM app.follow_up WHERE request_id = $1", [req.id])).toEqual([{ feedback: "Khách hỏi thêm Sapa", byId: sales.id }]);
    const [row] = await q<{ status: string; next: string }>("SELECT status, next_follow_up_at::text AS next FROM app.request WHERE id = $1", [req.id]);
    expect(row).toEqual({ status: "FOLLOW_UP", next: "2026-12-12" });
  });
  it("request người khác / không có nhóm ghi / hẹn trước ngày → lỗi, không ghi gì", async () => {
    await expect(addFollowUp(ctx(sales), tx, { requestIdOrCode: "REQ-B", feedback: "abc" })).rejects.toThrow(ToolError);
    await expect(addFollowUp(ctx(sales, ["requests"]), tx, { requestIdOrCode: "REQ-A", feedback: "abc" })).rejects.toThrow(/Ghi follow-up/);
    await expect(addFollowUp(ctx(sales), tx, { requestIdOrCode: "REQ-A", feedback: "abc", nextFollowUpAt: "2026-12-01" })).rejects.toThrow(ToolError);
    expect(await q("SELECT 1 FROM app.follow_up WHERE request_id = $1", [otherReq.id])).toHaveLength(0);
    expect(await q("SELECT 1 FROM app.follow_up")).toHaveLength(1);
  });
});

describe("ghi chú nội bộ", () => {
  it("ghi vào booking, @Tên người xem được booking → thông báo", async () => {
    const r = await addInternalNote(ctx(sales), tx, { bookingIdOrCode: "BK-A", body: "@Ops Chi khách ăn chay" });
    expect(r).toMatchObject({ ok: true, mentioned: 1, url: `https://x/bookings/${bk.id}` });
    expect(await q("SELECT body FROM app.internal_note WHERE booking_id = $1", [bk.id])).toEqual([{ body: "@Ops Chi khách ăn chay" }]);
    expect(await q("SELECT kind FROM app.notification WHERE user_id = $1", [ops.id])).toEqual([{ kind: "MENTION" }]);
  });
  it("không thấy request / chọn cả hai / không có nhóm → lỗi", async () => {
    await expect(addInternalNote(ctx(sales), tx, { requestIdOrCode: "REQ-B", body: "x" })).rejects.toThrow(ToolError);
    await expect(addInternalNote(ctx(sales), tx, { requestIdOrCode: "REQ-A", bookingIdOrCode: "BK-A", body: "x" })).rejects.toThrow(ToolError);
    await expect(addInternalNote(ctx(other, ["requests"]), tx, { requestIdOrCode: "REQ-B", body: "x" })).rejects.toThrow(/Ghi chú nội bộ/);
    expect(await q("SELECT 1 FROM app.internal_note")).toHaveLength(1);
  });
});
