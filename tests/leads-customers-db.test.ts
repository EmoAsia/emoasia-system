import { beforeAll, describe, expect, it, vi } from "vitest";

/** Pancake Leads + hồ sơ khách: khách quay lại, báo sales, gắn chat, gộp / sửa / xoá khách, quyền xem khách (rà 12/2026) — chạy trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, forbidWhileImpersonating: async () => undefined, actingUserId: () => undefined }));
vi.mock("@/lib/integrations/store", async (orig) => ({ ...(await orig<typeof import("@/lib/integrations/store")>()), channelToken: async () => ({ pageId: "p-lead", token: "TOK" }) }));
import { markChatAnswered, restoreChatTags, sendChatReply, setChatTag, undoChatAnswered } from "@/app/actions/chat";
import { linkChat, unlinkChat } from "@/app/actions/chat-link";
import { deleteCustomer, mergeCustomers, updateCustomer } from "@/app/actions/customers";
import { removeChannel } from "@/app/actions/integrations";
import { askPancakeMapping, createLeadFromChat, linkChatToRequest, setChatIgnored, startNewTrip, undoCreateLead } from "@/app/actions/leads";
import { changeRequestCustomer, createRequest, lookupCustomer } from "@/app/actions/requests";
import { searchIndex } from "@/app/actions/search";
import { canSeeCustomer } from "@/lib/data/customers";
import { runDailyJobs } from "@/lib/data/daily";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { catchUpChats, channelHealth } from "@/lib/integrations/catch-up";
import { chatConversations, chatCountForRequest } from "@/lib/integrations/chat";
import { chatLeadPulse, chatTabCounts, chatTagTotals, countChatLeads, hasPancakeStaff, isMyChat, listChatLeads, samePersonChats } from "@/lib/integrations/leads";
import { chatPrefill, findLinkableChats } from "@/lib/integrations/link";
import { processChatEvents } from "@/lib/integrations/process";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const today = todayISO();
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
const customer = (name: string, v: Record<string, unknown> = {}) => insert("customer", { name, ...v });
const request = (v: Record<string, unknown> = {}) => insert("request", { customerName: "Ms. Test", receivedAt: "2026-12-01", status: "QUOTED", legacySource: "2026", salesId: sales.id, ...v });
const booking = async (requestId: string, v: Record<string, unknown> = {}) => {
  const id = await insert("booking", { code: `LEAD-${++n}`, customerName: "Ms. Test", salesId: sales.id, adults: 2, closedAt: today, startDate: addDays(today, 10), endDate: addDays(today, 15), landTourVN: 10_000_000, requestId, ...v });
  await q("UPDATE app.request SET booking_id = $1, status = 'WON' WHERE id = $2", [id, requestId]);
  return id;
};
const one = async (id: string) => (await q<{ status: string; request_id: string | null }>("SELECT status, request_id FROM app.chat_conversation WHERE id = $1", [id]))[0];
const settle = (p: Promise<unknown>) => p.catch((e) => { if (String(e?.digest).startsWith("NEXT_REDIRECT")) return { redirected: String(e.digest) }; throw e; });
const notices = (userId: string, link: string) => q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 AND link = $2 AND read_at IS NULL", [userId, link]);
let n = 0;
let admin: User, manager: User, sales: User, sales2: User;
let ch = "";

/** Webhook: 1 tin vào hội thoại `ext`; trả id hội thoại trong app */
async function say(ext: string, text: string, o: { at?: string; from?: Record<string, unknown>; conv?: Record<string, unknown> } = {}): Promise<string> {
  // Tin "vừa nhắn" phải sau hẳn thao tác ngay trước đó (handled_at = now()): JS chỉ có mili giây, DB có micro giây nên cùng mili giây là bị coi như tin cũ
  if (!o.at) await new Promise((ok) => setTimeout(ok, 2));
  const at = o.at ?? new Date().toISOString();
  const id = await insert("chat_event", {
    channelId: ch, eventType: "messaging", dedupeKey: `lead-${++n}`,
    payload: {
      event_type: "messaging", page_id: "p-lead", timestamp: Math.floor(Date.parse(at) / 1000),
      data: { conversation: { id: ext, type: "INBOX", from: { id: `u-${ext}`, name: `Guest ${ext}` }, ...o.conv }, message: { id: `m-${n}`, message: text, inserted_at: at.replace("Z", ""), from: o.from ?? { id: `u-${ext}`, name: `Guest ${ext}` } } },
    },
  });
  await processChatEvents({ ids: [id] });
  return (await q<{ id: string }>("SELECT id FROM app.chat_conversation WHERE channel_id = $1 AND external_id = $2", [ch, ext]))[0].id;
}
const staff = { id: "p-lead", admin_id: "a1", admin_name: "Staff" };
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!;
  manager = d.users.find((u) => u.role === "SALES_MANAGER" && u.active)!;
  [sales, sales2] = d.users.filter((u) => u.role === "SALES" && u.active && (u.teams ?? []).includes("SALES"));
  S.user = manager;
  ch = await insert("integration_channel", { pageId: "p-lead", name: "Trang lead" });
}, 120_000);

