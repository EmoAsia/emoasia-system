import { beforeAll, describe, expect, it, vi } from "vitest";

/** Quyền và khoá ở server: chat Pancake theo người được gán, giá bán tour đã hoàn tất, link công khai, tài khoản ngân hàng NCC */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import GuideSheetPage from "@/app/g/[token]/page";
import VoucherPage from "@/app/v/[token]/page";
import * as C from "@/app/actions/chat-link";
import { advanceGuide, settleGuide } from "@/app/actions/guide-settle";
import { supplierRespond } from "@/app/actions/ops";
import { createBookingLink, revokeBookingLink } from "@/app/actions/ops-docs";
import { quickPayContext } from "@/app/actions/quick";
import { pushQuoteToOps, resolvePriceDrift, setMainQuote } from "@/app/actions/quotes";
import { createRequest } from "@/app/actions/requests";
import { saveBank, saveContract, verifyBank } from "@/app/actions/suppliers";
import { getBooking, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

vi.setConfig({ testTimeout: 30_000 });
const T = todayISO();
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const U = {} as Record<"manager" | "smgr" | "sales" | "sales2" | "ops" | "acc" | "acc2" | "mkt" | "user", User>;
const as = <R,>(u: User, fn: () => Promise<R>) => actAs(u.id, fn);
let n = 0;
const booking = (o: Record<string, unknown> = {}) => insert("booking", { code: `SEC-${++n}`, customerName: "Khach", salesId: U.sales.id, opsOwnerId: U.ops.id, adults: 2, closedAt: T, startDate: addDays(T, 20), endDate: addDays(T, 24), opsStatus: "IN_PROGRESS", landTourVN: 20_000_000, currency: "VND", fxRate: 1, ...o });

beforeAll(async () => {
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
  const mk = async (role: string, teams: string[] = []) => insert("app_user", { name: `Sec ${role} ${++n}`, email: `sec${n}@example.com`, role, teams, active: true });
  const ids = { manager: await mk("MANAGER"), smgr: await mk("SALES_MANAGER", ["SALES"]), sales: await mk("SALES", ["SALES"]), sales2: await mk("SALES", ["SALES"]), ops: await mk("OPERATOR", ["OPS"]), acc: await mk("ACCOUNTANT"), acc2: await mk("ACCOUNTANT"), mkt: await mk("MARKETING"), user: await mk("USER") };
  const d = await db();
  for (const [k, id] of Object.entries(ids)) U[k as keyof typeof U] = d.users.find((u) => u.id === id)!;
}, 120_000);

describe("chat Pancake: chỉ người được gán và quản lý", () => {
  let mine = "", other = "", ch = "";
  const req = (o: Record<string, unknown> = {}) => insert("request", { customerName: "Khach chat", salesId: U.sales.id, status: "CONTACTED", receivedAt: T, legacySource: "2026", ...o });
  const free = async (id: string) => q("UPDATE app.chat_conversation SET status = 'NEW', request_id = NULL WHERE id = $1", [id]);
  beforeAll(async () => {
    ch = await insert("integration_channel", { pageId: "p-sec", name: "Trang thử" });
    await q("INSERT INTO app.pancake_staff (id, name, user_id) VALUES ('ps-1', 'PS Một', $1), ('ps-2', 'PS Hai', $2)", [U.sales.id, U.sales2.id]);
    const conv = (k: string, staff: string, phone: string) => insert("chat_conversation", { channelId: ch, externalId: k, type: "INBOX", customerName: `Chat ${k}`, phone, snippet: `noi dung ${k}`, customerMessageCount: 1, assigneeIds: JSON.stringify([staff]) });
    mine = await conv("sec-mine", "ps-1", "+44 7700 900111");
    other = await conv("sec-other", "ps-2", "+44 7700 900222");
  });

  it("ô chọn chat của form Request mới: Sales thấy hội thoại của mình, quản lý thấy hết, Marketing không thấy gì", async () => {
    const list = async (u: User) => (await as(u, () => C.searchChatsForNewRequest("Chat sec-"))).map((c) => c.id).sort();
    expect(await list(U.sales)).toEqual([mine]);
    expect(await list(U.smgr)).toEqual([mine, other].sort());
    for (const u of [U.mkt, U.ops, U.acc, U.user]) expect(await list(u)).toEqual([]);
  });

  it("trùng SĐT hội thoại của người khác: báo ai đang giữ, không lộ SĐT và nội dung, không lấy được", async () => {
    const [hit] = await as(U.sales, () => C.matchChatsByContact("07700 900222", ""));
    expect(hit).toMatchObject({ id: other, locked: true, matched: true });
    expect(hit.assignees).toHaveLength(1);
    expect(JSON.stringify(hit)).not.toMatch(/900222|noi dung/);
    for (const u of [U.sales, U.mkt]) expect(await as(u, () => C.getChatPrefill(other))).toHaveProperty("error");
    expect((await as(U.sales, () => C.getChatPrefill(mine))).prefill?.phone).toContain("900111");
    const form = { customerName: "Ms. Lay Chat", chatId: other, receivedAt: T };
    expect(await as(U.sales, () => createRequest({}, fd(form)))).toHaveProperty("error");
    expect(await q("SELECT 1 FROM app.request WHERE customer_name = 'Ms. Lay Chat'")).toEqual([]);
  });

  it("gắn vào request của mình: được khi hội thoại của mình hoặc trùng khách của request đó", async () => {
    const [r1, r2] = [await req(), await req({ phone: "+447700900222" })];
    expect((await as(U.sales, () => C.linkChat(other, r1))).error).toContain("không gán cho bạn");
    expect(await as(U.sales, () => C.linkChat(mine, r1))).toEqual({ ok: true });
    expect((await as(U.sales, () => C.searchChatsForRequest(r2, ""))).items?.map((c) => [c.id, c.matched, c.locked])).toEqual([[other, true, false], [mine, false, false]]);
    expect(await as(U.sales, () => C.linkChat(other, r2))).toEqual({ ok: true });
    await free(mine); await free(other);
    expect(await as(U.smgr, () => C.linkChat(other, r1))).toEqual({ ok: true });
  });
});

describe("tour đã hoàn tất / booking đã huỷ: không đổi giá bán, bản chính, không gửi điều hành", () => {
  it.each([["COMPLETED", { ops_status: "COMPLETED" }], ["CANCELLED", { status: "CANCELLED" }]])("%s: cả 3 đường đều chặn, số không đổi", async (_k, patch) => {
    const d = await dbq();
    const b = d.bookings.find((x) => x.acceptedQuoteId && x.status === "ACTIVE" && x.opsStatus === "IN_PROGRESS" && d.quoteLines.some((l) => l.quoteId === x.acceptedQuoteId))!;
    const sales = d.users.find((u) => u.id === b.salesId)!;
    const main = d.quotes.find((x) => x.id === b.acceptedQuoteId)!;
    const { id: _i, createdAt: _c, updatedAt: _u, shareToken: _s, sentAt: _se, ...rest } = main as unknown as Record<string, unknown>;
    const json = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v && typeof v === "object" ? JSON.stringify(v) : v]));
    const rv2 = await insert("quote", { ...json, bookingId: b.id, requestId: null, revision: 90 + n++, status: "SENT", landVnd: undefined });
    await q(`UPDATE app.booking SET ${Object.keys(patch).map((k, i) => `${k} = $${i + 2}`)} WHERE id = $1`, [b.id, ...Object.values(patch)]);
    const snap = async () => ({ b: await q("SELECT land_tour_vn, land_tour_intl, airfare, accepted_quote_id FROM app.booking WHERE id = $1", [b.id]), items: await q("SELECT id, description, date FROM app.booking_form_item WHERE booking_id = $1 ORDER BY id", [b.id]), v: await q("SELECT count(*)::int n FROM app.booking_form_version WHERE booking_id = $1", [b.id]) });
    const before = await snap();
    for (const u of [sales, U.manager]) {
      expect((await as(u, () => pushQuoteToOps(main.id, { price: true }))).error).toMatch(/hoàn tất|đã huỷ/);
      expect((await as(u, () => pushQuoteToOps(rv2, { price: true }))).error).toMatch(/hoàn tất|đã huỷ/);
      expect((await as(u, () => setMainQuote(rv2, { price: u === U.manager, services: true })) as { error?: string }).error).toMatch(/hoàn tất|đã huỷ/);
      expect((await as(u, () => resolvePriceDrift(b.id, true))).error).toMatch(/hoàn tất|đã huỷ/);
    }
    expect(await snap()).toEqual(before);
    await q("UPDATE app.booking SET status = 'ACTIVE', ops_status = 'IN_PROGRESS' WHERE id = $1", [b.id]);
    expect(await as(sales, () => resolvePriceDrift(b.id, true))).toEqual({ ok: true });
  });
});

