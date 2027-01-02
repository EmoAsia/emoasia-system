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
import { resolveChange } from "@/app/actions/ops-pending";
import * as R from "@/app/actions/resources";
import { formState, loadBookingForm } from "@/lib/data/booking-form";
import { db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { newerQuote } from "@/lib/domain/quote-owner";
import type { Booking, Lead } from "@/lib/domain/types";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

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
  const d = await dbq();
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

  it("đơn giá đang đúng giá danh mục: lấy giá mùa mới; giá điều hành tự nhập và dòng đã trả tiền giữ nguyên", async () => {
    const t = await trip();
    const far = addDays(D0, 60);
    const [p] = await q<{ id: string }>("INSERT INTO app.product (category, name, unit) VALUES ('TICKET', 'Vé theo mùa', 'PAX') RETURNING id");
    await q("INSERT INTO app.product_price (product_id, valid_from, valid_to, cost, currency) VALUES ($1, $2, $3, 100000, 'VND'), ($1, $4, $5, 150000, 'VND')", [p.id, addDays(D0, -30), addDays(far, -1), far, addDays(far, 60)]);
    const add = async (price: number) => (await q<{ id: string }>("INSERT INTO app.ops_service (booking_id, category, product_id, description, date, unit_price, quantity, status) VALUES ($1, 'TICKET', $2, 'Vé theo mùa', $3, $4, 2, 'BOOKED') RETURNING id", [t.id, p.id, D0, price]))[0].id;
    const [std, own, paid] = [await add(100_000), await add(90_000), await add(100_000)];
    await q("INSERT INTO app.fin_txn (kind, booking_id, ops_service_id, date, amount) VALUES ('SUPPLIER_PAY', $1, $2, current_date, 200000)", [t.id, paid]);
    const r = await actAs(opsMgr, () => R.shiftTour(t.id, {}, fd({ newStart: far })));
    expect(r.notice).toContain("Vé theo mùa 100.000 → 150.000");
    const price = async (id: string) => (await db()).services.find((x) => x.id === id)!.unitPrice;
    expect([await price(std), await price(own), await price(paid)]).toEqual([150_000, 90_000, 100_000]);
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
    const d = await dbq();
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
    // Trang khách mở từ trước còn ghi ngày cũ: không ghi nhận nhầm là đồng ý ngày mới
    expect((await confirmProgram({ token: t.token, name: "Old page", startDate: D0 })).error).toMatch(/dates have just been updated/);
    expect((await main(t.id)).customerConfirmedAt).toBeUndefined();
    expect(await confirmProgram({ token: t.token, name: "Trip Again", startDate: addDays(D0, 7) })).toEqual({ ok: true });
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
    const mk = async (code: string | null) => (await q<{ id: string }>("INSERT INTO app.request (customer_name, sales_id, received_at, status, code, days, pax, travel_start) VALUES ('Ms. Tess Audit', $1, current_date, 'NEW', $2, 6, 4, '2027-04-20') RETURNING id", [sales, code]))[0].id;
    const a = await mk(null);
    await actAs(admin, async () => QR.updateRequest(a, {}, reqForm(await req(a), { code: "" })));
    const first = (await req(a)).code!;
    expect(first).toMatch(/^200427.+TESS$/);
    await actAs(admin, () => QR.assignRequestSales(a, sales2));
    const second = (await req(a)).code!;
    expect(second).toMatch(/^200427.+TESS$/);
    expect(second).not.toBe(first);
    // Qua form Sửa request cũng vậy
    await actAs(admin, async () => QR.updateRequest(a, {}, reqForm(await req(a), { salesId: sales })));
    expect((await req(a)).code).toBe(first);
    // Code kiểu cũ do app sinh (chưa sửa tay): chuyển sales thì thành kiểu mới
    const old = await mk(first.replace(/^200427(.+)TESS$/, "200427-$1-TESS-6D-4P"));
    await actAs(admin, () => QR.assignRequestSales(old, sales2));
    expect((await req(old)).code).toBe(second);
    // Trùng code request khác: không cho lưu; ô khác của request có code trùng từ trước vẫn sửa được
    const dup = await mk(null);
    expect(await actAs(admin, () => QR.assignRequestSales(dup, sales2))).toMatchObject({ ok: true, notice: expect.stringContaining("đã dùng cho request khác") });
    expect(await req(dup)).toMatchObject({ salesId: sales2 });
    expect(await actAs(admin, async () => QR.updateRequest(dup, {}, reqForm(await req(dup), { code: second })))).toMatchObject({ fieldErrors: { code: expect.any(String) } });
    expect((await req(dup)).code).toBeFalsy();
    await q("UPDATE app.request SET code = $1 WHERE id = $2", [second, dup]);
    expect(await actAs(admin, async () => QR.updateRequest(dup, {}, reqForm(await req(dup), { customerNotes: "ăn chay" })))).toMatchObject({ ok: true });
    // Chưa rõ ngày đến: app để trống code
    const undated = await mk(null);
    await q("UPDATE app.request SET travel_start = NULL WHERE id = $1", [undated]);
    expect(await actAs(admin, () => QR.assignRequestSales(undated, sales2))).toMatchObject({ ok: true });
    expect((await req(undated)).code).toBeFalsy();
    const c = await mk("CODE-TU-DAT");
    await actAs(admin, () => QR.assignRequestSales(c, sales2));
    expect((await req(c)).code).toBe("CODE-TU-DAT");
  });
});