describe("khách nhắn lại vào hội thoại đã xử lý", () => {
  it("đã bỏ qua → về lại Mới; Rác thì không; tin cũ tải thêm không tính", async () => {
    const a = await say("ig1", "hi", { at: ago(48) }), b = await say("ig2", "buy followers", { at: ago(48) });
    await setChatIgnored(a, true, "IDLE");
    await setChatIgnored(b, true, "SPAM");
    await say("ig1", "older message", { at: ago(60) });
    expect((await one(a)).status).toBe("IGNORED");
    await say("ig1", "I want to book 10 days for 6 pax");
    await say("ig2", "cheap followers again");
    expect([(await one(a)).status, (await one(b)).status]).toEqual(["NEW", "IGNORED"]);
  });

  it("request đã Không chốt → về Mới kèm chuyến cũ; tạo được request thứ 2, request cũ giữ đoạn chat của mình", async () => {
    const c = await say("back1", "trip in Feb for 2", { at: ago(24 * 90) });
    const old = await request({ customerName: "Guest back1" });
    expect((await linkChatToRequest(c, old)).ok).toBe(true);
    await q("UPDATE app.request SET status = 'LOST', lost_reason = 'x' WHERE id = $1", [old]);
    await q("UPDATE app.chat_conversation SET handled_at = $2::timestamptz WHERE id = $1", [c, ago(24 * 89)]);
    await say("back1", "new trip in June for 8 pax");
    expect(await one(c)).toEqual({ status: "NEW", request_id: old });
    expect((await notices(sales.id, `/leads?c=${c}`))[0].text).toContain("quay lại");
    // Ngày nhận + notes chỉ lấy đợt mới
    expect(await chatPrefill(c)).toMatchObject({ receivedAt: today, customerNotes: "new trip in June for 8 pax" });
    const made = await createLeadFromChat(c, {}, fd({ customerName: "Guest back1", salesId: sales2.id }));
    expect(made.ok).toBe(true);
    expect(await one(c)).toEqual({ status: "LEAD", request_id: made.requestId });
    const [was] = await chatConversations({ requestId: old });
    expect(was).toMatchObject({ moved: true });
    expect(was.messages.map((m) => m.body)).toEqual(["trip in Feb for 2"]);
    expect((await chatConversations({ requestId: made.requestId }))[0].messages).toHaveLength(2);
    expect(await chatCountForRequest(old)).toBe(1);
  });

  it("khách quay lại mà bỏ qua → chat trở về chuyến cũ; gắn lại request Không chốt → mở lại request", async () => {
    const c = await say("back2", "hello", { at: ago(50) });
    const r = await request();
    await linkChatToRequest(c, r);
    await q("UPDATE app.request SET status = 'LOST', lost_reason = 'x' WHERE id = $1", [r]);
    await q("UPDATE app.chat_conversation SET handled_at = $2::timestamptz WHERE id = $1", [c, ago(49)]);
    await say("back2", "thanks anyway", { at: ago(2) });
    await setChatIgnored(c, true);
    expect(await one(c)).toEqual({ status: "LINKED", request_id: r });
    await say("back2", "actually we want to go");
    expect((await one(c)).status).toBe("NEW");
    expect(await linkChatToRequest(c, r)).toMatchObject({ ok: true, reopened: true });
    expect((await q("SELECT status, lost_reason, next_follow_up_at::text AS n FROM app.request WHERE id = $1", [r]))[0]).toEqual({ status: "CONTACTED", lost_reason: null, n: today });
  });

  it("booking đang chạy hoặc vừa về → vẫn là chat của chuyến; về lâu rồi mới tính là quay lại", async () => {
    const c = await say("tour1", "hi", { at: ago(24 * 60) });
    const r = await request(), b = await booking(r, { startDate: addDays(today, -12), endDate: addDays(today, -5) });
    await linkChat(c, r);
    await q("UPDATE app.chat_conversation SET handled_at = $2::timestamptz WHERE id = $1", [c, ago(24 * 59)]);
    await say("tour1", "Thank you for the great trip!");
    expect((await one(c)).status).toBe("LINKED");
    await q("UPDATE app.booking SET start_date = $2::date - 5, end_date = $2::date WHERE id = $1", [b, addDays(today, -40)]);
    await say("tour1", "We want to come back next year");
    expect((await one(c)).status).toBe("NEW");
  });

  it("chuyến mới khi chuyến cũ còn chạy: chat về Mới, chuyến cũ giữ đoạn tới lúc đó", async () => {
    const c = await say("two1", "first trip", { at: ago(5) });
    const r = await request();
    await linkChatToRequest(c, r);
    await startNewTrip(c);
    expect(await one(c)).toEqual({ status: "NEW", request_id: r });
    await createLeadFromChat(c, {}, fd({ customerName: "Guest two1", salesId: sales.id }));
    expect((await chatConversations({ requestId: r }))[0].messages.map((m) => m.body)).toEqual(["first trip"]);
  });
});

