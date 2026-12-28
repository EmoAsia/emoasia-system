import { beforeAll, describe, expect, it, vi } from "vitest";

/** Popup Tạo báo giá */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { createQuoteFrom, findOtherQuotes, loadQuoteSources, previewQuoteSource, renameQuote } from "@/app/actions/quotes";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { QuoteSource } from "@/lib/domain/quote-source";
import { canSeeRequest } from "@/lib/rbac";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

vi.setConfig({ testTimeout: 40_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
let admin = "", target = "", srcId = "", srcReq = "";
const as = <T,>(fn: () => Promise<T>, u = admin) => actAs(u, fn);
const create = async (source: QuoteSource, u = admin) => {
  try { return await as(() => createQuoteFrom({ requestId: target }, source), u); } catch (e) { if (!String(e).includes("REDIRECT")) throw e; }
  return (await db()).quotes.filter((x) => x.requestId === target).sort((a, b) => b.revision - a.revision)[0];
};

beforeAll(async () => {
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
  const d = await dbq();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  const src = d.quotes.find((x) => x.requestId && !x.bookingId && d.quoteLines.some((l) => l.quoteId === x.id && l.productId))!;
  [srcId, srcReq] = [src.id, src.requestId!];
  target = d.requests.find((r) => r.id !== srcReq && !r.bookingId && !d.quotes.some((x) => x.requestId === r.id) && r.salesId)!.id;
  await q("UPDATE app.request SET pax = 6, travel_start = '2027-05-10', days = 4 WHERE id = $1", [target]);
  await q("UPDATE app.quote SET note = 'mật', intro_en = 'Dear ZZName, welcome', pax_tiers = '[{\"pax\":9,\"price\":1}]' WHERE id = $1", [srcId]);
  await q("UPDATE app.request SET customer_name = 'Ms. ZZName Test' WHERE id = $1", [srcReq]);
}, 120_000);

describe("tạo báo giá từ nguồn đã chọn", () => {
  it("báo giá khách khác: đúng số khách / ngày của khách mới, không mang tên, ghi chú, giá cỡ nhóm; giá khớp bản xem trước", async () => {
    const p = await as(() => previewQuoteSource({ requestId: target }, { kind: "other", id: srcId }));
    if ("error" in p) throw new Error(p.error);
    const x = (await create({ kind: "other", id: srcId })) as Awaited<ReturnType<typeof db>>["quotes"][number];
    expect(x).toMatchObject({ requestId: target, revision: 1, status: "DRAFT", adults: 6, children: 0, rooms: 3, startDate: "2027-05-10" });
    expect([x.note ?? null, x.introEn ?? null, x.paxTiers, x.shareToken ?? null]).toEqual([null, "Welcome", [], null]);
    const d = await dbq();
    expect(d.quoteDays.filter((y) => y.quoteId === x.id)).toHaveLength(d.quoteDays.filter((y) => y.quoteId === srcId).length);
    expect(d.quoteLines.filter((y) => y.quoteId === x.id)).toHaveLength(p.services);
    expect(p.price).toBe(`USD ${x.pricePerPaxUsd.toLocaleString("en-US")} / khách`);
    // Bản gốc không đổi
    expect(d.quotes.find((y) => y.id === srcId)?.note).toBe("mật");
  });

  it("tour mẫu: ghi Ref package, giá khớp bản xem trước", async () => {
    const s = await as(() => loadQuoteSources({ requestId: target }));
    if ("error" in s) throw new Error(s.error);
    expect(s).toMatchObject({ pax: 6, days: 4, nextRevision: 2 });
    const gaps = s.tours.filter((x) => x.id !== s.tourId).map((x) => Math.abs(x.days - 4));
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    const p = await as(() => previewQuoteSource({ requestId: target }, { kind: "tour", id: s.tours[0].id }));
    const x = (await create({ kind: "tour", id: s.tours[0].id })) as { sourceTourProductId?: string; pricePerPaxUsd: number };
    expect(x.sourceTourProductId).toBe(s.tours[0].id);
    expect("price" in p && p.price).toBe(x.pricePerPaxUsd ? `USD ${x.pricePerPaxUsd.toLocaleString("en-US")} / khách` : "");
    expect((await db()).requests.find((r) => r.id === target)?.tourProductId).toBe(s.tours[0].id);
  });

  it("bản trống: không chép bản cũ, không lấy tour của request; chỉ có dịch vụ tick sẵn (nước cả tour)", async () => {
    const x = (await create({ kind: "blank" })) as { id: string };
    const d = await dbq();
    expect(d.quoteLines.filter((y) => y.quoteId === x.id).map((y) => [y.name, y.dayNo ?? null, y.quantity, y.times, y.unitCost > 0])).toEqual([["Nước uống trên xe", null, 6, 4, true]]);
    expect(d.quoteDays.filter((y) => y.quoteId === x.id).map((y) => y.title ?? null)).toEqual([null, null, null, null]);
  });

  it("bản cũ của khách này: chỉ nhận bản của đúng request", async () => {
    const mine = (await db()).quotes.find((x) => x.requestId === target && x.revision === 1)!;
    expect(await create({ kind: "rev", id: srcId })).toHaveProperty("error");
    expect(await create({ kind: "rev", id: mine.id })).toMatchObject({ revision: 4, adults: 6 });
  });

  it("sales chỉ thấy và chép được báo giá của request mình", async () => {
    const d = await db();
    const sales = d.users.find((u) => u.role === "SALES" && u.active && !canSeeRequest(u, d.requests.find((r) => r.id === srcReq)!))!;
    await q("UPDATE app.request SET sales_id = $1 WHERE id = $2", [sales.id, target]);
    const r = await as(() => findOtherQuotes({ requestId: target }, {}), sales.id);
    if ("error" in r) throw new Error(r.error);
    const reqOf = new Map(d.quotes.map((x) => [x.id, d.requests.find((y) => y.id === x.requestId)]));
    expect(r.items.every((x) => reqOf.get(x.id)?.salesId === sales.id)).toBe(true);
    expect(await as(() => previewQuoteSource({ requestId: target }, { kind: "other", id: srcId }), sales.id)).toHaveProperty("error");
    expect(await create({ kind: "other", id: srcId }, sales.id)).toHaveProperty("error");
    // Không mở được request của người khác
    expect(await as(() => loadQuoteSources({ requestId: srcReq }), sales.id)).toHaveProperty("error");
  });

  it("tìm theo tên khách, không dấu, theo số ngày", async () => {
    const f = async (s: object) => { const r = await as(() => findOtherQuotes({ requestId: target }, s)); return "items" in r ? r.items.map((x) => x.id) : []; };
    expect(await f({ q: "zzname" })).toContain(srcId);
    expect(await f({ q: "zzname", days: 59 })).toEqual([]);
  });

  it("tên revision: đặt lúc tạo, đổi được cả bản đã gửi, không chép sang bản mới, không làm bản đang soạn báo lưu đè", async () => {
    try { await as(() => createQuoteFrom({ requestId: target }, { kind: "blank" }, "  Khách sạn   4 sao ")); } catch (e) { if (!String(e).includes("REDIRECT")) throw e; }
    const last = async () => (await db()).quotes.filter((x) => x.requestId === target).sort((a, b) => b.revision - a.revision)[0];
    const x = await last();
    expect(x.revName).toBe("Khách sạn 4 sao");
    await q("UPDATE app.quote SET status = 'SENT' WHERE id = $1", [x.id]);
    expect(await as(() => renameQuote(x.id, "Có Hạ Long"))).toEqual({ ok: true });
    const y = await last();
    expect([y.revName, y.updatedAt]).toEqual(["Có Hạ Long", x.updatedAt]);
    await create({ kind: "rev", id: x.id });
    expect((await last()).revName ?? null).toBeNull();
    const d = await db();
    const other = d.users.find((u) => u.role === "SALES" && u.active && u.id !== d.requests.find((r) => r.id === target)!.salesId)!;
    expect(await as(() => renameQuote(x.id, "X"), other.id)).toHaveProperty("error");
    expect(await as(() => renameQuote(x.id, " "))).toEqual({ ok: true });
    expect((await db()).quotes.find((z) => z.id === x.id)!.revName ?? null).toBeNull();
  });

  it("booking: báo giá của request gốc nằm ở Revision trước, không ở Báo giá khác; giữ lời mở đầu, tính theo booking", async () => {
    const d = await dbq();
    const b = d.bookings.find((x) => x.requestId && d.quotes.some((y) => y.requestId === x.requestId && !y.bookingId && d.quoteDays.some((z) => z.quoteId === y.id && z.title)) && d.quotes.some((y) => y.bookingId === x.id))!;
    const req = d.quotes.filter((x) => x.requestId === b.requestId && !x.bookingId);
    await q("UPDATE app.quote SET intro_en = $2 WHERE id = $1", [req[0].id, `Dear ${b.customerName}`]);
    const s = await as(() => loadQuoteSources({ bookingId: b.id }));
    if ("error" in s) throw new Error(s.error);
    expect(s.revs.filter((x) => x.fromRequest).map((x) => x.id).sort()).toEqual(req.filter((x) => d.quoteDays.some((y) => y.quoteId === x.id && y.title)).map((x) => x.id).sort());
    expect(s.revs[0].fromRequest).toBeFalsy(); // bản của booking đứng trước
    const o = await as(() => findOtherQuotes({ bookingId: b.id }, {}));
    expect("items" in o && o.items.some((x) => req.some((y) => y.id === x.id))).toBe(false);
    try { await as(() => createQuoteFrom({ bookingId: b.id }, { kind: "other", id: req[0].id })); } catch (e) { if (!String(e).includes("REDIRECT")) throw e; }
    const x = (await db()).quotes.filter((y) => y.bookingId === b.id).sort((m, n) => n.revision - m.revision)[0];
    expect(x).toMatchObject({ startDate: b.startDate, adults: b.adults, introEn: `Dear ${b.customerName}`, revision: s.nextRevision });
  });
});
