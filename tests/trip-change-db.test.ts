import { beforeAll, describe, expect, it, vi } from "vitest";

/** Sửa booking / Dời ngày tour lan sang dịch vụ, Booking form, phân công, chương trình, link khách, invoice, request gốc */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import * as B from "@/app/actions/bookings";
import * as F from "@/app/actions/booking-form";
import * as I from "@/app/actions/invoice";
import { confirmProgram } from "@/app/actions/program";
import * as Q from "@/app/actions/quotes";
import * as QR from "@/app/actions/requests";
import * as R from "@/app/actions/resources";
import { formState, loadBookingForm } from "@/lib/data/booking-form";
import { db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { newerQuote } from "@/lib/domain/quote-owner";
import type { Booking, Lead } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v ?? "")); return f; };
let admin = "", opsMgr = "", opsU = "", sales = "", sales2 = "";
const form = (b: Booking, o: Record<string, unknown> = {}) => fd({
  code: b.code, customerName: b.customerName, phone: b.phone, email: b.email, nationality: b.nationality, startDate: b.startDate, endDate: b.endDate, closedAt: b.closedAt,
  adults: b.adults, children: b.children, landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare, currency: b.currency ?? "VND", fxRate: b.fxRate ?? 1,
  supportSalesId: b.supportSalesId, note: b.note, ...o,
});
const edit = async (id: string, o: Record<string, unknown>, by = admin) => actAs(by, async () => B.updateBooking(id, {}, form((await getBooking(id))!, o)));
const D0 = addDays(todayISO(), 60);

/** Request có báo giá đã gửi khách (link + lượt mở), khách xác nhận → chốt thành booking, gửi điều hành, dịch vụ đã đặt */
async function trip(o: { send?: boolean } = {}) {
  const d = await db();
  const src = d.quotes.find((x) => x.requestId && d.quoteLines.some((l) => l.quoteId === x.id && l.category === "HOTEL") && d.quoteLines.some((l) => l.quoteId === x.id && (l.category === "TICKET" || l.category === "MEAL")))
    ?? d.quotes.find((x) => x.requestId && d.quoteLines.some((l) => l.quoteId === x.id && l.category === "HOTEL"))!;
  const days = d.quoteDays.filter((x) => x.quoteId === src.id).length;
  const [r] = await q<{ id: string }>("INSERT INTO app.request (customer_name, phone, email, sales_id, received_at, status, code) VALUES ('Ms. Trip Change', '+44 7000 000001', 'trip@example.com', $1, current_date, 'QUOTED', 'X-TRIP') RETURNING id", [sales]);
  const token = `Trip${"a".repeat(17)}${String(2 + (++seq % 8))}${String(2 + (Math.floor(seq / 8) % 8))}z`;
  const [rv] = await q<{ id: string }>(
    `INSERT INTO app.quote (request_id, revision, status, title, start_date, adults, children, rooms, usd_rate, total_cost, total_price, price_per_pax, price_per_pax_usd, sent_at, share_token, view_count, first_viewed_at, last_viewed_at, customer_confirmed_at, customer_confirm_name)
     VALUES ($1, 2, 'ACCEPTED', 'Trip', $2, 2, 0, 1, 26000, 10000000, 15600000, 7800000, 300, now(), $3, 4, now(), now(), now(), 'Trip') RETURNING id`, [r.id, D0, token]);
  await q("INSERT INTO app.quote_day (quote_id, day_no, title) SELECT $1, day_no, title FROM app.quote_day WHERE quote_id = $2", [rv.id, src.id]);
  await q("INSERT INTO app.quote_line (quote_id, day_no, sort, product_id, category, name, unit, unit_cost, quantity, times) SELECT $1, day_no, sort, product_id, category, name, unit, unit_cost, quantity, times FROM app.quote_line WHERE quote_id = $2", [rv.id, src.id]);
  const end = addDays(D0, days - 1);
  await actAs(sales, () => QR.convertToBooking(r.id, {}, fd({ code: `TC-${seq}-ZZ`, customerName: "Ms. Trip Change", startDate: D0, endDate: end, closedAt: todayISO(), adults: 2, children: 0, landTourVN: 600, landTourIntl: 0, airfare: 0, currency: "USD", fxRate: 26_000, quoteId: rv.id }))).catch((e) => { if (!/REDIRECT/.test(String(e))) throw e; });
  const [{ id }] = await q<{ id: string }>("SELECT id FROM app.booking WHERE request_id = $1", [r.id]);
  // 1 dòng tính theo khách để thử đổi số khách
  await actAs(sales, () => F.saveFormItem(id, null, {}, fd({ category: "TICKET", description: "Vé thử", date: addDays(D0, 1), units: 2 })));
  if (o.send !== false) {
    await actAs(sales, () => B.sendToOps(id, opsU));
    await q("UPDATE app.ops_service SET status = 'BOOKED', booking_ref = 'REF1', confirmed_at = now() WHERE booking_id = $1", [id]);
  }
  return { id, requestId: r.id, rv: rv.id, token, end };
}
let seq = 0;
const quoteOf = async (id: string) => (await db()).quotes.find((x) => x.id === id)!;
const main = async (id: string) => quoteOf((await getBooking(id))!.acceptedQuoteId!);