describe("chờ trả lời + báo sales", () => {
  it("chat đã gắn: sales phụ trách thấy hội thoại, có dấu chờ, nhận 1 thông báo dù khách nhắn nhiều tin", async () => {
    const c = await say("wait1", "hi", { at: ago(30) });
    await say("wait1", "Hello!", { at: ago(29), from: staff });
    const made = await createLeadFromChat(c, {}, fd({ code: "TEST-WAIT1", customerName: "Guest wait1", salesId: sales.id }));
    const before = await chatLeadPulse(today, sales.id);
    await q("UPDATE app.chat_conversation SET handled_at = $2::timestamptz WHERE id = $1", [c, ago(28)]);
    await say("wait1", "Hello??", { at: ago(5) });
    await say("wait1", "still waiting", { at: ago(4) });
    expect(await one(c)).toEqual({ status: "LEAD", request_id: made.requestId });
    expect((await notices(sales.id, `/leads?c=${c}`)).map((x) => x.text)).toEqual(["Guest wait1 nhắn trên Pancake: “still waiting”"]);
    expect((await chatLeadPulse(today, sales.id)).waiting).toBe(before.waiting + 1);
    const wait = await listChatLeads({ waiting: true, assignedTo: sales.id });
    expect(wait.find((x) => x.id === c)?.awaiting).toBe(true);
    expect(await isMyChat(c, sales2.id)).toBe(false);
    // Tin tự động của trang không tính là đã trả lời; nhân viên trả lời thì hết chờ
    await say("wait1", "Thanks for contacting us!", { at: ago(3.9), from: { id: "p-lead", name: "Page" } });
    expect((await listChatLeads({ waiting: true, assignedTo: sales.id })).some((x) => x.id === c)).toBe(true);
    await say("wait1", "Sorry for the wait", { at: ago(3), from: staff });
    expect((await listChatLeads({ waiting: true, assignedTo: sales.id })).some((x) => x.id === c)).toBe(false);
  });

  it("khách nhắn và trang trả lời trong cùng một giây → đúng thứ tự", async () => {
    const at = (ms: number) => `${ago(5).slice(0, 19)}.${ms}Z`, late = at(900), early = at(100);
    const c = await say("samesec", "auto hello", { at: late, from: staff });
    await say("samesec", "Price?", { at: early });
    const [l] = await listChatLeads({ id: c, status: "ALL" });
    expect([l.messages.map((m) => m.body), l.awaiting]).toEqual([["Price?", "auto hello"], false]);
  });

  it("đánh dấu đã trả lời ngoài Pancake; chỉ người được trả lời khách", async () => {
    const c = await say("wait2", "ok thanks", { at: ago(6) });
    S.user = sales2;
    expect((await markChatAnswered(c)).error).toBeTruthy();
    S.user = manager;
    expect(await markChatAnswered(c)).toEqual({ ok: true });
    expect((await listChatLeads({ id: c }))[0].awaiting).toBe(false);
  });
});

describe("tìm hội thoại", () => {
  it("không dấu, mọi trạng thái, SĐT viết kiểu khác, nội dung tin", async () => {
    const c = await say("find1", "Halong bay cruise", { conv: { from: { id: "u-find1", name: "Nguyễn Văn Đạt" } } });
    await q("UPDATE app.chat_conversation SET phone = '+84 912 000 777' WHERE id = $1", [c]);
    await setChatIgnored(c, true, "JOB");
    for (const text of ["nguyen dat", "0912 000 777", "+84912000777", "halong BAY"]) expect((await listChatLeads({ q: text })).map((x) => x.id), text).toContain(c);
    expect(await listChatLeads({ q: "khong co ai ten nay" })).toEqual([]);
  });
});

describe("gắn chat vào request", () => {
  it("bù SĐT / Ads ID còn trống, báo sales phụ trách, ghi vào nhật ký request", async () => {
    const c = await say("link1", "my number is +44 7911 555321");
    await q("UPDATE app.chat_conversation SET ad_id = '1202000' WHERE id = $1", [c]);
    const cus = await customer("Guest link1"), r = await request({ customerId: cus });
    expect((await linkChatToRequest(c, r)).ok).toBe(true);
    expect((await q("SELECT phone, ad_id FROM app.request WHERE id = $1", [r]))[0]).toEqual({ phone: "+447911555321", ad_id: "1202000" });
    expect((await q("SELECT phone, phone_key FROM app.customer WHERE id = $1", [cus]))[0]).toEqual({ phone: "+447911555321", phone_key: "1555321" });
    expect(await notices(sales.id, `/leads?c=${c}`)).toHaveLength(1);
    expect(await q("SELECT 1 FROM app.audit_log WHERE entity = 'request' AND entity_id = $1 AND action = 'chat.link'", [r])).toHaveLength(1);
    await unlinkChat(c);
    expect(await one(c)).toEqual({ status: "NEW", request_id: null });
    expect(await chatCountForRequest(r)).toBe(0);
  });
  it("cùng một người vừa comment vừa inbox → tạo request thì gắn cả hai; đã gắn thì gợi ý", async () => {
    const person = { from: { id: "PSID9", name: "Ann" }, customer_id: "PC9" };
    const com = await say("same-c", "price?", { conv: { ...person, type: "COMMENT" }, from: { id: "PSID9", name: "Ann" } });
    const inbox = await say("same-i", "hi", { conv: person, from: { id: "PSID9", name: "Ann" } });
    expect((await samePersonChats(com)).map((x) => x.id)).toEqual([inbox]);
    const made = await createLeadFromChat(com, {}, fd({ customerName: "Ann", salesId: sales.id }));
    expect(await one(inbox)).toEqual({ status: "LINKED", request_id: made.requestId });
    const live = await say("same-l", "hello", { conv: person, from: { id: "PSID9", name: "Ann" } });
    expect((await samePersonChats(live))[0].requestId).toBe(made.requestId);
    expect((await findLinkableChats({ excludeRequestId: made.requestId })).filter((x) => x.matched).map((x) => x.id)).toEqual([live]);
  });
  it("2 người cùng lúc xử lý comment và inbox của một khách → một request giữ cả hai, không khoá chéo", async () => {
    for (let i = 0; i < 5; i++) {
      const conv = { customer_id: `pc-both-${i}` };
      const x = await say(`both-in-${i}`, "Hi", { conv }), y = await say(`both-cm-${i}`, "Price?", { conv: { ...conv, type: "COMMENT" } });
      const form = () => fd({ code: `TEST-BOTH-${i}`, customerName: `Both Guest ${i}`, salesId: sales.id, phone: `+61 400 800 10${i}` });
      const res = await Promise.all([createLeadFromChat(x, {}, form()), createLeadFromChat(y, {}, form())]);
      expect(res.map((r) => !!r.ok).sort()).toEqual([false, true]);
      const id = res.find((r) => r.ok)!.requestId;
      expect([(await one(x)).request_id, (await one(y)).request_id]).toEqual([id, id]);
    }
  });

  it("2 người cùng tạo request từ 1 hội thoại → chỉ 1 được", async () => {
    const c = await say("race1", "hi");
    const out = await Promise.all([1, 2].map(() => createLeadFromChat(c, {}, fd({ code: "TEST-RACE1", customerName: "Guest race1", salesId: sales.id }))));
    expect(out.filter((x) => x.ok)).toHaveLength(1);
    expect(out.find((x) => !x.ok)?.error).toMatch(/đã được|xử lý/);
  });
});

