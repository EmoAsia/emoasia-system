import { beforeAll, describe, expect, it, vi } from "vitest";

/** Request đổi ngày đến / số khách → RV mới tính lại; khách đồng ý → tạo booking thẳng từ RV đã gửi */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { createQuoteFrom, previewQuoteSource, sendQuote } from "@/app/actions/quotes";
import { convertToBooking } from "@/app/actions/requests";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { QuoteSource } from "@/lib/domain/quote-source";
import { quotesForBooking } from "@/lib/quote-booking";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

vi.setConfig({ testTimeout: 40_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
let admin = "", req = "", rv1 = "";
const redirected = async (fn: () => Promise<unknown>) => {
  try { return await actAs(admin, fn); } catch (e) { if (!String(e).includes("REDIRECT")) throw e; return undefined; }
};
const quotes = async () => (await db()).quotes.filter((x) => x.requestId === req && !x.bookingId).sort((a, b) => a.revision - b.revision);
const create = async (source: QuoteSource) => { expect(await redirected(() => createQuoteFrom({ requestId: req }, source))).toBeUndefined(); return (await quotes()).at(-1)!; };

beforeAll(async () => {
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
  const d = await dbq();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  const src = d.quotes.find((x) => x.requestId && !x.bookingId && d.quoteLines.some((l) => l.quoteId === x.id && l.productId && l.category === "HOTEL"))!;
  req = d.requests.find((r) => !r.bookingId && r.salesId && !d.quotes.some((x) => x.requestId === r.id))!.id;
  await q("UPDATE app.request SET pax = 2, travel_start = '2027-03-10', days = NULL, status = 'CONTACTED' WHERE id = $1", [req]);
  rv1 = (await create({ kind: "other", id: src.id })).id;
  await q("UPDATE app.quote SET title = 'Giữ tên này', intro_en = 'Dear guest', pax_tiers = '[{\"pax\":4,\"price\":1,\"auto\":true}]' WHERE id = $1", [rv1]);
}, 120_000);

describe("RV mới từ revision trước", () => {
  it("request không đổi: chép nguyên, không hỏi gì", async () => {
    const p = await actAs(admin, () => previewQuoteSource({ requestId: req }, { kind: "rev", id: rv1 }));
    expect("trip" in p && p.trip).toBeFalsy();
  });
  it("request đổi 5 khách, ngày khác: tính lại theo chuyến hiện tại, giữ nội dung; chọn Giữ như RV1 thì chép nguyên", async () => {
    await q("UPDATE app.request SET pax = 5, travel_start = '2027-07-20' WHERE id = $1", [req]);
    const p = await actAs(admin, () => previewQuoteSource({ requestId: req }, { kind: "rev", id: rv1 }));
    if ("error" in p) throw new Error(p.error);
    expect(p.trip).toMatchObject({ now: "20/07/2027 · 5 khách", old: "10/03/2027 · 2 khách" });
    const old = (await quotes())[0];
    const x = await create({ kind: "rev", id: rv1 });
    expect(x).toMatchObject({ startDate: "2027-07-20", adults: 5, children: 0, rooms: 3, title: "Giữ tên này", introEn: "Dear guest" });
    expect(p.trip!.nowPrice).toBe(`USD ${x.pricePerPaxUsd.toLocaleString("en-US")} / khách`);
    expect(x.paxTiers?.[0]).toMatchObject({ pax: 4, auto: true });
    expect(x.paxTiers![0].price).toBeGreaterThan(1);
    const d = await dbq();
    const perGuest = (id: string) => d.quoteLines.filter((l) => l.quoteId === id && l.category === "HOTEL" && l.unit === "ROOM_NIGHT").map((l) => l.quantity);
    expect(perGuest(x.id)).not.toEqual(perGuest(rv1));
    const keep = await create({ kind: "rev", id: rv1, keepTrip: true });
    expect(keep).toMatchObject({ startDate: old.startDate, adults: 2, rooms: old.rooms, pricePerPaxUsd: old.pricePerPaxUsd });
  });
});

describe("tạo booking từ RV đã gửi", () => {
  const form = (code: string, quoteId: string) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ code, customerName: "Mr. Direct", startDate: "2027-07-20", endDate: "2027-07-24", closedAt: "2026-12-20", adults: "5", children: "0", landTourVN: "1500", landTourIntl: "0", airfare: "0", currency: "USD", fxRate: "26000", quoteId })) f.set(k, v);
    return f;
  };
  it("bản nháp không dùng được; bản đã gửi tự thành khách chốt, booking có chương trình + dịch vụ + lời nhắn của khách", async () => {
    const list = await quotes();
    const [a, b, c] = list; // RV1 (nháp), RV2, RV3
    expect(await actAs(admin, () => convertToBooking(req, {}, form("DRAFT-NO", c.id)))).toMatchObject({ error: expect.stringContaining("bản nháp") });
    await q("UPDATE app.quote SET status = 'ACCEPTED' WHERE id = $1", [a.id]);
    expect(await actAs(admin, () => sendQuote(b.id))).toEqual({ ok: true });
    await q("UPDATE app.quote SET customer_confirm_note = 'Vegetarian meals, twin beds' WHERE id = $1", [b.id]);
    // Bản khách chốt đứng đầu, rồi bản gửi mới nhất; bản nháp không có trong danh sách
    expect(quotesForBooking(await dbq(), req, "2026-12-20").map((x) => x.revision)).toEqual([a.revision, b.revision]);
    expect(await redirected(() => convertToBooking(req, {}, form("FROM-SENT-1", b.id)))).toBeUndefined();
    const d = await db();
    const bk = d.bookings.find((x) => x.requestId === req)!;
    const st = new Map(d.quotes.map((x) => [x.id, x.status]));
    expect([st.get(b.id), st.get(a.id)]).toEqual(["ACCEPTED", "DECLINED"]);
    expect(d.quotes.find((x) => x.id === bk.acceptedQuoteId)).toMatchObject({ bookingId: bk.id, status: "ACCEPTED" });
    expect(d.services.filter((x) => x.bookingId === bk.id).length).toBeGreaterThan(0);
    expect(bk.otherNotes).toContain("Vegetarian meals, twin beds");
  });
});