beforeAll(async () => {
  const d = await db();
  const of = (role: string) => d.users.filter((u) => u.role === role && u.active);
  admin = of("ADMIN")[0].id; opsMgr = of("OPS_MANAGER")[0].id; opsU = of("OPERATOR")[0].id;
  [sales, sales2] = of("SALES").map((u) => u.id);
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
}, 120_000);

describe("sales đổi ngày sau khi gửi điều hành", () => {
  it("dịch vụ, Booking form, phân công, chương trình, hạn chốt dời theo; điều hành được báo và Dời ngày tour vẫn dùng được", async () => {
    const t = await trip();
    const guide = (await db()).resources.find((x) => x.kind === "GUIDE" && x.active)!;
    await q("INSERT INTO app.resource_assignment (resource_id, booking_id, date_from, date_to) VALUES ($1, $2, $3, $4)", [guide.id, t.id, D0, t.end]);
    await q("UPDATE app.booking SET cut_off_date = $2, final_confirmation_at = now() WHERE id = $1", [t.id, addDays(D0, -7)]);
    const before = (await db()).services.filter((s) => s.bookingId === t.id);

    // Hộp thoại báo đúng những gì sẽ xảy ra
    const preview = await actAs(sales, async () => B.previewBookingChange(t.id, form((await getBooking(t.id))!, { startDate: addDays(D0, 7), endDate: addDays(t.end, 7) })));
    expect(preview).toMatchObject({ shift: true });
    const say = preview!.lines.map((x) => x.text).join("|");
    expect(say).toContain(`Dời ${before.filter((s) => s.date).length} dịch vụ +7 ngày`);
    expect(say).toMatch(/phải xác nhận lại với NCC/);
    expect((await getBooking(t.id))!.startDate).toBe(D0);

    expect(await edit(t.id, { startDate: addDays(D0, 7), endDate: addDays(t.end, 7) }, sales)).toMatchObject({ ok: true });
    const d = await db();
    const b = (await getBooking(t.id))!;
    const after = new Map(d.services.filter((s) => s.bookingId === t.id).map((s) => [s.id, s]));
    for (const s of before) {
      expect(after.get(s.id)!.date).toBe(s.date && addDays(s.date, 7));
      if (s.date) expect(after.get(s.id)).toMatchObject({ status: "PENDING" });
    }
    expect(b).toMatchObject({ cutOffDate: D0 });
    expect(b.finalConfirmationAt).toBeUndefined();
    expect(d.assignments.find((a) => a.bookingId === t.id)).toMatchObject({ dateFrom: addDays(D0, 7), dateTo: addDays(t.end, 7) });
    // Không sinh "thay đổi chưa gửi": nháp và bản đã gửi dời cùng nhau
    const f = await loadBookingForm(t.id);
    expect(formState(f.items, f.versions, b).unsent).toBe(0);
    const [note] = await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1", [t.id, opsU]);
    expect(note.text).toMatch(/Ngày đến .* dịch vụ .*xác nhận lại với NCC/);

    // Điều hành dời tiếp được, tính từ ngày hiện tại của booking
    expect(await actAs(opsMgr, () => R.shiftTour(t.id, {}, fd({ newStart: addDays(D0, 10) })))).toMatchObject({ ok: true });
    const s0 = before.find((s) => s.date)!;
    expect((await db()).services.find((s) => s.id === s0.id)!.date).toBe(addDays(s0.date!, 10));
    expect((await main(t.id)).startDate).toBe(addDays(D0, 10));
  });

  it("khách đến sớm 1 ngày (giữ ngày đi): dịch vụ đã đặt giữ nguyên tình trạng; chọn dời thì dời", async () => {
    const t = await trip();
    const p = await actAs(sales, async () => B.previewBookingChange(t.id, form((await getBooking(t.id))!, { startDate: addDays(D0, -1) })));
    expect(p!.shift).toBe(false);
    expect(await edit(t.id, { startDate: addDays(D0, -1) }, sales)).toMatchObject({ ok: true });
    const kept = (await db()).services.filter((s) => s.bookingId === t.id);
    expect(kept.every((s) => s.status === "BOOKED")).toBe(true);
    expect((await main(t.id)).startDate).toBe(D0);
    expect(await edit(t.id, { startDate: addDays(D0, 1), shift: "1" }, sales)).toMatchObject({ ok: true });
    expect((await db()).services.filter((s) => s.bookingId === t.id && s.date).every((s) => s.status === "PENDING")).toBe(true);
  });

  it("form mở từ trước khi người khác dời ngày: không dời chồng", async () => {
    const t = await trip();
    const stale = (await getBooking(t.id))!;
    await edit(t.id, { startDate: addDays(D0, 7), endDate: addDays(t.end, 7) });
    const [a, c] = await Promise.all([1, 2].map(() => actAs(admin, () => R.shiftTour(t.id, {}, fd({ newStart: addDays(D0, 14) })))));
    expect([a, c].filter((x) => x.ok)).toHaveLength(1);
    expect((await getBooking(t.id))!.startDate).toBe(addDays(D0, 14));
    expect((await db()).services.filter((s) => s.bookingId === t.id && s.date).map((s) => s.date).sort()[0]).toBe(addDays(D0, 14));
    expect(stale.startDate).toBe(D0);
  });

  it("ngày vô lý không lưu được", async () => {
    const t = await trip({ send: false });
    expect((await edit(t.id, { startDate: "2062-03-10", endDate: "2062-03-14" })).fieldErrors).toHaveProperty("startDate");
    expect((await edit(t.id, { endDate: addDays(D0, 90) })).fieldErrors).toHaveProperty("endDate");
  });
});