describe("gửi tin trả lời", () => {
  it("bấm gửi 2 lần cùng nội dung → khách nhận 1 tin; Pancake lỗi thì không để lại tin giả", async () => {
    const c = await say("send1", "hi");
    await q("UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{\"chatReply\": true}'::jsonb)");
    const calls: string[] = [];
    let fail = false;
    vi.stubGlobal("fetch", async (_: string, o: { body: string }) => { calls.push(o.body); await new Promise((r) => setTimeout(r, 20)); return new Response(JSON.stringify(fail ? { success: false, message: "no" } : { success: true, id: `sent-${calls.length}` })); });
    const out = await Promise.all([sendChatReply(c, "Hello there"), sendChatReply(c, "Hello there")]);
    expect(calls).toHaveLength(1);
    expect(out.filter((x) => x.ok)).toHaveLength(1);
    fail = true;
    expect((await sendChatReply(c, "Second")).error).toContain("Pancake từ chối");
    vi.unstubAllGlobals();
    expect((await q("SELECT body, external_id FROM app.chat_message WHERE conversation_id = $1 AND NOT from_customer", [c]))).toEqual([{ body: "Hello there", external_id: "sent-1" }]);
    expect((await listChatLeads({ id: c }))[0].awaiting).toBe(false);
  });
});

