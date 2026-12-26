import { beforeAll, describe, expect, it, vi } from "vitest";

/** Giá trẻ em, em bé, khách miễn phí đi trọn luồng: tạo báo giá → lưu → chốt booking → invoice → phiếu điều tour → RV mới (db/0186) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { updateBooking } from "@/app/actions/bookings";
import { createQuote, saveQuote } from "@/app/actions/quotes";
import { convertToBooking } from "@/app/actions/requests";
import { saveSettings } from "@/app/actions/settings";
import { db, dbWithCatalog } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { invoiceTotals } from "@/lib/domain/invoice";
import type { Quote } from "@/lib/domain/quote";
import type { Booking } from "@/lib/domain/types";
import { pricesInBooking } from "@/lib/domain/finance";
import { quoteForEdit } from "@/lib/mcp/edit-data";
import { quoteForBooking } from "@/lib/quote-booking";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";
import { noInvoiceFee } from "./no-fee";

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) f.set(k, String(v)); return f; };
let admin = "";
beforeAll(async () => {
  admin = (await db()).users.find((u) => u.role === "ADMIN")!.id;
  await noInvoiceFee();
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
}, 120_000);
vi.setConfig({ testTimeout: 60_000 });

const inputOf = async (id: string) => { const d = await dbWithCatalog(); return (await quoteForEdit({ d, user: d.users.find((u) => u.id === admin)!, baseUrl: "" } as never, id)).input; };
const prefill = async (quote: Quote) => { const d = await dbq(); return quoteForBooking(quote, d.quoteDays.filter((x) => x.quoteId === quote.id), d.quoteLines.filter((x) => x.quoteId === quote.id)); };
const byId = async (id: string) => (await db()).quotes.find((x) => x.id === id)!;
let seq = 0;
async function convert(quote: Quote, over: Record<string, unknown> = {}): Promise<Booking> {
  await q("UPDATE app.quote SET status = 'SENT' WHERE id = $1", [quote.id]);
  const p = await prefill(quote), usd = pricesInBooking({ currency: "USD", fxRate: quote.usdRate }, p), code = `ZZ-CHILD-${++seq}`;
  const res = await actAs(admin, () => convertToBooking(quote.requestId!, undefined as never, fd({
    quoteId: quote.id, code, customerName: "Family Test", startDate: p.startDate, endDate: p.endDate, closedAt: todayISO(), adults: p.adults, children: p.children,
    currency: "USD", fxRate: quote.usdRate, landTourVN: usd.landTourVN, landTourIntl: usd.landTourIntl, airfare: usd.airfare, nationality: "Austria", ...over,
  }))).catch((e: Error) => ({ redirect: e.message }));
  expect(JSON.stringify(res)).toMatch(/REDIRECT/);
  return (await db()).bookings.find((x) => x.code === code)!;
}

describe("báo giá gia đình có trẻ em", () => {
  it("bản mới lấy % ở Thông số kinh doanh; đổi thông số không đổi bản đã tạo; chép RV giữ %", async () => {
    expect(await actAs(admin, () => saveSettings({}, fd({ childPct: 60 })))).toMatchObject({ ok: true });
    const r = (await db()).requests.find((x) => x.customerName === "Mr. Oliver Bennett")!;
    await actAs(admin, () => createQuote({ requestId: r.id }, undefined, undefined, undefined, "blank")).catch(() => undefined);
    const mine = async () => (await db()).quotes.filter((x) => x.requestId === r.id).sort((a, b) => b.revision - a.revision);
    expect(await mine()).toMatchObject([{ childPct: 60, foc: 0, infants: 0 }]);
    await actAs(admin, () => saveSettings({}, fd({ childPct: 50 })));
    expect((await mine())[0].childPct).toBe(60);
    const prev = (await mine())[0].id;
    await actAs(admin, () => createQuote({ requestId: r.id }, prev)).catch(() => undefined);
    expect((await mine())[0]).toMatchObject({ revision: 2, childPct: 60 });
    // Bản có trước db/0186: đang có trẻ thì vẫn như người lớn, chưa có trẻ thì theo mức chung
    await q("UPDATE app.quote SET child_pct = NULL WHERE request_id = $1", [r.id]);
    await actAs(admin, () => createQuote({ requestId: r.id }, prev)).catch(() => undefined);
    expect((await mine())[0]).toMatchObject({ revision: 3, childPct: 50 });
  });

  it("lưu → chốt → booking, invoice dòng Child, phòng đúng; client cũ không gửi % vẫn giữ", async () => {
    const quote = (await db()).quotes.find((x) => x.infants === 1 && x.requestId)!;
    const input = await inputOf(quote.id);
    expect(input).toMatchObject({ adults: 2, children: 1, infants: 1, foc: 0, childPct: 50 });
    await q("UPDATE app.quote SET status = 'DRAFT' WHERE id = $1", [quote.id]);
    const { infants: _i, foc: _f, childPct: _c, ...old } = input;
    expect(await actAs(admin, () => saveQuote(quote.id, old as never))).toMatchObject({ ok: true });
    const saved = await byId(quote.id);
    expect(saved).toMatchObject({ infants: 1, childPct: 50, foc: 0 });
    expect(await actAs(admin, () => saveQuote(quote.id, { ...input, updatedAt: saved.updatedAt, foc: 2 } as never))).toMatchObject({ error: expect.stringContaining("miễn phí") });
    const child = Math.round(saved.pricePerPaxUsd * 0.5);
    expect(saved.totalPrice).toBe((saved.pricePerPaxUsd * 2 + child) * saved.usdRate);

    const b = await convert(saved);
    expect(b).toMatchObject({ adults: 2, children: 1, infants: 1, landTourVN: saved.pricePerPaxUsd * 2 + child });
    const d = await db();
    const inv = d.customerInvoices.find((x) => x.bookingId === b.id)!;
    expect(inv.lines.map((l) => [l.description, l.pax, l.unitPrice])).toEqual([["4-day tour Vietnam", 2, saved.pricePerPaxUsd], ["4-day tour Vietnam – child (4–9 years)", 1, child]]);
    expect(invoiceTotals(inv).total).toBe(b.landTourVN);
    expect(d.services.filter((s) => s.bookingId === b.id && s.category === "HOTEL").map((s) => s.quantity)).toEqual([2, 1]); // 1 phòng × 2 đêm ở khách sạn, 1 đêm trên tàu

    // Thêm 1 trẻ, tăng giá: invoice nháp dựng lại theo booking, vẫn có dòng Child
    const was = { adults: 2, children: 1, infants: 1, landTourVN: b.landTourVN, currency: "USD", fxRate: b.fxRate };
    const form = { code: b.code, customerName: b.customerName, nationality: b.nationality, startDate: b.startDate, endDate: b.endDate, closedAt: b.closedAt, adults: 2, children: 2, infants: 0, currency: "USD", fxRate: b.fxRate, landTourVN: b.landTourVN + child, landTourIntl: 0, airfare: 0, was: JSON.stringify(was) };
    expect(await actAs(admin, () => updateBooking(b.id, {}, fd(form)))).toMatchObject({ ok: true });
    const d2 = await db();
    expect(d2.bookings.find((x) => x.id === b.id)).toMatchObject({ children: 2, infants: 0 });
    const inv2 = d2.customerInvoices.find((x) => x.bookingId === b.id)!;
    expect(inv2.lines.map((l) => [l.pax, l.unitPrice])).toEqual([[2, saved.pricePerPaxUsd], [2, child]]);
    // Kết nối AI không gửi infants → giữ
    await q("UPDATE app.booking SET infants = 1 WHERE id = $1", [b.id]);
    const { infants: _x, was: _w, ...ai } = { ...form, note: "x" };
    expect(await actAs(admin, () => updateBooking(b.id, {}, fd(ai)))).toMatchObject({ ok: true });
    expect((await db()).bookings.find((x) => x.id === b.id)!.infants).toBe(1);
  });
});

describe("đoàn có khách miễn phí", () => {
  it("chốt đúng đoàn: invoice ghi FOC; chốt đoàn nhỏ hơn: không còn suất miễn phí", async () => {
    const d = await db();
    const quote = d.quotes.find((x) => x.foc === 1 && x.requestId)!;
    expect(quote.totalPrice).toBe(quote.pricePerPaxUsd * 15 * quote.usdRate);
    const b = await convert(quote);
    const d2 = await db();
    expect(d2.customerInvoices.find((x) => x.bookingId === b.id)!.lines).toEqual([expect.objectContaining({ pax: 16, foc: 1, unitPrice: quote.pricePerPaxUsd })]);
    expect(d2.quotes.find((x) => x.id === b.acceptedQuoteId)).toMatchObject({ foc: 1, adults: 16 });

    // Cùng báo giá, khách khác chốt 10 người
    await q("UPDATE app.request SET booking_id = NULL, status = 'QUOTED' WHERE id = $1", [quote.requestId]);
    await q("UPDATE app.booking SET request_id = NULL WHERE id = $1", [b.id]);
    const small = await convert(await byId(quote.id), { adults: 10, landTourVN: 3000 });
    const d3 = await db();
    expect(d3.customerInvoices.find((x) => x.bookingId === small.id)!.lines).toEqual([expect.objectContaining({ pax: 10, unitPrice: 300 })]);
    expect(d3.quotes.find((x) => x.id === small.acceptedQuoteId)).toMatchObject({ foc: 0, adults: 10, pricePerPaxUsd: 300 });
  });
});

describe("mốc tuổi và % vé trẻ em là cấu hình (db/0194)", () => {
  it("bản mới chụp cấu hình lúc tạo; đổi cấu hình không đổi bản đã có; chốt booking và báo giá trong booking theo mốc đó", async () => {
    expect(await actAs(admin, () => saveSettings({}, fd({ childFrom: 8, adultFrom: 6 })))).toMatchObject({ fieldErrors: { adultFrom: expect.any(String) } });
    expect(await actAs(admin, () => saveSettings({}, fd({ childFrom: 3, adultFrom: 12, childAirPct: 75 })))).toMatchObject({ ok: true });
    const r = (await db()).requests.find((x) => x.customerName === "Mr. Oliver Bennett")!;
    const old = (await db()).quotes.find((x) => x.requestId === r.id)!;
    expect(old).toMatchObject({ childFrom: 4, adultFrom: 10, childAirPct: 100 });
    const mine = async () => (await db()).quotes.filter((x) => x.requestId === r.id).sort((a, b) => b.revision - a.revision);
    await actAs(admin, () => createQuote({ requestId: r.id }, undefined, undefined, undefined, "blank")).catch(() => undefined);
    const made = (await mine())[0];
    expect(made).toMatchObject({ childFrom: 3, adultFrom: 12, childAirPct: 75 });
    // RV chép từ bản cũ giữ mốc của bản cũ
    await actAs(admin, () => createQuote({ requestId: r.id }, old.id)).catch(() => undefined);
    expect((await mine())[0]).toMatchObject({ childFrom: 4, adultFrom: 10, childAirPct: 100 });

    await actAs(admin, () => saveSettings({}, fd({ childFrom: 4, adultFrom: 10, childAirPct: 100 })));
    const b = await convert(await byId(made.id), { adults: 2, children: 1, startDate: "2027-03-01", endDate: "2027-03-04", landTourVN: 1000, salesId: (await db()).users.find((u) => u.role === "SALES" && u.teams?.includes("SALES" as never))!.id });
    expect(b).toMatchObject({ childFrom: 3, adultFrom: 12 });
    await actAs(admin, () => createQuote({ bookingId: b.id }, undefined, undefined, undefined, "blank")).catch(() => undefined);
    const inBooking = (await db()).quotes.filter((x) => x.bookingId === b.id).sort((a, c) => c.revision - a.revision)[0];
    expect(inBooking).toMatchObject({ childFrom: 3, adultFrom: 12, childAirPct: 100 });
  });

  it("đoạn chính sách mẫu dùng biến, không còn số cứng", async () => {
    const [p] = await q<{ body_en: string }>("SELECT body_en FROM app.content_block WHERE kind = 'POLICY' AND body_en LIKE 'Children%'");
    expect(p.body_en).toContain("{{child_from}}");
    expect(p.body_en).not.toMatch(/\d/);
  });
});
