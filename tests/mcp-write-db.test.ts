import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { DB } from "@/lib/data/seed";
import type { MailMessage } from "@/lib/domain/email";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { ToolError, type ToolCtx } from "@/lib/mcp/tools";
import { sendTeamEmail, type Mailer } from "@/lib/mcp/team-email";
import { addFollowUp, addInternalNote, createRequest, type Tx } from "@/lib/mcp/write-tools";

/** Tool ghi của AI: tạo request / ghi follow-up / ghi chú nội bộ đúng như nút trên giao diện, kiểm quyền từng request (Postgres nhúng) */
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
  const [cu] = await q<{ id: string }>("INSERT INTO app.customer (name, phone, phone_key) VALUES ('Khách Cũ', '+84 912 345 678', '912345678') RETURNING id");
  d = {
    users: [sales, other, ops], requests: [req, otherReq], bookings: [bk],
    customers: [{ id: cu.id, name: "Khách Cũ", phone: "+84 912 345 678", phoneKey: "912345678" }],
    settings: { requestSources: ["Website", "Facebook"] },
  } as unknown as DB;
}, 60_000);

const ctx = (u: User): ToolCtx => ({ user: u, d, today, baseUrl: "https://x" });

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
    expect(await q("SELECT 1 FROM app.internal_note")).toHaveLength(1);
  });
  it("Marketing thấy request nhưng không ghi được vào booking, không nhận @nhắc ở booking — như giao diện", async () => {
    const mk = await user("mk@x", "Mkt Dung", "MARKETING");
    d.users.push(mk);
    await expect(addInternalNote(ctx(mk), tx, { bookingIdOrCode: "BK-A", body: "x" })).rejects.toThrow(ToolError);
    expect(await addInternalNote(ctx(mk), tx, { requestIdOrCode: "REQ-A", body: "khách từ quảng cáo" })).toMatchObject({ ok: true });
    expect(await addInternalNote(ctx(sales), tx, { bookingIdOrCode: "BK-A", body: "@Mkt Dung xem" })).toMatchObject({ mentioned: 0 });
    d.users.pop();
  });
});