describe("đổi số khách, giá", () => {
  it("vé theo khách đổi ở nháp Booking form, bản đã gửi báo cũ tới khi gửi lại; invoice nháp tính lại", async () => {
    const t = await trip();
    const r = await edit(t.id, { adults: 5, landTourVN: 1500 });
    expect(r).toMatchObject({ ok: true });
    expect(r.notice).toMatch(/đổi số lượng/);
    const read = async () => { const f = await loadBookingForm(t.id); return { f, st: formState(f.items, f.versions, (await getBooking(t.id))!) }; };
    const { f, st } = await read();
    expect(f.items.find((x) => x.description === "Vé thử")!.quantity).toBe(5);
    expect((await db()).services.find((s) => s.bookingId === t.id && s.description === "Vé thử")!.quantity).toBe(2);
    expect(st.pax).toBe(2);
    expect(st.unsent).toBeGreaterThanOrEqual(2);
    const inv = (await db()).customerInvoices.find((x) => x.bookingId === t.id)!;
    expect(inv.lines).toEqual([expect.objectContaining({ pax: 5, unitPrice: 300 })]);
    await actAs(admin, () => F.sendFormUpdate(t.id));
    expect((await read()).st).toMatchObject({ unsent: 0, pax: undefined });
    // Dòng đã đặt với NCC → Cần đổi
    expect((await db()).services.find((s) => s.bookingId === t.id && s.description === "Vé thử")).toMatchObject({ quantity: 2, pendingAction: "CHANGE" });
  });

  it("invoice đã gửi: giữ nguyên, bấm Lấy theo giá booking thì dựng lại, giữ dòng sales tự thêm", async () => {
    const t = await trip({ send: false });
    const inv0 = (await db()).customerInvoices.find((x) => x.bookingId === t.id)!;
    await actAs(admin, () => I.markInvoiceSent(inv0.id, "INVOICE"));
    await q("UPDATE app.customer_invoice SET lines = lines || $2::jsonb WHERE id = $1", [inv0.id, JSON.stringify([{ group: "OTHER", description: "Airport fast track", pax: 2, unitPrice: 30 }])]);
    await edit(t.id, { adults: 4, landTourVN: 1000 });
    expect((await db()).customerInvoices.find((x) => x.id === inv0.id)!.lines[0].pax).toBe(2);
    expect(await actAs(admin, () => I.syncInvoiceWithBooking(inv0.id))).toEqual({ ok: true });
    expect((await db()).customerInvoices.find((x) => x.id === inv0.id)!.lines).toEqual([
      expect.objectContaining({ pax: 4, unitPrice: 250 }), expect.objectContaining({ description: "Airport fast track", pax: 2, unitPrice: 30 }),
    ]);
    expect((await actAs(opsU, () => I.syncInvoiceWithBooking(inv0.id))).error).toBeTruthy();
  });

  it("Tạo RV theo booking: bản mới theo ngày + số khách của booking, bản chính giữ nguyên", async () => {
    const t = await trip({ send: false });
    await edit(t.id, { adults: 4, startDate: addDays(D0, 7), endDate: addDays(t.end, 7) });
    const m = await main(t.id);
    await expect(actAs(sales, () => Q.createQuote({ bookingId: t.id }, m.id))).rejects.toThrow(/REDIRECT/);
    const d = await db();
    const rv = d.quotes.filter((x) => x.bookingId === t.id).sort((a, c) => c.revision - a.revision)[0];
    expect(rv).toMatchObject({ status: "DRAFT", adults: 4, startDate: addDays(D0, 7), revision: m.revision + 1 });
    expect(rv.shareToken).toBeUndefined();
    expect(rv.datesChangedAt).toBeUndefined();
    expect(d.quoteLines.filter((l) => l.quoteId === rv.id).length).toBe(d.quoteLines.filter((l) => l.quoteId === m.id).length);
    expect(await main(t.id)).toMatchObject({ id: m.id, adults: 2 });
  });
});

