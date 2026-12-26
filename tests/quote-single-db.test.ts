import { beforeAll, describe, expect, it, vi } from "vitest";

/** Khách ở phòng đơn đi trọn luồng: báo giá → booking → invoice → phiếu điều tour (db/0163) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { convertToBooking } from "@/app/actions/requests";
import { createQuote, saveQuote, setMainQuote } from "@/app/actions/quotes";
import { db, dbWithCatalog } from "@/lib/data/repo";
import { sendFormVersion } from "@/lib/data/booking-form";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { invoiceTotals } from "@/lib/domain/invoice";
import { quoteForBooking } from "@/lib/quote-booking";
import { quoteForEdit } from "@/lib/mcp/edit-data";
import { pricesInBooking } from "@/lib/domain/finance";
import { actAs } from "@/lib/session";

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
let admin = "";
beforeAll(async () => {
  admin = (await db()).users.find((u) => u.role === "ADMIN")!.id;
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
}, 120_000);
vi.setConfig({ testTimeout: 30_000 });

describe("khách ở phòng đơn", () => {
  it("lưu → chốt USD → giá booking, invoice có dòng Single supplement, đủ phòng ở phiếu điều tour", async () => {
    const d0 = await db();
    const quote = d0.quotes.find((x) => x.singleGuests === 1 && x.requestId)!;
    const r = d0.requests.find((x) => x.id === quote.requestId)!;
    const user = d0.users.find((u) => u.id === admin)!;
    // Lưu lại qua server action (như MCP save_quote): tổng tính ở server vẫn gồm phụ thu
    const input = quoteForEdit({ d: await dbWithCatalog(), user, baseUrl: "" } as never, quote.id).input;
    expect(input.singleGuests).toBe(1);
    const { singleGuests: _drop, ...old } = input; // client cũ không gửi → giữ nguyên
    expect(await actAs(admin, () => saveQuote(quote.id, { ...old, currency: "USD" } as never))).toMatchObject({ ok: true });
    const [row] = await q<{ total_price: string; price_per_pax: string; single_guests: number }>("SELECT total_price, price_per_pax, single_guests FROM app.quote WHERE id = $1", [quote.id]);
    expect(row.single_guests).toBe(1);
    expect(Number(row.total_price) - Number(row.price_per_pax) * 3).toBe(Math.round(quote.singleSupplement! / quote.usdRate) * quote.usdRate);

    await q("UPDATE app.quote SET status = 'ACCEPTED' WHERE id = $1", [quote.id]);
    const d = await db();
    const saved = d.quotes.find((x) => x.id === quote.id)!;
    const p = quoteForBooking(saved, d.quoteDays.filter((x) => x.quoteId === quote.id), d.quoteLines.filter((x) => x.quoteId === quote.id));
    const usd = pricesInBooking({ currency: "USD", fxRate: saved.usdRate }, p);
    const f = new FormData();
    for (const [k, v] of Object.entries({ quoteId: quote.id, code: "ZZ-SINGLE", customerName: r.customerName, startDate: p.startDate!, endDate: p.endDate!, closedAt: todayISO(), adults: "3", children: "0", currency: "USD", fxRate: String(saved.usdRate), landTourVN: String(usd.landTourVN), landTourIntl: String(usd.landTourIntl), airfare: String(usd.airfare), nationality: "Germany" })) f.set(k, v);
    const res = await actAs(admin, () => convertToBooking(r.id, undefined as never, f)).catch((e: Error) => ({ redirect: e.message }));
    expect(JSON.stringify(res)).not.toMatch(/error/i);
    const d2 = await db();
    const b = d2.bookings.find((x) => x.code === "ZZ-SINGLE")!;
    const inv = d2.customerInvoices.find((x) => x.bookingId === b.id)!;
    const unit = Math.round(saved.singleSupplement! / saved.usdRate);
    expect(inv.lines).toContainEqual(expect.objectContaining({ description: "Single supplement", pax: 1, unitPrice: unit, group: "PACKAGE" }));
    expect(inv.lines[0].unitPrice).toBeCloseTo(saved.pricePerPaxUsd, 0);
    expect(Math.abs(invoiceTotals(inv).total - (b.landTourVN + b.landTourIntl + b.airfare))).toBeLessThan(0.05);
    expect(d2.quotes.find((x) => x.id === b.acceptedQuoteId)).toMatchObject({ singleGuests: 1 });
    const hotel = d2.services.find((s) => s.bookingId === b.id && s.category === "HOTEL");
    expect(hotel!.quantity % 1).toBe(0);
    // Giá NCC ưu tiên lấy đúng dịch vụ: chi phí dự kiến sát vốn báo giá (đã gồm nửa phòng của phụ thu)
    const cost = d2.services.filter((s) => s.bookingId === b.id).reduce((t, s) => t + s.unitPrice * s.quantity, 0);
    expect(cost / saved.totalCost).toBeGreaterThan(0.85);
    expect(cost / saved.totalCost).toBeLessThan(1.15);

    // Đổi sang RV2 (chép y nguyên) rồi gửi điều hành: mọi dịch vụ trỏ sang dòng của RV2, không thành "ngoài báo giá"
    await actAs(admin, () => createQuote({ bookingId: b.id }, b.acceptedQuoteId!)).catch(() => undefined);
    const rv2 = (await db()).quotes.find((x) => x.bookingId === b.id && x.revision === 2)!;
    expect(rv2.singleGuests).toBe(1);
    expect(await actAs(admin, () => setMainQuote(rv2.id, { services: true }))).toMatchObject({ ok: true });
    const d3 = await db();
    await (await sql()).tx((tx) => sendFormVersion(tx, d3.bookings.find((x) => x.id === b.id)!, admin, { services: d3.services, supplierPayments: d3.supplierPayments, quoteLines: d3.quoteLines }));
    const d4 = await db();
    const rv2Lines = new Set(d4.quoteLines.filter((l) => l.quoteId === rv2.id).map((l) => l.id));
    const mine = d4.services.filter((s) => s.bookingId === b.id);
    expect(mine.length).toBeGreaterThan(5);
    expect(mine.filter((s) => !rv2Lines.has(s.quoteLineId!)).map((s) => s.description)).toEqual([]);
  });
});