describe("link công khai", () => {
  const html = async (page: Promise<unknown>) => JSON.stringify(await page, (k, v) => (k === "_owner" || k === "_store" ? undefined : v));
  const params = (token: string) => ({ params: Promise.resolve({ token }) });
  it("phiếu guide hết hạn 7 ngày sau ngày về, xác nhận cuối 30 ngày; trang không còn thông tin khách", async () => {
    vi.stubGlobal("React", await import("react"));
    const id = await booking({ startDate: addDays(T, -12), endDate: addDays(T, -7), phone: "+44 7700 900333" });
    await insert("traveller", { bookingId: id, name: "Traveller Sec", passportNo: "X0000001" });
    const g = (await as(U.ops, () => createBookingLink(id, "guide"))).token!, v = (await as(U.sales, () => createBookingLink(id, "voucher"))).token!;
    expect(await html(GuideSheetPage(params(g)))).toContain("X0000001");
    await q("UPDATE app.booking SET end_date = $2 WHERE id = $1", [id, addDays(T, -8)]);
    const late = await html(GuideSheetPage(params(g)));
    expect(late).toContain("Link đã hết hạn");
    expect(late).not.toMatch(/X0000001|900333|Traveller Sec/);
    expect(await html(VoucherPage(params(v)))).toContain("Traveller Sec");
    await q("UPDATE app.booking SET start_date = $2, end_date = $3 WHERE id = $1", [id, addDays(T, -40), addDays(T, -31)]);
    const old = await html(VoucherPage(params(v)));
    expect(old).toContain("This link has expired");
    expect(old).not.toContain("Traveller Sec");
  });
  it("sales tắt được link xác nhận cuối mình tạo, không tắt được phiếu guide; có nhật ký", async () => {
    const id = await booking();
    await as(U.sales, () => createBookingLink(id, "voucher")); await as(U.ops, () => createBookingLink(id, "guide"));
    expect(await as(U.sales, () => revokeBookingLink(id, "voucher"))).toEqual({ ok: true });
    expect(await as(U.sales, () => revokeBookingLink(id, "guide"))).toHaveProperty("error");
    expect(await as(U.sales2, () => createBookingLink(id, "voucher"))).toHaveProperty("error");
    expect(await getBooking(id)).toMatchObject({ guideToken: expect.any(String) });
    expect(await q("SELECT 1 FROM app.audit_log WHERE entity_id = $1 AND action = 'voucher_link_off'", [id])).toHaveLength(1);
  });
});