describe("hồ sơ khách", () => {
  it("nhận bàn giao booking / sales hỗ trợ mở được hồ sơ khách và tìm thấy ở ô tìm nhanh", async () => {
    const cus = await customer("Ms. Handover Zed", { phone: "+61 400 555 777" }), r = await request({ customerId: cus });
    await booking(r, { salesId: sales2.id });
    const d = await db();
    expect([sales, sales2].map((u) => canSeeCustomer(u, cus, d))).toEqual([true, true]);
    S.user = sales2;
    expect((await searchIndex()).customers.map((x) => x.id)).toContain(cus);
    S.user = manager;
  });

  it("đổi khách của request: hồ sơ mới thiếu SĐT thì giữ SĐT của chuyến và điền vào hồ sơ", async () => {
    const a = await customer("John A", { phone: "+44 7000 111222", phoneKey: "0111222" }), b = await customer("John B", { email: "john.b@example.com" });
    const r = await request({ customerId: a, customerName: "John A", phone: "+44 7000 111222" });
    expect(await changeRequestCustomer(r, {}, fd({ customerId: b, deleteOld: "1" }))).toMatchObject({ ok: true });
    expect((await q("SELECT customer_name, phone, email FROM app.request WHERE id = $1", [r]))[0]).toEqual({ customer_name: "John B", phone: "+44 7000 111222", email: "john.b@example.com" });
    expect((await q("SELECT phone FROM app.customer WHERE id = $1", [b]))[0].phone).toBe("+44 7000 111222");
    expect(await q("SELECT 1 FROM app.customer WHERE id = $1", [a])).toEqual([]);
  });

  it("booking đã bàn giao cho sales khác: sales cũ không đổi được khách, link mở về hồ sơ request; điều hành được báo khi đổi khách", async () => {
    const x = await customer("Hand Over", { phone: "+61 400 700 001", phoneKey: "0700001" }), y = await customer("Other Person", { email: "other.person@x.com" });
    const mine = await request({ customerId: x, customerName: "Hand Over" });
    await request({ customerId: y }); // sales cũ thấy cả hai khách
    const b = await booking(mine, { salesId: sales2.id, customerName: "Hand Over", phone: "+61 400 700 001", opsStatus: "IN_PROGRESS", opsOwnerId: manager.id });
    S.user = sales;
    expect((await changeRequestCustomer(mine, {}, fd({ customerId: y }))).error).toBeTruthy();
    expect((await lookupCustomer("+61 400 700 001", ""))!.trips[0].href).toBe(`/requests/${mine}`);
    // Người đang phụ trách booking đổi được, dù request gốc đứng tên sales cũ (chọn trong số khách mình thấy)
    await request({ customerId: y, salesId: sales2.id });
    S.user = sales2;
    expect(await changeRequestCustomer(mine, {}, fd({ customerId: y }))).toEqual({ ok: true, notice: undefined, noticeHref: undefined });
    expect((await q("SELECT customer_name, phone, email FROM app.booking WHERE id = $1", [b]))[0]).toEqual({ customer_name: "Other Person", phone: "+61 400 700 001", email: "other.person@x.com" });
    // SĐT vẫn là của hồ sơ Hand Over, không chép sang hồ sơ kia
    expect((await q("SELECT phone FROM app.customer WHERE id = $1", [y]))[0].phone).toBeNull();
    expect((await q("SELECT 1 FROM app.notification WHERE booking_id = $1 AND user_id = $2 AND text LIKE '%Hand Over → Other Person'", [b, manager.id])).length).toBe(1);
    S.user = manager;
  });

  it("sửa hồ sơ: SĐT của khách khác thì không lưu; chuyến ghi đúng số cũ đổi theo; sales không sửa khách của người khác", async () => {
    const a = await customer("Edit A", { phone: "0911 222 333", phoneKey: "1222333" }), b = await customer("Edit B", { phone: "0911 222 444", phoneKey: "1222444" });
    const r = await request({ customerId: a, phone: "0911 222 333", salesId: sales.id });
    expect((await updateCustomer(a, {}, fd({ name: "Edit A", phone: "+84 911 222 444" }))).fieldErrors?.phone).toContain("Edit B");
    expect(await updateCustomer(a, {}, fd({ name: "Edit A", phone: "0911 222 555", note: "Dị ứng tôm" }))).toEqual({ ok: true });
    expect((await q("SELECT phone FROM app.request WHERE id = $1", [r]))[0].phone).toBe("0911 222 555");
    expect((await q("SELECT note, phone_key FROM app.customer WHERE id = $1", [a]))[0]).toEqual({ note: "Dị ứng tôm", phone_key: "1222555" });
    S.user = sales2;
    expect((await updateCustomer(a, {}, fd({ name: "X Y" }))).error).toBeTruthy();
    expect((await mergeCustomers(a, {}, fd({ customerId: b }))).error).toBeTruthy();
    expect((await deleteCustomer(b)).error).toBeTruthy();
    S.user = manager;
    expect((await deleteCustomer(a)).error).toContain("còn chuyến");
    expect(await deleteCustomer(b)).toEqual({ ok: true });
  });

  it("gộp hồ sơ: chuyến chuyển hết, ô chọn theo người gộp, SĐT không dùng vào ghi chú, nhật ký đủ để hoàn tác", async () => {
    const a = await customer("Merge A", { phone: "0911 333 001", phoneKey: "1333001", note: "ăn chay" }), b = await customer("Merge B", { phone: "0911 333 002", phoneKey: "1333002", email: "mb@example.com" });
    const r = await request({ customerId: b });
    expect(await mergeCustomers(a, {}, fd({ customerId: b, "pick.phone": "drop" }))).toEqual({ ok: true });
    expect((await q("SELECT name, phone, phone_key, email, note FROM app.customer WHERE id = $1", [a]))[0]).toEqual({
      name: "Merge A", phone: "0911 333 002", phone_key: "1333002", email: "mb@example.com", note: "ăn chay\nSĐT khác: 0911 333 001",
    });
    expect((await q("SELECT customer_id FROM app.request WHERE id = $1", [r]))[0].customer_id).toBe(a);
    const [log] = await q<{ detail: { merged: { id: string; phone: string }; requests: string[] } }>("SELECT detail FROM app.audit_log WHERE entity = 'customer' AND entity_id = $1 AND action = 'merge'", [a]);
    expect(log.detail).toMatchObject({ merged: { id: b, phone: "0911 333 002" }, requests: [r] });
    expect((await mergeCustomers(a, {}, fd({ customerId: b }))).error).toBeTruthy();
  });
});

