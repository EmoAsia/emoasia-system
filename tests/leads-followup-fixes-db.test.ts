import { beforeAll, describe, expect, it, vi } from "vitest";

/** Lỗi tìm được khi rà Pancake chat, follow-up, thông báo, chốt request, tool MCP (12/2026) — chạy trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined }));
import { notificationPanel } from "@/app/actions/notifications";
import { supplierRespond } from "@/app/actions/ops";
import { addFollowUp, convertToBooking, createDirectBooking, linkRequestBooking, setRequestStatus } from "@/app/actions/requests";
import { unreadCount } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { resolveCustomer } from "@/lib/data/customers";
import { insertRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { opsRecipients, sendNotice } from "@/lib/data/trip-notify";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { Booking, User } from "@/lib/domain/types";
import { findLinkableChats } from "@/lib/integrations/link";
import { processChatEvents } from "@/lib/integrations/process";
import { listChannels } from "@/lib/integrations/store";
import type { ToolCtx } from "@/lib/mcp/tools";
import { followUpsDue, getRequest, searchRequests } from "@/lib/mcp/tools";
import * as W from "@/lib/mcp/write-tools";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const today = todayISO();
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
const request = (v: Record<string, unknown> = {}) => insert("request", { customerName: "Ms. Test", receivedAt: "2026-12-01", status: "QUOTED", legacySource: "2026", salesId: sales.id, ...v });
const bookingFields = (code: string) => ({ code, customerName: "Ms. Test", startDate: "2027-05-01", endDate: "2027-05-03", closedAt: today, adults: 2, children: 0, landTourVN: 1000, landTourIntl: 0, airfare: 0 });
/** redirect() ném lỗi có digest = thành công */
const settle = (p: Promise<unknown>) => p.catch((e) => { if (String(e?.digest).startsWith("NEXT_REDIRECT")) return { redirected: true }; throw e; });
let admin: User;
let sales: User;
let ch = "";
const ctx = async (user = admin): Promise<ToolCtx> => ({ user, d: (await db()) as never, today, baseUrl: "https://x" });
const tx = (async (fn: never) => (await sql()).tx(fn)) as W.Tx;

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!;
  sales = d.users.find((u) => u.role === "SALES" && u.active && (u.teams ?? []).includes("SALES"))!;
  S.user = admin;
  ch = await insert("integration_channel", { pageId: "p-fix", name: "Trang thử" });
}, 120_000);

describe("webhook Pancake", () => {
  let n = 0;
  const event = (ts: number, conv: Record<string, unknown>, message?: Record<string, unknown>) =>
    insert("chat_event", { channelId: ch, eventType: "messaging", dedupeKey: `fix-${++n}`, payload: { event_type: "messaging", page_id: "p-fix", timestamp: ts, data: { conversation: { id: "c-fix", type: "INBOX", ...conv }, ...(message ? { message } : {}) } } });
  const msg = (id: string, at: string, text: string) => ({ id, message: text, inserted_at: at, from: { id: "guest", name: "Guest" } });

  it("lỗi tạm thời khi xử lý → sự kiện còn chờ, lần mở Pancake chat sau xử lý lại (không mất tin)", async () => {
    const id = await event(1000, { snippet: "hello" }, msg("fx1", "2026-12-20T01:00:00", "hello"));
    const s = await sql();
    const spy = vi.spyOn(s, "tx").mockRejectedValueOnce(new Error("Connection terminated"));
    await processChatEvents({ ids: [id] });
    spy.mockRestore();
    expect(await q("SELECT 1 FROM app.chat_message WHERE external_id = 'fx1'")).toHaveLength(0);
    await processChatEvents();
    expect(await q("SELECT body FROM app.chat_message WHERE external_id = 'fx1'")).toEqual([{ body: "hello" }]);
    expect(await q("SELECT error FROM app.chat_event WHERE id = $1 AND processed_at IS NOT NULL", [id])).toEqual([{ error: null }]);
  });
  it("sự kiện lỗi mãi (quá 1 ngày) thì thôi, không thử lại vô hạn", async () => {
    const id = await event(1001, {}, msg("fx-bad", "2026-12-20T01:00:00", "x"));
    await q("UPDATE app.chat_event SET received_at = now() - interval '2 days' WHERE id = $1", [id]);
    const spy = vi.spyOn(await sql(), "tx").mockRejectedValueOnce(new Error("boom"));
    await processChatEvents({ ids: [id] });
    spy.mockRestore();
    expect(await q("SELECT error, processed_at IS NOT NULL AS done FROM app.chat_event WHERE id = $1", [id])).toEqual([{ error: "Error: boom", done: true }]);
  });
  it("tin cũ đến muộn không ghi đè đoạn tin cuối", async () => {
    await event(3000, { snippet: "tin moi" }, msg("fx3", "2026-12-20T03:00:00", "tin moi"));
    await processChatEvents();
    await event(2000, { snippet: "tin cu" }, msg("fx2", "2026-12-20T02:00:00", "tin cu"));
    await processChatEvents();
    expect(await q("SELECT snippet, customer_message_count AS n FROM app.chat_conversation WHERE external_id = 'c-fix'")).toEqual([{ snippet: "tin moi", n: 3 }]);
  });
  it("số sự kiện hôm nay tính theo ngày Việt Nam", async () => {
    const c2 = await insert("integration_channel", { pageId: "p-day", name: "Trang đếm" });
    const at = async (when: string, k: string) => { const id = await insert("chat_event", { channelId: c2, eventType: "x", dedupeKey: k, payload: {} }); await q("UPDATE app.chat_event SET received_at = $2::timestamptz, processed_at = now() WHERE id = $1", [id, when]); };
    await at(`${today}T00:00:01+07:00`, "a");
    await at(`${addDays(today, -1)}T23:59:00+07:00`, "b");
    expect((await listChannels()).find((x) => x.id === c2)?.eventsToday).toBe(1);
  });
});