describe("NCC trả lời dịch vụ đã xác nhận", () => {
  it("không rút lại được qua link; bổ sung mã thì được, gửi lại y hệt không báo thêm", async () => {
    const b = await booking(), token = "abcdefghjkmnpqrstuvwxyz3";
    const rq = await insert("supplier_request", { bookingId: b, supplierName: "NCC", token, message: "m", createdById: U.ops.id });
    const sv = await insert("ops_service", { bookingId: b, category: "OTHER", description: "Vé", status: "REQUESTED", supplierRequestId: rq, unitPrice: 0, quantity: 1 });
    const say = (o: Partial<Parameters<typeof supplierRespond>[0]>) => supplierRespond({ token, serviceId: sv, reply: "CONFIRM", ...o });
    const row = async () => (await q("SELECT status, booking_ref AS ref, supplier_note AS note, confirmed_at::text AS at FROM app.ops_service WHERE id = $1", [sv]))[0];
    const news = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM app.notification WHERE booking_id = $1 AND user_id = $2 AND kind = 'SUPPLIER_REPLY' AND text IS NULL", [b, U.ops.id]))[0].n;
    expect(await say({ note: "đã giữ" })).toEqual({ ok: true });
    const first = await row();
    expect((await say({ reply: "DECLINE" })).error).toContain("đã xác nhận");
    expect((await say({ reply: "HOLD", holdUntil: T })).error).toContain("đã xác nhận");
    expect(await row()).toEqual(first);
    expect(await say({ bookingRef: "REF-1" })).toEqual({ ok: true });
    expect(await row()).toEqual({ ...first, ref: "REF-1" });
    const sent = await news();
    for (let i = 0; i < 5; i++) expect(await say({ bookingRef: "REF-1" })).toEqual({ ok: true });
    expect(await news()).toBe(sent);
  });
});