describe("trùng khách khi tạo request", () => {
  it("báo ai đang theo (không lộ hồ sơ của sales khác), tạo thì Sales Manager nhận thông báo", async () => {
    const cus = await customer("Mr. Shared Fox", { phone: "+61 400 999 888", phoneKey: "0999888" });
    await request({ customerId: cus, salesId: sales2.id, status: "QUOTED" });
    S.user = sales;
    const m = await lookupCustomer("0400 999 888", "");
    expect(m).toMatchObject({ name: "Mr. Shared Fox", requests: 1, bookings: 0, trips: [{ open: true, mine: false, sales: sales2.name, linkable: false }] });
    expect([m?.option, m?.trips[0].href]).toEqual([undefined, undefined]);
    // Tên khác hẳn → phải chọn; "Khách mới" cũng phải xác nhận
    expect(await createRequest({}, fd({ customerName: "Anna Lee", phone: "0400 999 888" }))).toMatchObject({ fieldErrors: { customerId: expect.stringContaining("Mr. Shared Fox") } });
    expect(await createRequest({}, fd({ customerName: "Mr. Shared Fox", phone: "0400 999 888", newCustomer: "1" }))).toMatchObject({ fieldErrors: { customerId: expect.any(String) } });
    expect(await q("SELECT 1 FROM app.request WHERE customer_name = 'Anna Lee'")).toEqual([]);
    expect(await settle(createRequest({}, fd({ customerName: "Shared Fox", phone: "0400 999 888" })))).toHaveProperty("redirected");
    expect(await q("SELECT 1 FROM app.request WHERE customer_id = $1", [cus])).toHaveLength(2);
    expect((await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 AND text LIKE '%Shared Fox%'", [manager.id]))[0].text).toContain(sales2.name);
    // Xác nhận vẫn tạo khách mới → hồ sơ riêng
    await settle(createRequest({}, fd({ customerName: "Anna Lee", phone: "0400 999 888", newCustomer: "1", customerConfirmed: "1" })));
    expect(await q("SELECT 1 FROM app.customer WHERE name = 'Anna Lee'")).toHaveLength(1);
    S.user = manager;
  });
});

describe("trang Pancake", () => {
  it("gỡ trang đã có hội thoại → ngừng dùng, chat còn nguyên; trang trống thì xoá hẳn", async () => {
    S.user = admin;
    const used = await insert("integration_channel", { pageId: "p-used", name: "Cũ", tokenEnc: "x", webhookSecretHash: "h" }), empty = await insert("integration_channel", { pageId: "p-empty", name: "Trống" });
    await insert("chat_conversation", { channelId: used, externalId: "u1" });
    expect(await removeChannel(used)).toEqual({ ok: true, retired: true });
    expect(await removeChannel(empty)).toEqual({ ok: true, retired: false });
    expect(await q("SELECT active, token_enc, webhook_secret_hash FROM app.integration_channel WHERE page_id IN ('p-used', 'p-empty')")).toEqual([{ active: false, token_enc: null, webhook_secret_hash: null }]);
    expect(await q("SELECT 1 FROM app.chat_conversation WHERE channel_id = $1", [used])).toHaveLength(1);
    S.user = manager;
  });

  it("webhook im lặng: báo ở danh sách, cron báo Quản trị 1 lần; mở trang thì hỏi API bù tin bị lỡ", async () => {
    const c = await say("lost1", "before", { at: ago(80) });
    await setChatIgnored(c, true, "IDLE");
    await q("UPDATE app.chat_conversation SET handled_at = $2::timestamptz, snippet = NULL WHERE id = $1", [c, ago(79)]);
    await q("UPDATE app.integration_channel SET token_enc = 'x', webhook_secret_hash = 'h', last_event_at = now() - interval '3 days' WHERE id = $1", [ch]);
    expect((await channelHealth()).find((x) => x.id === ch)?.silent).toBe(true);
    await runDailyJobs();
    await runDailyJobs();
    expect(await notices(admin.id, "/admin/integrations")).toHaveLength(1);
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      urls.push(u);
      const t = (h: number) => ago(h).replace("Z", "");
      const from = { id: "u-lost1", name: "Guest lost1" };
      if (!u.includes("/messages")) return new Response(JSON.stringify({ conversations: [{ id: "lost1", type: "INBOX", from, updated_at: t(3), snippet: "missed" }, { id: "lost2", type: "INBOX", from: { id: "u2", name: "Brand New" }, updated_at: t(2) }] }));
      return new Response(JSON.stringify({ messages: u.includes("lost1") ? [{ id: "mm1", message: "missed", inserted_at: t(3), from }] : [{ id: "mm2", message: "new guest", inserted_at: t(2), from: { id: "u2", name: "Brand New" } }] }));
    });
    expect(await catchUpChats()).toBe(2);
    expect(await catchUpChats()).toBe(0); // 15 phút 1 lần
    vi.unstubAllGlobals();
    expect(urls).toHaveLength(3);
    expect((await one(c)).status).toBe("NEW");
    expect((await listChatLeads({ q: "Brand New" }))[0]).toMatchObject({ status: "NEW", customerMessageCount: 1 });
  });

  it("dọn sự kiện webhook cũ, giữ sự kiện lỗi lâu hơn", async () => {
    const ev = async (k: string, days: number, v: Record<string, unknown> = {}) => { const id = await insert("chat_event", { channelId: ch, eventType: "x", dedupeKey: k, payload: {}, processedAt: new Date(), ...v }); await q("UPDATE app.chat_event SET received_at = now() - $2::int * interval '1 day' WHERE id = $1", [id, days]); };
    await ev("old-ok", 40); await ev("old-err", 40, { error: "boom" }); await ev("old-old", 100, { error: "boom" }); await ev("old-5", 5); await ev("new-ok", 0);
    await runDailyJobs();
    expect((await q("SELECT dedupe_key AS k FROM app.chat_event WHERE dedupe_key ~ '^(old|new)-' ORDER BY 1")).map((x) => x.k)).toEqual(["new-ok", "old-err"]);
  });

  it("sales chưa ghép nhân viên Pancake → báo Quản trị đúng 1 lần", async () => {
    await q("DELETE FROM app.notification WHERE link = '/admin/integrations'");
    await q("UPDATE app.pancake_staff SET user_id = NULL WHERE user_id = $1", [sales2.id]);
    S.user = sales2;
    expect(await hasPancakeStaff(sales2.id)).toBe(false);
    await askPancakeMapping();
    await askPancakeMapping();
    expect(await notices(admin.id, "/admin/integrations")).toHaveLength(1);
    S.user = manager;
  });

  it("bỏ qua nhiều hội thoại một lượt; hoàn tác", async () => {
    const ids = [await say("many1", "a"), await say("many2", "b")];
    const before = (await countChatLeads()).IGNORED;
    expect(await setChatIgnored(ids, true, "SPAM")).toEqual({ ok: true, count: 2 });
    expect((await countChatLeads()).IGNORED).toBe(before + 2);
    await setChatIgnored(ids, false);
    expect((await one(ids[0])).status).toBe("NEW");
  });
});