describe("Booking form v2 và giá theo RV", () => {
  const upd = (id: string, o: Record<string, unknown>) => q(`UPDATE app.ops_service SET ${Object.keys(o).map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [id, ...Object.values(o)]);
  const span = async (id: string) => (await db()).assignments.filter((a) => a.bookingId === id).map((a) => [a.dateFrom, a.dateTo]);

  it("sales đổi ngày dòng Guide: phân công đi theo, cả dòng chưa đặt lẫn dòng Cần đổi", async () => {
    const t = await trip({ send: false });
    const guide = (await db()).resources.find((x) => x.kind === "GUIDE" && x.active)!;
    const day = (n: number) => addDays(D0, n);
    await actAs(sales, () => F.saveFormItem(t.id, null, {}, fd({ category: "GUIDE", description: "Guide thử", date: day(1), units: 1 })));
    await actAs(sales, () => B.sendToOps(t.id, opsU));
    const line = async () => (await db()).services.find((s) => s.bookingId === t.id && s.description === "Guide thử")!;
    expect(await actAs(opsU, async () => B.patchServices(t.id, [(await line()).id], { payee: `guide:${guide.id}` }))).toMatchObject({ count: 1 });
    expect(await span(t.id)).toEqual([[day(1), day(1)]]);
    const item = (await loadBookingForm(t.id)).items.find((x) => x.description === "Guide thử")!;
    const move = async (n: number) => {
      await actAs(sales, () => F.saveFormItem(t.id, item.id, {}, fd({ category: "GUIDE", description: "Guide thử", date: day(n), units: 1 })));
      expect((await actAs(sales, () => F.sendFormUpdate(t.id))).error).toBeUndefined();
    };
    await move(2);
    expect(await span(t.id)).toEqual([[day(2), day(2)]]);
    await upd((await line()).id, { status: "BOOKED" });
    await move(0);
    expect(await span(t.id)).toEqual([[day(2), day(2)]]);
    expect(await actAs(opsU, async () => resolveChange(t.id, (await line()).id))).toEqual({ notice: undefined });
    expect(await span(t.id)).toEqual([[day(0), day(0)]]);
    await actAs(sales, () => F.removeFormItem(t.id, item.id));
    await upd((await line()).id, { status: "PENDING" });
    await actAs(sales, () => F.sendFormUpdate(t.id));
    expect(await span(t.id)).toEqual([]);
  });

  it("bấm đúp Gửi điều hành / Gửi cập nhật: một bản v1, mỗi thay đổi một bản", async () => {
    const t = await trip({ send: false });
    const first = await Promise.all([1, 2, 3].map(() => actAs(sales, () => B.sendToOps(t.id, opsU))));
    expect(first.filter((x) => x.ok)).toHaveLength(1);
    expect((await loadBookingForm(t.id)).versions).toHaveLength(1);
    await actAs(sales, () => F.saveFormNote(t.id, "Đoàn đi chậm"));
    const next = await Promise.all([1, 2].map(() => actAs(sales, () => F.sendFormUpdate(t.id))));
    expect(next.filter((x) => x.version === 2)).toHaveLength(1);
    expect(next.filter((x) => x.error)).toHaveLength(1);
  });

  it("RV mới có thêm dịch vụ: phiếu có sẵn NCC + giá NCC; giá bán theo RV kéo invoice nháp theo", async () => {
    const t = await trip();
    const d = await db();
    const [sup] = await q<{ id: string }>("INSERT INTO app.supplier (name, category) VALUES ('NCC vé thử', 'TICKET') RETURNING id");
    const [p] = await q<{ id: string }>("INSERT INTO app.product (category, name, unit) VALUES ('TICKET', 'Vé có NCC', 'PAX') RETURNING id");
    await q("INSERT INTO app.supplier_product (supplier_id, product_id, preferred, active) VALUES ($1, $2, true, true)", [sup.id, p.id]);
    await q("INSERT INTO app.product_price (product_id, supplier_id, valid_from, valid_to, cost, currency) VALUES ($1, null, $2, $3, 100000, 'VND'), ($1, $4, $2, $3, 80000, 'VND')", [p.id, addDays(D0, -30), addDays(D0, 60), sup.id]);
    await actAs(sales, () => Q.createQuote({ bookingId: t.id }, d.bookings.find((x) => x.id === t.id)!.acceptedQuoteId!)).catch(() => undefined);
    const rv = (await db()).quotes.filter((x) => x.bookingId === t.id).sort((a, c) => c.revision - a.revision)[0];
    await q("INSERT INTO app.quote_line (quote_id, day_no, sort, product_id, category, name, unit, unit_cost, quantity, times) VALUES ($1, 2, 99, $2, 'TICKET', 'Vé có NCC', 'PAX', 100000, 2, 1)", [rv.id, p.id]);
    await q("UPDATE app.quote SET total_price = 26000000, price_per_pax = 13000000, price_per_pax_usd = 500, total_cost = 20000000 WHERE id = $1", [rv.id]);
    const r = await actAs(sales, () => Q.pushQuoteToOps(rv.id, { price: true }));
    expect(r).toMatchObject({ version: 2 });
    const after = await db();
    expect(after.services.find((s) => s.bookingId === t.id && s.description === "Vé có NCC")).toMatchObject({ supplierId: sup.id, supplierName: "NCC vé thử", unitPrice: 80_000 });
    const b = after.bookings.find((x) => x.id === t.id)!;
    expect(b.acceptedQuoteId).toBe(rv.id);
    expect(b.landTourVN).not.toBe(600);
    const inv = after.customerInvoices.find((x) => x.bookingId === t.id)!;
    expect(Math.abs(inv.lines.reduce((s, l) => s + l.unitPrice * l.pax, 0) - b.landTourVN)).toBeLessThan(1);
    expect(r.notice).toContain(inv.invoiceNo);
  });

  it("tour đã hoàn tất / booking đã huỷ: gửi cập nhật theo RV và lấy giá theo RV đều dừng, không ghi gì", async () => {
    const t = await trip();
    const d = await db();
    await actAs(sales, () => Q.createQuote({ bookingId: t.id }, d.bookings.find((x) => x.id === t.id)!.acceptedQuoteId!)).catch(() => undefined);
    const rv = (await db()).quotes.filter((x) => x.bookingId === t.id).sort((a, c) => c.revision - a.revision)[0];
    for (const set of ["ops_status = 'COMPLETED'", "ops_status = 'IN_PROGRESS', status = 'CANCELLED'"]) {
      await q(`UPDATE app.booking SET ${set} WHERE id = $1`, [t.id]);
      expect((await actAs(sales, () => Q.pushQuoteToOps(rv.id, { price: true }))).error).toBeTruthy();
      expect((await actAs(sales, () => Q.setMainQuote(rv.id, { services: true }))).error).toBeTruthy();
      expect((await actAs(sales, () => Q.resolvePriceDrift(t.id, true))).error).toBeTruthy();
      expect(await getBooking(t.id)).toMatchObject({ landTourVN: 600, acceptedQuoteId: d.bookings.find((x) => x.id === t.id)!.acceptedQuoteId });
      expect((await quoteOf(rv.id)).status).toBe("DRAFT");
    }
  });
});

describe("sales đổi giá bán sau khi gửi điều hành", () => {
  const told = async (id: string) => (await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND user_id = $2 ORDER BY created_at DESC, id LIMIT 1", [id, opsU]))[0]?.text;
  const logged = async (id: string, action: string) => (await q("SELECT 1 FROM app.audit_log WHERE entity = 'booking' AND entity_id = $1 AND action = $2 AND user_id = $3", [id, action, sales])).length;

  it("Sửa booking: đổi giá, tiền tệ được; điều hành được báo, có nhật ký; ngày chốt vẫn khoá; sales khác và điều hành không sửa được", async () => {
    const t = await trip();
    expect(await edit(t.id, { landTourVN: 700 }, sales)).toMatchObject({ ok: true });
    expect((await getBooking(t.id))!.landTourVN).toBe(700);
    expect(await told(t.id)).toContain("sửa booking: giá bán 600 USD → 700 USD");
    expect(await logged(t.id, "update")).toBe(1);
    expect((await edit(t.id, { closedAt: addDays(todayISO(), -1) }, sales)).fieldErrors?.closedAt).toContain("khoá");
    for (const u of [sales2, opsU]) expect((await edit(t.id, { landTourVN: 1 }, u)).error).toBeTruthy();
    for (const set of ["ops_status = 'COMPLETED'", "ops_status = 'IN_PROGRESS', status = 'CANCELLED'"]) {
      await q(`UPDATE app.booking SET ${set} WHERE id = $1`, [t.id]);
      expect((await edit(t.id, { landTourVN: 800 }, sales)).fieldErrors?.landTourVN).toBeTruthy();
    }
  });

  it("Dùng làm revision chính + cập nhật giá, và cập nhật giá theo RV chính: báo giá cũ → giá mới", async () => {
    const t = await trip();
    const old = (await getBooking(t.id))!.acceptedQuoteId!;
    await actAs(sales, () => Q.createQuote({ bookingId: t.id }, old)).catch(() => undefined);
    const rv = (await db()).quotes.filter((x) => x.bookingId === t.id).sort((a, c) => c.revision - a.revision)[0];
    expect(rv.id).not.toBe(old);
    expect(await actAs(sales, () => Q.setMainQuote(rv.id, { price: true }))).toMatchObject({ ok: true });
    const price = (await getBooking(t.id))!.landTourVN;
    expect(price).not.toBe(600);
    expect(await told(t.id)).toMatch(new RegExp(`làm revision chính · giá bán 600 USD → ${price.toLocaleString("en-US")} USD`));
    expect(await edit(t.id, { landTourVN: price + 50 }, sales)).toMatchObject({ ok: true });
    expect((await actAs(sales2, () => Q.resolvePriceDrift(t.id, true))).error).toBeTruthy();
    expect(await actAs(sales, () => Q.resolvePriceDrift(t.id, true))).toMatchObject({ ok: true });
    expect((await getBooking(t.id))!.landTourVN).toBe(price);
    expect(await told(t.id)).toContain(`cập nhật giá bán theo RV${rv.revision}: giá bán ${(price + 50).toLocaleString("en-US")} USD → ${price.toLocaleString("en-US")} USD`);
    expect([await logged(t.id, "quote.main"), await logged(t.id, "price.from_quote")]).toEqual([1, 1]);
  });
});