describe("gắn chat: so SĐT", () => {
  it("cùng 9 số cuối nhưng khác mã nước → không coi là cùng khách", async () => {
    await q("INSERT INTO app.chat_conversation (channel_id, external_id, phone, customer_message_count) VALUES ($1, 'ph1', '+61 933 444 555', 1), ($1, 'ph2', '0933444555', 1)", [ch]);
    const hits = (await findLinkableChats({ phones: ["+84 933 444 555"] })).filter((c) => c.matched).map((c) => c.phone);
    expect(hits).toEqual(["0933444555"]);
  });
});

describe("chốt request", () => {
  it("2 người chốt cùng lúc → chỉ 1 booking", async () => {
    const id = await request();
    const out = await Promise.all(["FIX-CONV-A", "FIX-CONV-B"].map((c) => settle(convertToBooking(id, {}, fd(bookingFields(c))))));
    expect(await q("SELECT 1 FROM app.booking WHERE request_id = $1", [id])).toHaveLength(1);
    expect(out).toContainEqual({ error: "Request đã có booking" });
  });
  it("code chưa rõ ngày (NA…) → không tạo được booking", async () => {
    const id = await request();
    expect(await settle(convertToBooking(id, {}, fd(bookingFields("NA0427S5GRACE"))))).toMatchObject({ fieldErrors: { code: expect.stringContaining("ngày đến") } });
    expect(await settle(createDirectBooking({}, fd({ ...bookingFields("NAS5GRACE"), customerName: "Ms. Grace", source: "Website", salesId: sales.id })))).toMatchObject({ fieldErrors: { code: expect.stringContaining("ngày đến") } });
  });
  it("tạo booking trực tiếp trùng code cùng lúc → báo lỗi ở ô code, không để lại request ẩn", async () => {
    const f = () => fd({ ...bookingFields("FIX-DIRECT"), customerName: "Mr. Trực Tiếp", source: "Website", salesId: sales.id });
    const out = await Promise.all([settle(createDirectBooking({}, f())), settle(createDirectBooking({}, f()))]);
    expect(out).toContainEqual({ fieldErrors: { code: expect.stringMatching(/dùng cho (booking|request) khác/) } });
    expect(await q("SELECT status, code FROM app.request WHERE customer_name = 'Mr. Trực Tiếp'")).toEqual([{ status: "WON", code: "FIX-DIRECT" }]);
  });
  it("nối request ↔ booking cùng lúc với booking khác → chỉ 1 nối được", async () => {
    const id = await request();
    const mk = (code: string) => insert("booking", { code, customerName: "K", salesId: sales.id, adults: 1, closedAt: today, startDate: today, endDate: today });
    const [a, b] = [await mk("FIX-LINK-A"), await mk("FIX-LINK-B")];
    await Promise.all([linkRequestBooking(id, a), linkRequestBooking(id, b)]);
    expect(await q("SELECT 1 FROM app.booking WHERE request_id = $1", [id])).toHaveLength(1);
  });
  it("request đã có booking → không đổi sang Không chốt / mở lại (booking vẫn chạy)", async () => {
    const id = await request();
    await settle(convertToBooking(id, {}, fd(bookingFields("FIX-WON"))));
    expect((await setRequestStatus(id, {}, fd({ status: "LOST", lostReason: "x" }))).error).toBeTruthy();
    expect(await q("SELECT status FROM app.request WHERE id = $1", [id])).toEqual([{ status: "WON" }]);
  });
});