describe("danh sách thẳng như Pancake", () => {
  it("một danh sách, tin mới nhất trước (cả tin của trang); Rác không hiện; số ở tab theo bộ lọc", async () => {
    S.user = manager;
    const t0 = await chatTabCounts();
    const old = await say("wq1", "a", { at: ago(50) }), urgent = await say("wq2", "b", { at: ago(21) }), fresh = await say("wq3", "c", { at: ago(0.02) });
    const cmt = await say("wq5", "how much", { at: ago(3), conv: { type: "COMMENT" } }), spam = await say("wq7", "buy", { at: ago(1) });
    await setChatIgnored(spam, true, "SPAM");
    const order = async () => (await listChatLeads({ status: "ALL", noSpam: true, limit: 500 })).map((l) => l.id).filter((id) => [old, urgent, fresh, cmt, spam].includes(id));
    expect(await order()).toEqual([fresh, cmt, urgent, old]);
    await say("wq1", "trả lời", { from: staff });
    expect((await order())[0]).toBe(old);
    const t1 = await chatTabCounts();
    expect([t1.ALL - t0.ALL, t1.WAIT - t0.WAIT, t1.IGNORED - t0.IGNORED]).toEqual([4, 3, 1]);
    const soon = (await listChatLeads({ status: "ALL", urgent: true, limit: 500 })).map((l) => l.id);
    expect(soon.filter((id) => [old, urgent, fresh, cmt].includes(id))).toEqual([urgent]);
    expect((await chatTabCounts({ urgent: true })).ALL).toBe(soon.length);
    await q("UPDATE app.chat_conversation SET phone = '+1 555 0100', ad_id = 'ad-9' WHERE id = $1", [fresh]);
    expect((await listChatLeads({ status: "WAIT", contact: true, fromAd: true, unassigned: true })).map((l) => l.id)).toContain(fresh);
  });

  it("Đã trả lời → hết ở tab Chờ trả lời; hoàn tác thì chờ lại; đã có tin trả lời mới thì không", async () => {
    S.user = manager;
    const c = await say("wq6", "hi", { at: ago(3) });
    await markChatAnswered(c);
    expect((await listChatLeads({ status: "WAIT", limit: 500 })).some((l) => l.id === c)).toBe(false);
    expect((await undoChatAnswered(c)).ok).toBe(true);
    expect((await listChatLeads({ id: c }))[0].awaiting).toBe(true);
    await markChatAnswered(c);
    await q("UPDATE app.chat_conversation SET last_reply_at = now() + interval '1 second' WHERE id = $1", [c]);
    expect((await undoChatAnswered(c)).error).toBeTruthy();
  });
});

describe("hoàn tác tạo request", () => {
  const make = (c: string, name: string, v: Record<string, unknown> = {}) => createLeadFromChat(c, {}, fd({ customerName: name, salesId: sales.id, ...v }));
  it("xoá request, khách mới, thông báo; hội thoại về như cũ", async () => {
    S.user = manager;
    const c = await say("un1", "hello", { at: ago(5) });
    const r = await make(c, "Undo One");
    expect(r.undoable).toBe(true);
    expect(await one(c)).toMatchObject({ status: "LEAD", request_id: r.requestId });
    expect(await undoCreateLead(r.requestId!)).toEqual({ ok: true });
    expect(await one(c)).toEqual({ status: "NEW", request_id: null });
    expect(await q("SELECT 1 FROM app.request WHERE id = $1", [r.requestId])).toHaveLength(0);
    expect(await q("SELECT 1 FROM app.customer WHERE name = 'Undo One'")).toHaveLength(0);
    expect(await q("SELECT 1 FROM app.notification WHERE request_id = $1", [r.requestId])).toHaveLength(0);
    expect((await make(c, "Undo One")).ok).toBe(true);
  });
  it("khách quay lại → gắn lại chuyến cũ, xem được cả hội thoại; khách có sẵn không bị xoá", async () => {
    S.user = manager;
    const cus = await customer("Undo Two", { phone: "+1 555 0177", phoneKey: "15550177" });
    const old = await request({ customerName: "Undo Two", customerId: cus });
    const c = await say("un2", "hi", { at: ago(100) });
    await linkChatToRequest(c, old);
    await q("UPDATE app.request SET status = 'LOST' WHERE id = $1", [old]);
    await say("un2", "back again");
    expect(await one(c)).toEqual({ status: "NEW", request_id: old });
    const r = await make(c, "Undo Two", { customerId: cus });
    expect(await undoCreateLead(r.requestId!)).toEqual({ ok: true });
    expect(await one(c)).toEqual({ status: "NEW", request_id: old });
    expect(await q("SELECT request_id, until FROM app.chat_conversation_request WHERE conversation_id = $1", [c])).toEqual([{ request_id: old, until: null }]);
    expect(await q("SELECT 1 FROM app.customer WHERE id = $1", [cus])).toHaveLength(1);
  });
  it("không hoàn tác khi đã có việc trên request, người khác tạo, hoặc quá 10 phút", async () => {
    S.user = manager;
    const a = (await make(await say("un3", "hi"), "Undo Three", { note: "đã gọi" })).requestId!;
    expect((await undoCreateLead(a)).error).toBeTruthy();
    const b = (await make(await say("un4", "hi"), "Undo Four")).requestId!;
    S.user = admin;
    expect((await undoCreateLead(b)).error).toBeTruthy();
    S.user = manager;
    await q("UPDATE app.audit_log SET created_at = now() - interval '11 minutes' WHERE entity_id = $1", [b]);
    expect((await undoCreateLead(b)).error).toBeTruthy();
    expect(await q("SELECT 1 FROM app.request WHERE id = ANY($1::uuid[])", [[a, b]])).toHaveLength(2);
  });
});

