import { beforeAll, describe, expect, it, vi } from "vitest";

/** Kênh bán + đối tác đi suốt request → báo giá → booking → hồ sơ đại lý (db/0211) — chạy trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, forbidWhileImpersonating: async () => undefined, actingUserId: () => undefined }));
import { updateBooking } from "@/app/actions/bookings";
import { createAgency, deleteCustomer, mergeCustomers, updateCustomer } from "@/app/actions/customers";
import { createQuote } from "@/app/actions/quotes";
import { convertToBooking, createDirectBooking, createRequest, linkRequestBooking, updateRequest } from "@/app/actions/requests";
import { canSeeCustomer, tripsOfProfile } from "@/lib/data/customers";
import { computeView, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const settle = async (p: Promise<unknown>) => p.catch((e) => { if (String(e?.digest).startsWith("NEXT_REDIRECT")) return { to: String(e.digest).split(";")[2] }; throw e; }) as Promise<{ to?: string; fieldErrors?: Record<string, string>; error?: string }>;
const idOf = (r: { to?: string }) => /([0-9a-f-]{36})/.exec(r.to ?? "")![1];
const today = todayISO(), start = addDays(today, 40);
const req = async (id: string) => (await db()).requests.find((r) => r.id === id)!;
const book = async (id: string) => (await db()).bookings.find((b) => b.id === id)!;
const PRICE = { adults: 2, children: 0, landTourVN: 1000, landTourIntl: 0, airfare: 0, currency: "USD", fxRate: 25000, closedAt: today, startDate: start, endDate: addDays(start, 3) };
let admin: User, sales: User, lotus = "", bamboo = "";

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!;
  sales = d.users.find((u) => u.role === "SALES" && u.active && (u.teams ?? []).includes("SALES"))!;
  [bamboo, lotus] = ["Bamboo", "Lotus"].map((n) => d.customers.find((c) => c.agency && c.name.startsWith(n))!.id);
  S.user = admin;
}, 120_000);

describe("kênh bán", () => {
  let rid = "", bid = "";
  it("tạo request B2B kèm đại lý; hồ sơ khách thường không chọn làm đối tác được", async () => {
    const guest = (await db()).customers.find((c) => !c.agency)!.id;
    expect((await settle(createRequest({}, fd({ customerName: "Ms. Kênh Một", channel: "B2B", partnerId: guest })))).fieldErrors).toHaveProperty("partnerId");
    rid = idOf(await settle(createRequest({}, fd({ customerName: "Ms. Kênh Một", channel: "B2B", partnerId: bamboo, salesId: sales.id, pax: 2, days: 4, travelStart: start }))));
    expect(await req(rid)).toMatchObject({ channel: "B2B", partnerId: bamboo });
    const bySource = idOf(await settle(createRequest({}, fd({ customerName: "Ms. Theo Nguồn", source: "B2B" }))));
    expect((await req(bySource)).channel).toBe("B2B");
  });
  it("báo giá mới lấy % lãi chuẩn của kênh", async () => {
    await settle(createQuote({ requestId: rid }) as Promise<unknown>);
    expect((await db()).quotes.find((x) => x.requestId === rid)).toMatchObject({ marginLand: 11.11 });
    const b2c = idOf(await settle(createRequest({}, fd({ customerName: "Ms. Khách Lẻ", salesId: sales.id, pax: 2, days: 4 }))));
    await settle(createQuote({ requestId: b2c }) as Promise<unknown>);
    expect((await db()).quotes.find((x) => x.requestId === b2c)).toMatchObject({ marginLand: 17 });
  });
  it("chốt booking mang theo kênh; ngưỡng margin thấp theo kênh; sửa bên nào hai bên cùng đổi", async () => {
    bid = idOf(await settle(convertToBooking(rid, {}, fd({ ...PRICE, code: "KENH-01", customerName: "Ms. Kênh Một" }))));
    expect(await book(bid)).toMatchObject({ channel: "B2B", partnerId: bamboo });
    expect(computeView(await db(), await book(bid), today).finance.minMargin).toBe(9.9);
    const form = { ...PRICE, code: "KENH-01", customerName: "Ms. Kênh Một" };
    // Không gửi ô kênh (kết nối AI) → giữ
    expect(await updateBooking(bid, {}, fd(form))).toMatchObject({ ok: true });
    expect(await book(bid)).toMatchObject({ channel: "B2B", partnerId: bamboo });
    expect(await updateBooking(bid, {}, fd({ ...form, channel: "B2B", partnerId: lotus }))).toMatchObject({ ok: true });
    expect([(await book(bid)).partnerId, (await req(rid)).partnerId]).toEqual([lotus, lotus]);
    // Form request mở lúc đang B2B, đổi sang OTA → bỏ đối tác ở cả hai
    const was = { customerName: "Ms. Kênh Một", channel: "B2B", partnerId: lotus };
    expect(await updateRequest(rid, {}, fd({ customerName: "Ms. Kênh Một", channel: "OTA", was: JSON.stringify(was) }))).toMatchObject({ ok: true });
    for (const x of [await book(bid), await req(rid)]) expect([x.channel, x.partnerId]).toEqual(["OTA", undefined]);
    expect(await updateBooking(bid, {}, fd({ ...form, channel: "B2B", partnerId: bamboo }))).toMatchObject({ ok: true });
  });
  it("booking tạo thẳng và booking nối request cũng mang kênh", async () => {
    const id = idOf(await settle(createDirectBooking({}, fd({ ...PRICE, code: "KENH-02", customerName: "Mr. Đặt Thẳng", source: "Email", salesId: sales.id, channel: "B2B", partnerId: bamboo }))));
    expect(await book(id)).toMatchObject({ channel: "B2B", partnerId: bamboo });
    const free = idOf(await settle(createRequest({}, fd({ customerName: "Mr. Nối", salesId: sales.id }))));
    await q("UPDATE app.request SET booking_id = NULL, status = 'QUOTED' WHERE booking_id = $1", [id]);
    await q("UPDATE app.booking SET request_id = NULL WHERE id = $1", [id]);
    expect(await linkRequestBooking(free, id)).toEqual({ ok: true });
    expect(await req(free)).toMatchObject({ channel: "B2B", partnerId: bamboo });
  });
  it("DB tự bỏ đối tác khi không phải B2B, chặn kênh lạ", async () => {
    await q("UPDATE app.request SET channel = 'B2C' WHERE id = $1", [rid]);
    expect((await q<{ p: string | null }>("SELECT partner_id AS p FROM app.request WHERE id = $1", [rid]))[0].p).toBeNull();
    await expect(q("UPDATE app.request SET channel = 'ABC' WHERE id = $1", [rid])).rejects.toThrow(/request_channel_check/);
    await q("UPDATE app.request SET channel = 'B2B', partner_id = $2 WHERE id = $1", [rid, bamboo]);
  });
});

describe("hồ sơ đại lý", () => {
  it("thêm đại lý, chặn trùng tên; mọi sales mở được hồ sơ", async () => {
    expect((await createAgency({}, fd({ name: "bamboo trips agency (mẫu)" }))).fieldErrors).toHaveProperty("name");
    expect(await createAgency({}, fd({ name: "Sen Vàng Travel" }))).toMatchObject({ ok: true });
    const d = await db(), c = d.customers.find((x) => x.name === "Sen Vàng Travel")!;
    expect(c.agency).toBe(true);
    expect(canSeeCustomer(sales, c.id, d)).toBe(true);
    expect(await deleteCustomer(c.id)).toEqual({ ok: true });
  });
  it("hồ sơ hiện mọi chuyến họ gửi; còn chuyến thì không đổi loại, không xoá được; gộp thì chuyến theo sang", async () => {
    let d = await db();
    const of = (id: string) => tripsOfProfile(d, d.customers.find((c) => c.id === id)!);
    const n = of(bamboo).length, m = of(lotus).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(new Set(of(bamboo).map((t) => t.b?.id ?? t.r!.id)).size).toBe(n);
    const name = d.customers.find((c) => c.id === bamboo)!.name;
    expect((await updateCustomer(bamboo, {}, fd({ name, agency: "0" }))).fieldErrors).toHaveProperty("agency");
    expect(await updateCustomer(bamboo, {}, fd({ name, note: "Hợp tác 2026" }))).toMatchObject({ ok: true });
    expect((await db()).customers.find((c) => c.id === bamboo)).toMatchObject({ agency: true, note: "Hợp tác 2026" });
    expect(await deleteCustomer(bamboo)).toHaveProperty("error");
    expect(await mergeCustomers(lotus, {}, fd({ customerId: bamboo }))).toMatchObject({ ok: true });
    d = await db();
    expect(of(lotus)).toHaveLength(n + m);
    expect(d.bookings.some((b) => b.partnerId === bamboo)).toBe(false);
  });
});