describe("follow-up", () => {
  it("ghi cho ngày đã qua, không chọn hẹn → hẹn tính từ hôm nay, không rơi vào quá khứ", async () => {
    const id = await request();
    await addFollowUp(id, {}, fd({ date: addDays(today, -10), feedback: "Khách hỏi giá" }));
    expect(await q("SELECT next_follow_up_at::text AS n FROM app.request WHERE id = $1", [id])).toEqual([{ n: addDays(today, 3) }]);
  });
  it("AI: request đã chốt / đóng thì không ghi được (như giao diện)", async () => {
    const id = await request({ status: "LOST" });
    await expect(W.addFollowUp(await ctx(), tx, { requestIdOrCode: id, feedback: "Khách nhắn lại" })).rejects.toThrow(/đã đóng/);
    expect(await q("SELECT next_follow_up_at AS n FROM app.request WHERE id = $1", [id])).toEqual([{ n: null }]);
  });
  it("AI: lần follow-up gần nhất = lần ghi sau cùng trong ngày", async () => {
    const id = await request({ nextFollowUpAt: today });
    for (const [t, f] of [["01", "sáng"], ["09", "chiều"]]) {
      const x = await insert("follow_up", { requestId: id, date: today, feedback: f, byId: sales.id });
      await q("UPDATE app.follow_up SET created_at = $2::timestamptz WHERE id = $1", [x, `${today}T${t}:00:00Z`]);
    }
    const c = await ctx();
    c.d = { ...c.d, requests: c.d.requests.filter((r) => r.id === id) } as never;
    expect(followUpsDue(c).due[0].lastFollowUp).toMatchObject({ feedback: "chiều" });
    expect(getRequest(c, id).followUps.map((f) => f.feedback)).toEqual(["chiều", "sáng"]);
  });
});

describe("AI tra mã", () => {
  it("ghi chú nội bộ nhận số booking; code trùng nhiều chuyến → báo lỗi, không ghi bừa", async () => {
    const mk = (status: string) => insert("booking", { code: "FIX-DUP", customerName: "K", salesId: sales.id, adults: 1, closedAt: today, startDate: today, endDate: today, status });
    await mk("CANCELLED");
    const live = await mk("PENDING");
    const [{ booking_no: no }] = await q<{ booking_no: string }>("SELECT booking_no FROM app.booking WHERE id = $1", [live]);
    await W.addInternalNote(await ctx(), tx, { bookingIdOrCode: no, body: "theo số" });
    await W.addInternalNote(await ctx(), tx, { bookingIdOrCode: "fix-dup", body: "theo code" });
    expect(await q("SELECT count(*)::int AS n FROM app.internal_note WHERE booking_id = $1", [live])).toEqual([{ n: 2 }]);
    await request({ code: "FIX-REQ" });
    await request({ code: "FIX-REQ" });
    await expect(W.addFollowUp(await ctx(), tx, { requestIdOrCode: "FIX-REQ", feedback: "abc" })).rejects.toThrow(/trùng/);
    const c = await ctx();
    expect(() => getRequest(c, "FIX-REQ")).toThrow(/trùng/);
  });
  it("search_requests tìm được SĐT gõ có mã nước / khoảng trắng", async () => {
    const id = await request({ phone: "0977 111 222" });
    expect(searchRequests(await ctx(), { query: "+84 977 111 222" }).results.map((r) => r.id)).toEqual([id]);
  });
});