describe("tạo request", () => {
  it("sales tạo request cho chính mình: trạng thái Mới, khách mới, nguồn chuẩn hoá", async () => {
    const r = await createRequest(ctx(sales), tx, { customerName: "Ms. Test", pax: 2, days: 5, travelStart: "2027-03-01", source: "website", nationality: "Australia" });
    expect(r).toMatchObject({ ok: true, sales: "Sales An", returningCustomer: false });
    expect(r.url).toMatch(/^https:\/\/x\/requests\/[0-9a-f-]{36}$/);
    const [row] = await q<{ status: string; sales_id: string; source: string; customer_id: string; code: string | null }>(
      "SELECT status, sales_id, source, customer_id, code FROM app.request WHERE id = $1", [r.url.split("/").pop()]);
    expect(row).toMatchObject({ status: "NEW", sales_id: sales.id, source: "Website" });
    expect(row.code).toBe(r.code);
    expect(row.customer_id).toBeTruthy();
  });
  it("trùng SĐT → gắn khách cũ, không tạo khách mới", async () => {
    const [{ n: before }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.customer");
    const r = await createRequest(ctx(sales), tx, { customerName: "Khách Cũ", phone: "0912345678" });
    expect(r.returningCustomer).toBe(true);
    const [{ n: after }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.customer");
    expect(after).toBe(before);
  });
  it("không vượt quyền: sales không giao cho người khác, Ops không tạo được, dữ liệu sai bị chặn", async () => {
    await expect(createRequest(ctx(sales), tx, { customerName: "X Y", salesName: "Sales Bình" })).rejects.toThrow(/chính mình|Không tìm thấy/);
    await expect(createRequest(ctx(ops), tx, { customerName: "X Y" })).rejects.toThrow(/không có quyền/);
    await expect(createRequest(ctx(sales), tx, { customerName: "X Y", source: "TikTok" })).rejects.toThrow(/Website, Facebook/);
    await expect(createRequest(ctx(sales), tx, { customerName: "X Y", email: "abc" })).rejects.toThrow(ToolError);
    await expect(createRequest(ctx(sales), tx, { customerName: "X Y", nationality: "Narnia" })).rejects.toThrow(ToolError);
  });
  it("quản lý giao request cho sales → sales nhận thông báo; tự tạo cho mình thì không", async () => {
    const mgr = await user("m@x", "Quản lý Dung", "MANAGER");
    const team = { ...other, teams: ["SALES"] } as User;
    const r = await createRequest({ ...ctx(mgr), d: { ...d, users: [sales, team, ops, mgr] } as DB }, tx, { customerName: "Mr. Giao", salesName: "Sales Bình" });
    const rid = r.url.split("/").pop();
    expect(await q("SELECT kind, actor_id AS \"actorId\", text FROM app.notification WHERE user_id = $1 AND request_id = $2", [other.id, rid])).toEqual([
      { kind: "LEAD_ASSIGNED", actorId: mgr.id, text: `Quản lý Dung giao bạn request mới: Mr. Giao (${r.code})` },
    ]);
    const own = await createRequest(ctx(sales), tx, { customerName: "Mr. Tự Tạo" });
    expect(await q("SELECT 1 FROM app.notification WHERE request_id = $1", [own.url.split("/").pop()])).toHaveLength(0);
  });
});

describe("email @nhắc tên", () => {
  const sent: MailMessage[] = [];
  let fail = false;
  const mail: Mailer = {
    config: () => ({ mode: "live", domains: ["x"] }),
    deliver: async (m) => { if (fail) throw new Error("Gmail lỗi"); sent.push(m); return { status: "SENT", providerId: "g" }; },
  };
  const on = (over: Partial<DB> = {}): ToolCtx => ({ ...ctx(sales), d: { ...d, ...over, settings: { ...d.settings, features: { emailSend: true } } } as DB });
  const note = (c: ToolCtx, body: string, ref: { bookingIdOrCode?: string; requestIdOrCode?: string } = { bookingIdOrCode: "BK-A" }) => addInternalNote(c, tx, { ...ref, body }, mail);
  const read = () => q("UPDATE app.notification SET read_at = now()");

  it("cờ tắt → không gửi", async () => {
    await note(ctx(sales), "@Ops Chi a");
    expect(sent).toHaveLength(0);
    await read();
  });
  it("gửi từ admin@, trả lời về người viết, có link + nội dung; ghi email_log NOTICE", async () => {
    await note(on(), "@Ops Chi khách <b>dị ứng</b>");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: { name: "Sales An (EmoAsia App)", email: "admin@x" }, to: ["op@x"], replyTo: "s@x" });
    expect(sent[0].subject).toBe("Sales An nhắc bạn ở BK-A");
    expect(sent[0].text).toContain(`https://x/bookings/${bk.id}`);
    expect(sent[0].html).toContain("khách &lt;b&gt;dị ứng&lt;/b&gt;");
    expect(await q("SELECT from_email, to_emails, status FROM app.email_log WHERE kind = 'NOTICE'")).toEqual([{ from_email: "admin@x", to_emails: ["op@x"], status: "SENT" }]);
  });
  it("còn tin chưa đọc trong 10 phút → không gửi thêm; đã đọc hoặc quá 10 phút → gửi", async () => {
    await note(on(), "@Ops Chi lần 2");
    expect(sent).toHaveLength(1);
    await read();
    await note(on(), "@Ops Chi lần 3");
    expect(sent).toHaveLength(2);
    await q("UPDATE app.email_log SET created_at = now() - interval '11 minutes' WHERE kind = 'NOTICE'");
    await note(on(), "@Ops Chi lần 4");
    expect(sent).toHaveLength(3);
  });
  it("email ngoài công ty → chỉ báo trong app; gửi lỗi → ghi chú vẫn lưu", async () => {
    await read();
    expect(await note(on({ users: [sales, { ...ops, email: "chi@gmail.com" }] }), "@Ops Chi x")).toMatchObject({ mentioned: 1 });
    expect(sent).toHaveLength(3);
    await read();
    fail = true;
    expect(await note(on(), "@Ops Chi y")).toMatchObject({ ok: true, mentioned: 1 });
    fail = false;
    await q("DELETE FROM app.email_log");
  });
});

describe("send_team_email", () => {
  const sent: { to: string[] }[] = [];
  const mail: Mailer = { config: () => ({ mode: "live", domains: ["x"] }), deliver: async (m) => { sent.push(m); return { status: "SENT", providerId: "g1" }; } };
  const on = (users: User[]): ToolCtx => ({ ...ctx(sales), d: { ...d, users, settings: { ...d.settings, features: { emailSend: true } } } });
  const msg = { subject: "Việc hôm nay", body: "1 việc" };

  it("team → người đang hoạt động có email công ty, ghi email_log", async () => {
    const users = [
      { ...sales, teams: ["SALES"] }, { ...other, teams: ["SALES"], active: false },
      { ...ops, teams: ["OPS"] }, { ...other, id: "ext", name: "Ngoài", email: "a@gmail.com", teams: ["SALES"] },
    ] as User[];
    const out = await sendTeamEmail(on(users), tx, mail, { to: ["sales", "Ops Chi"], ...msg });
    expect(out.recipients).toEqual(["Sales An", "Ops Chi"]);
    expect(sent.at(-1)!.to).toEqual(["s@x", "op@x"]);
    expect(await q("SELECT kind, status, from_email FROM app.email_log")).toEqual([{ kind: "TEAM", status: "SENT", from_email: "s@x" }]);
  });

  it("chặn địa chỉ tự do và khi cờ tắt", async () => {
    const before = sent.length;
    await expect(sendTeamEmail(on(d.users), tx, mail, { to: ["khach@gmail.com"], ...msg })).rejects.toThrow(ToolError);
    await expect(sendTeamEmail(ctx(sales), tx, mail, { to: ["ALL"], ...msg })).rejects.toThrow("đang tắt");
    expect(sent.length).toBe(before);
  });
});