describe("tài khoản ngân hàng NCC", () => {
  it("người vừa nhập / đổi không tự xác minh, trừ Quản lý; đổi số thì mất xác minh và báo Kế toán + Quản lý", async () => {
    const sup = await insert("supplier", { name: "NCC Sec" });
    const save = (u: User, id: string | null, accountNo: string) => as(u, () => saveBank(sup, id, {}, fd({ bankName: "VCB", accountNo, accountName: "", branch: "", note: "" })));
    const bank = async () => (await q<{ id: string; no: string; v: string | null }>("SELECT id, account_no AS no, verified_by_id AS v FROM app.supplier_bank_account WHERE supplier_id = $1", [sup]))[0];
    const texts = async (u: User) => (await q<{ text: string; link: string }>("SELECT text, link FROM app.notification WHERE user_id = $1 AND kind = 'SYSTEM' AND link = $2", [u.id, `/suppliers/${sup}`])).map((x) => x.text);
    expect(await save(U.acc, null, "0001112223")).toEqual({ ok: true });
    const { id } = await bank();
    expect((await as(U.acc, () => verifyBank(sup, id, "0001112223"))).error).toContain("người khác");
    expect(await as(U.acc2, () => verifyBank(sup, id, "0001112223"))).toEqual({});
    expect(await texts(U.acc)).toEqual([]);
    expect((await texts(U.acc2)).join()).toMatch(/2223/);
    expect((await texts(U.manager)).join()).not.toContain("0001112223");
    // Sửa ghi chú: vẫn đã xác minh, không báo. Đổi số: bỏ xác minh, người đang mở trang cũ không xác minh nhầm số mới
    expect(await save(U.acc2, id, "0001112223")).toEqual({ ok: true });
    expect((await bank()).v).toBe(U.acc2.id);
    expect(await save(U.acc2, id, "0009998887")).toEqual({ ok: true });
    expect((await bank()).v).toBeNull();
    expect((await as(U.acc, () => verifyBank(sup, id, "0001112223"))).error).toContain("vừa được đổi");
    expect((await texts(U.acc)).join()).toMatch(/2223.*8887/);
    expect(await save(U.manager, id, "0005556667")).toEqual({ ok: true });
    expect(await as(U.manager, () => verifyBank(sup, id, "0005556667"))).toEqual({});
  });
  it("link hợp đồng chỉ nhận http(s)", async () => {
    const sup = await insert("supplier", { name: "NCC Link" });
    const save = (fileUrl: string) => as(U.manager, () => saveContract(sup, null, {}, fd({ code: "", title: "", fileUrl, cancellationPolicy: "", childPolicy: "", note: "", validFrom: T, validTo: addDays(T, 300) })));
    expect((await save("javascript:alert(1)")).fieldErrors).toHaveProperty("fileUrl");
    expect(await save("https://example.com/hd.pdf")).toEqual({ ok: true });
  });
});

it("tiền guide: điều hành ghi hoàn ứng thì chờ Kế toán xác nhận, chưa vào quỹ; không ai ghi quá số guide đang giữ", async () => {
  const d = await db(), b = await booking(), guide = d.resources.find((r) => r.kind === "GUIDE")!.id, accountId = d.finAccounts.find((a) => a.active)!.id;
  const back = (u: User, held: number, amount: number) => as(u, () => settleGuide(b, guide, { date: T, held, items: [], extras: [], giveBack: { amount, accountId } }));
  expect(await as(U.acc, () => advanceGuide(b, {}, fd({ resourceId: guide, amount: "5000000", accountId })))).toEqual({ ok: true });
  expect((await back(U.ops, 5_000_000, 9_000_000)).error).toContain("còn giữ");
  expect(await back(U.ops, 5_000_000, 1_000_000)).toEqual({ ok: true });
  expect((await db()).finTxns.filter((t) => t.bookingId === b && t.kind === "GUIDE_RETURN").map((t) => t.needsConfirm)).toEqual([true]);
  expect((await back(U.acc, 5_000_000, 4_500_000)).error).toContain("còn giữ"); // trừ cả khoản đang chờ
  expect(await back(U.acc, 5_000_000, 4_000_000)).toEqual({ ok: true });
});

it("Ghi tiền khách về: người không ghi được khoản nào thì không nhận danh sách quỹ", async () => {
  expect((await as(U.user, () => quickPayContext())).funds).toBeUndefined();
  expect((await as(U.acc, () => quickPayContext())).bookings.length).toBeGreaterThan(0);
});