describe("thông báo", () => {
  const user = (name: string, role: string, extra: Record<string, unknown> = {}) => insert("app_user", { email: `${name}@fix.test`, name, role, ...extra });
  it("không gửi cho tài khoản đã khoá; điều hành phụ trách đã khoá → báo người phân công được", async () => {
    const off = await user("off-ops", "OPERATOR", { active: false, teams: ["OPS"] });
    const mgr = await user("mgr-ops", "OPS_MANAGER", { teams: ["OPS"] });
    const id = await insert("booking", { code: "FIX-NOTI", customerName: "K", salesId: sales.id, adults: 1, closedAt: today, startDate: today, endDate: today, opsStatus: "IN_PROGRESS", opsOwnerId: off });
    const b = (await db()).bookings.find((x) => x.id === id) as Booking;
    await sendNotice((await sql()).query, b, admin.id, [off, sales.id], "thử", "BOOKING_CHANGED");
    expect((await q("SELECT user_id FROM app.notification WHERE booking_id = $1", [id])).map((x) => x.user_id)).toEqual([sales.id]);
    expect(await opsRecipients((await sql()).query, b)).toContain(mgr);
    // NCC trả lời: người phụ trách đã khoá → người phân công được nhận
    const token = "abcdefghjkmnpqrstuvwxyz2";
    const rq = await insert("supplier_request", { bookingId: id, supplierName: "NCC", token, message: "m", createdById: off });
    const sv = await insert("ops_service", { bookingId: id, category: "OTHER", description: "Vé", status: "REQUESTED", supplierRequestId: rq, unitPrice: 0, quantity: 1 });
    expect(await supplierRespond({ token, serviceId: sv, reply: "CONFIRM" })).toEqual({ ok: true });
    const got = (await q("SELECT user_id FROM app.notification WHERE booking_id = $1 AND kind = 'SUPPLIER_REPLY' AND text LIKE 'NCC xác nhận: Vé%'", [id])).map((x) => x.user_id);
    expect(got).toContain(mgr);
    expect(got).not.toContain(off);
  });
  it("ngăn thông báo có đủ tin chưa đọc như số trên chuông, kể cả tin cũ hơn 80 tin mới nhất", async () => {
    const uid = await user("bell", "SALES");
    const rid = await request();
    await q("INSERT INTO app.notification (user_id, kind, request_id, text, created_at) VALUES ($1, 'LEAD_ASSIGNED', $2, 'cũ chưa đọc', now() - interval '30 days')", [uid, rid]);
    await q("INSERT INTO app.notification (user_id, kind, request_id, text, read_at) SELECT $1, 'LEAD_ASSIGNED', $2, 'đã đọc', now() FROM generate_series(1, 90)", [uid, rid]);
    S.user = { ...sales, id: uid };
    const items = await notificationPanel();
    S.user = admin;
    expect(items.filter((x) => x.unread)).toHaveLength(await unreadCount(uid));
    expect(items.at(-1)?.head).toBe("cũ chưa đọc");
  });
});

describe("khách mới lưu cùng lúc", () => {
  it("hai request cùng SĐT, dữ liệu trang đọc trước khi người kia lưu → chung một hồ sơ; khác mã nước thì hai hồ sơ", async () => {
    const d = await db(); // ảnh chụp cũ, cả hai lần đều chưa thấy khách mới
    const make = async (phone: string) => (await sql()).tx((x: Query) => resolveCustomer(x, d.customers, { name: "Ms. Race", phone }));
    const [a, b, c] = [await make("+61 477 100 200"), await make("0061 477 100 200"), await make("+44 477 100 200")];
    expect([b.id === a.id, b.created, c.id === a.id]).toEqual([true, false, false]);
  });
});

describe("hàng đợi webhook", () => {
  it("sự kiện từng lỗi không chặn tin mới", async () => {
    const add = (k: string, extra: Record<string, unknown>) => insert("chat_event", { channelId: ch, eventType: "messaging", dedupeKey: k, payload: { event_type: "x" }, ...extra });
    await processChatEvents({ limit: 1000 });
    const bad = await add("queue-bad", { error: "timeout", receivedAt: new Date(Date.now() - 60_000) });
    const fresh = await add("queue-fresh", {});
    await processChatEvents({ limit: 1 });
    const left = (await q<{ id: string }>("SELECT id FROM app.chat_event WHERE processed_at IS NULL")).map((r) => r.id);
    expect(left).toContain(bad);
    expect(left).not.toContain(fresh);
  });
});