describe("gắn tag qua Pancake", () => {
  const tagsOf = async (id: string) => (await q<{ tag_ids: number[] | null }>("SELECT tag_ids FROM app.chat_conversation WHERE id = $1", [id]))[0].tag_ids;
  /** Pancake giả: giữ danh sách tag, trả danh sách sau khi đổi */
  const pancake = (start: number[], failOn?: string) => {
    let now = [...start];
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
      const b = JSON.parse(init.body) as { action: string; tag_id: string };
      calls.push(`${b.action} ${b.tag_id}`);
      expect(String(url)).toMatch(/\/v1\/pages\/p-lead\/conversations\/tg\d\/tags\?page_access_token=TOK$/);
      if (failOn === b.action) return new Response(JSON.stringify({ success: false, message: "no TOK" }));
      now = b.action === "add" ? [...now, Number(b.tag_id)] : now.filter((x) => x !== Number(b.tag_id));
      return new Response(JSON.stringify({ success: true, data: now }));
    }));
    return calls;
  };
  const setup = async (ext: string, ids: number[]) => {
    S.user = manager;
    await q("INSERT INTO app.pancake_tag (channel_id, id, text) VALUES ($1, 5, 'FO3'), ($1, 6, 'FO5'), ($1, 3, 'Đã gửi báo giá'), ($1, 17, 'B2B'), ($1, 16, 'Group Đoàn') ON CONFLICT DO NOTHING", [ch]);
    const c = await say(ext, "hi");
    await q("UPDATE app.chat_conversation SET tag_ids = $2::jsonb WHERE id = $1", [c, JSON.stringify(ids)]);
    return c;
  };

  it("đổi mốc follow-up: gắn FO5 rồi gỡ FO3, giữ tag nhóm khác; hoàn tác trả về như cũ; nhãn gắn được nhiều", async () => {
    const c = await setup("tg1", [3, 5]);
    const calls = pancake([3, 5]);
    const r = await setChatTag(c, 6, true);
    expect(r).toEqual({ error: undefined, tagIds: [3, 6], added: [6], removed: [5] });
    expect(calls).toEqual(["add 6", "remove 5"]);
    expect(await tagsOf(c)).toEqual([3, 6]);
    await restoreChatTags(c, r.removed!, r.added!);
    expect((await tagsOf(c))!.sort()).toEqual([3, 5]);
    await setChatTag(c, 17, true);
    await setChatTag(c, 16, true);
    expect((await tagsOf(c))!.sort((a, b) => a - b)).toEqual([3, 5, 16, 17]);
    expect((await listChatLeads({ tags: ["FO3", "FO5"] })).map((l) => l.id)).toContain(c);
    expect((await listChatLeads({ tags: ["FO5"] })).map((l) => l.id)).not.toContain(c);
    expect((await listChatLeads({ untagged: true, limit: 500 })).map((l) => l.id)).not.toContain(c);
    const { tags } = await chatTagTotals();
    expect([tags.FO3, tags.B2B]).toEqual([(await listChatLeads({ tags: ["FO3"], limit: 500 })).length, 1]);
  });
  it("gỡ tag cũ bị từ chối → báo lỗi, ghi đúng tag đang có trên Pancake, không lộ token", async () => {
    const c = await setup("tg2", [5]);
    pancake([5], "remove");
    const r = await setChatTag(c, 6, true);
    expect(r).toMatchObject({ tagIds: [5, 6], added: [6], removed: [] });
    expect(r.error).toContain("Pancake từ chối");
    expect(r.error).not.toContain("TOK");
    expect(await tagsOf(c)).toEqual([5, 6]);
  });
  it("sales khác, tag lạ → không gọi Pancake", async () => {
    const c = await setup("tg3", []);
    const calls = pancake([]);
    S.user = sales2;
    expect((await setChatTag(c, 6, true)).error).toBeTruthy();
    S.user = manager;
    expect((await restoreChatTags(c, [999], [])).error).toBeTruthy();
    expect(calls).toEqual([]);
    vi.unstubAllGlobals();
  });
});