describe("link chương trình khách đang giữ", () => {
  it("chốt booking: link + lượt mở theo bản của booking; bản mới ở booking hiện dải báo, link chào giá khác cũng báo", async () => {
    const t = await trip({ send: false });
    const m = await main(t.id);
    expect(m).toMatchObject({ shareToken: t.token, viewCount: 4, customerConfirmName: "Trip" });
    expect((await quoteOf(t.rv)).shareToken).toBeUndefined();
    expect(newerQuote(await db(), m)).toBeUndefined();
    await expect(actAs(sales, () => Q.createQuote({ bookingId: t.id }, m.id))).rejects.toThrow(/REDIRECT/);
    const rv3 = (await db()).quotes.find((x) => x.bookingId === t.id && x.status === "DRAFT")!;
    expect(newerQuote(await db(), m)).toBeUndefined();
    await q("UPDATE app.quote SET status = 'SENT', sent_at = now() WHERE id = $1", [rv3.id]);
    expect(newerQuote(await db(), await quoteOf(m.id))?.id).toBe(rv3.id);
    // Bản chào giá cũ của request
    const [old] = await q<{ id: string }>("INSERT INTO app.quote (request_id, revision, status, adults) VALUES ($1, 1, 'DECLINED', 2) RETURNING id", [t.requestId]);
    expect(newerQuote(await db(), await quoteOf(old.id))?.id).toBe(rv3.id);
  });

  it("dời ngày sau khi khách xác nhận: link sang ngày mới, khách xác nhận lại được dù báo giá quá hạn", async () => {
    const t = await trip({ send: false });
    await edit(t.id, { startDate: addDays(D0, 7), endDate: addDays(t.end, 7) });
    const m = await main(t.id);
    expect(m.customerConfirmedAt).toBeUndefined();
    expect(m.datesChangedAt).toBeTruthy();
    expect(m.startDate).toBe(addDays(D0, 7));
    await q("UPDATE app.quote SET valid_until = '2020-01-01' WHERE id = $1", [m.id]);
    expect(await confirmProgram({ token: t.token, name: "Trip Again" })).toEqual({ ok: true });
    expect((await main(t.id)).customerConfirmName).toBe("Trip Again");
  });
});

describe("request ↔ booking", () => {
  const reqForm = (r: Lead, o: Record<string, unknown>) => fd({ customerName: r.customerName, salesId: r.salesId, code: r.code, email: r.email, phone: r.phone, travelStart: r.travelStart, pax: r.pax, days: r.days, source: r.source, receivedAt: r.receivedAt, ...o });
  const req = async (id: string) => (await db()).requests.find((x) => x.id === id)!;
  it("SĐT / email sửa ở một bên thì bên kia theo; ô xoá trắng không xoá bên kia", async () => {
    const t = await trip({ send: false });
    await edit(t.id, { phone: "+84 999 888 777", email: "new@example.com" });
    expect(await req(t.requestId)).toMatchObject({ phone: "+84 999 888 777", email: "new@example.com" });
    await edit(t.id, { phone: "" });
    expect((await req(t.requestId)).phone).toBe("+84 999 888 777");
    await actAs(sales, async () => QR.updateRequest(t.requestId, {}, reqForm(await req(t.requestId), { email: "third@example.com" })));
    expect((await getBooking(t.id))!.email).toBe("third@example.com");
  });
  it("request đã chốt: Sửa request không đổi được sales", async () => {
    const t = await trip({ send: false });
    expect(await actAs(admin, async () => QR.updateRequest(t.requestId, {}, reqForm(await req(t.requestId), { salesId: sales2 })))).toMatchObject({ fieldErrors: { salesId: expect.any(String) } });
    expect((await req(t.requestId)).salesId).toBe(sales);
  });
  it("chuyển sales: code app sinh đổi theo tag sales mới, code sửa tay giữ nguyên", async () => {
    const mk = async (code: string | null) => (await q<{ id: string }>("INSERT INTO app.request (customer_name, sales_id, received_at, status, code, days, pax) VALUES ('Ms. Tess Audit', $1, current_date, 'NEW', $2, 6, 4) RETURNING id", [sales, code]))[0].id;
    const a = await mk(null);
    await actAs(admin, async () => QR.updateRequest(a, {}, reqForm(await req(a), { code: "" })));
    const first = (await req(a)).code!;
    expect(first).toMatch(/^NA-.+-TESS-6D-4P$/);
    await actAs(admin, () => QR.assignRequestSales(a, sales2));
    const second = (await req(a)).code!;
    expect(second).toMatch(/^NA-.+-TESS-6D-4P$/);
    expect(second).not.toBe(first);
    // Qua form Sửa request cũng vậy
    await actAs(admin, async () => QR.updateRequest(a, {}, reqForm(await req(a), { salesId: sales })));
    expect((await req(a)).code).toBe(first);
    const c = await mk("CODE-TU-DAT");
    await actAs(admin, () => QR.assignRequestSales(c, sales2));
    expect((await req(c)).code).toBe("CODE-TU-DAT");
  });
});
