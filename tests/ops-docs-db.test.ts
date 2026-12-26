import { beforeAll, describe, expect, it, vi } from "vitest";

/** Giấy tờ gửi khách / guide / NCC: xác nhận cuối, phiếu guide theo phân công, link NCC (rà 12/2026) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import GuideSheetPage from "@/app/g/[token]/page";
import VoucherPage from "@/app/v/[token]/page";
import { logMessage } from "@/app/actions/messages";
import * as O from "@/app/actions/ops";
import * as D from "@/app/actions/ops-docs";
import { bookingDocData, findGuideSheet } from "@/lib/booking-docs";
import { db, withQuotes } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { actAs } from "@/lib/session";

// Vitest biên dịch JSX kiểu cũ (React.createElement)
(globalThis as { React?: unknown }).React = React;

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const T = todayISO(), S0 = addDays(T, 10), day = (n: number) => addDays(S0, n);
let admin = "", salesU = "", guides: { id: string; name: string }[] = [], sup = { id: "", name: "" }, b = "";
const sv = async (o: Record<string, unknown>) => {
  const c = { booking_id: b, unit_price: 1, quantity: 1, status: "BOOKED", ...o }, k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.ops_service (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
};
const html = async (page: (p: { params: Promise<{ token: string }> }) => Promise<React.ReactNode>, token: string) => renderToStaticMarkup((await page({ params: Promise.resolve({ token }) })) as React.ReactElement);

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  salesU = d.users.find((u) => u.role === "SALES")!.id;
  guides = d.resources.filter((r) => r.kind === "GUIDE" && r.active).slice(0, 2);
  [sup] = await q<{ id: string; name: string }>("INSERT INTO app.supplier (name, code, types, address, phone, category) VALUES ('Khách sạn Thử Nghiệm Hà Nội', 'HTL-DOC-1', ARRAY['HOTEL'], '1 Hang Trong, Hoan Kiem', '024 1234', 'HOTEL') RETURNING id, name");
  [{ id: b }] = await q<{ id: string }>("INSERT INTO app.booking (code, customer_name, sales_id, adults, closed_at, start_date, end_date, ops_status, land_tour_vn, form_note) VALUES ('DOC-1', 'Ms. Doc', $1, 2, $2, $3, $4, 'IN_PROGRESS', 50000000, 'x') RETURNING id", [salesU, T, S0, day(3)]);
  const [{ id: quote }] = await q<{ id: string }>("INSERT INTO app.quote (booking_id, revision, status, start_date, adults, children, rooms, usd_rate) VALUES ($1, 1, 'ACCEPTED', $2, 2, 0, 1, 25000) RETURNING id", [b, S0]);
  await q("UPDATE app.booking SET accepted_quote_id = $2 WHERE id = $1", [b, quote]);
  await q("INSERT INTO app.quote_day (quote_id, day_no, title, meals, description_en) VALUES ($1, 1, 'Welcome to Hanoi', 'D', 'Our guide **meets you** at the airport.'), ($1, 2, 'Old Quarter walk', 'B/L', 'Street food tour.')", [quote]);
  await q("INSERT INTO app.booking_form_version (booking_id, version, items, note) VALUES ($1, 1, '[]', 'Khách lớn tuổi, đi chậm')", [b]);
  await sv({ category: "HOTEL", description: "Khách sạn 3 sao Hà Nội – Deluxe", supplier_id: sup.id, supplier_name: sup.name, date: day(0), check_out: day(1), quantity: 1, booking_ref: "REF-OK", detail: "1 phòng đôi, tầng cao" });
  await sv({ category: "HOTEL", description: "Khách sạn B", supplier_name: "KS Từ Chối", date: day(1), check_out: day(2), status: "DECLINED" });
  await sv({ category: "HOTEL", description: "Khách sạn C", supplier_name: "KS Cần Huỷ", date: day(2), check_out: day(3), pending_action: "CANCEL" });
  await sv({ category: "TRANSPORT", description: "Đón sân bay Nội Bài", detail: "7 chỗ", date: day(0), start_time: "17:00", driver_info: "Dũng 0912 000 111 · 30A-123.45", note: "giá đã giảm" });
  await sv({ category: "MEAL", description: "Bữa tối kỷ niệm ngày cưới", date: day(0), quantity: 2, resource_id: guides[0].id });
  await sv({ category: "TICKET", description: "Vé múa rối", date: day(1), quantity: 2 });
  await sv({ category: "OTHER", description: "Nước uống trên xe", date: day(0) });
  await q("INSERT INTO app.resource_assignment (booking_id, resource_id, date_from, date_to) VALUES ($1, $2, $3, $4), ($1, $5, $6, $7)", [b, guides[0].id, day(0), day(0), guides[1].id, day(1), day(3)]);
}, 120_000);
vi.setConfig({ testTimeout: 30_000 });

describe("Xác nhận cuối", () => {
  let page = "", token = "";
  beforeAll(async () => {
    token = (await actAs(salesU, () => D.createBookingLink(b, "voucher")) as { token: string }).token;
    page = await html(VoucherPage as never, token);
  });
  it("chương trình từng ngày, khách sạn có địa chỉ + mã + hạng phòng, giờ đón và lái xe", () => {
    for (const x of ["Welcome to Hanoi", "meets you", "Old Quarter walk", "Breakfast · Lunch", "Thu Nghiem Hanoi Hotel", "Deluxe · 1 room", "1 Hang Trong", "REF-OK", "17:00", "Dũng 0912 000 111"]) expect(page).toContain(x);
  });
  it("không lộ chữ nội bộ, bữa ăn bất ngờ, chi phí nội bộ, NCC đã từ chối / đang huỷ", () => {
    for (const x of ["Đón sân bay", "kỷ niệm", "Nước uống", "tầng cao", "giá đã giảm", "KS Từ Chối", "KS Cần Huỷ", "Khách lớn tuổi"]) expect(page).not.toContain(x);
    expect(page).toContain("Hotel to be confirmed");
  });
  it("khoản khách đã trả, chờ Kế toán xác nhận: không đòi lại", async () => {
    expect(page).toContain("Balance due: 50,000,000 VND");
    await q("INSERT INTO app.fin_txn (kind, date, amount, currency, booking_id, needs_confirm, pay_kind) VALUES ('CUSTOMER_IN', $2, 50000000, 'VND', $1, true, 'BALANCE')", [b, T]);
    expect(await html(VoucherPage as never, token)).not.toContain("Balance due");
  });
  it("gửi tin có link → tự đánh dấu đã gửi xác nhận cuối; tin khác thì không", async () => {
    const at = async () => (await q<{ x: string | null }>("SELECT final_confirmation_at AS x FROM app.booking WHERE id = $1", [b]))[0].x;
    await actAs(salesU, () => logMessage({ bookingId: b, channel: "COPY", body: "Hello" }));
    expect(await at()).toBeNull();
    await actAs(salesU, () => logMessage({ bookingId: b, channel: "WHATSAPP", body: `Your confirmation: http://x/v/${token}` }));
    expect(await at()).toBeTruthy();
  });
});

describe("Phiếu guide", () => {
  it("số hộ chiếu: có ở phiếu guide và phiếu cả đoàn, không có ở phiếu tài xế", async () => {
    const drv = (await db()).resources.find((r) => r.kind === "DRIVER" && r.active)!;
    await q("INSERT INTO app.traveller (booking_id, name, passport_no) VALUES ($1, 'Doc Traveller', 'PP998877')", [b]);
    const [{ id: da }] = await q<{ id: string }>("INSERT INTO app.resource_assignment (booking_id, resource_id, date_from, date_to) VALUES ($1, $2, $3, $4) RETURNING id", [b, drv.id, day(0), day(3)]);
    const ga = (await db()).assignments.find((x) => x.bookingId === b && x.resourceId === guides[0].id)!.id;
    const page = async (id: string) => html(GuideSheetPage as never, (await actAs(admin, () => D.createGuideLink(b, id))).token!);
    const whole = await html(GuideSheetPage as never, (await actAs(admin, () => D.createBookingLink(b, "guide")) as { token: string }).token);
    const driver = await page(da);
    expect(driver).toContain("Doc Traveller"); expect(driver).not.toContain("PP998877");
    expect(await page(ga)).toContain("PP998877"); expect(whole).toContain("PP998877");
    await q("DELETE FROM app.resource_assignment WHERE id = $1", [da]);
    await actAs(admin, () => D.revokeBookingLink(b, "guide"));
  });
  it("mỗi phân công một link, chỉ có ngày người đó đi; ghi số lượng và ai trả; gỡ phân công thì link tắt", async () => {
    const as = (await db()).assignments.filter((x) => x.bookingId === b).sort((x, y) => x.dateFrom.localeCompare(y.dateFrom));
    const [t1, t2] = await Promise.all(as.map(async (a) => (await actAs(admin, () => D.createGuideLink(b, a.id))).token!));
    expect((await actAs(admin, () => D.createGuideLink(b, as[0].id))).token).toBe(t1);
    const one = await html(GuideSheetPage as never, t1), two = await html(GuideSheetPage as never, t2);
    expect(one).toContain("Bữa tối kỷ niệm ngày cưới"); expect(one).toContain("2 suất"); expect(one).toContain("Bạn trả"); expect(one).toContain("Khách lớn tuổi, đi chậm"); expect(one).toContain("Welcome to Hanoi");
    expect(one).not.toContain("Vé múa rối"); expect(one).not.toContain("Ngày 2 ·");
    expect(two).toContain("Vé múa rối"); expect(two).toContain("Công ty trả"); expect(two).not.toContain("Bữa tối kỷ niệm"); expect(two).not.toContain("KS Cần Huỷ");
    await q("DELETE FROM app.resource_assignment WHERE id = $1", [as[1].id]);
    expect(findGuideSheet(await db(), t2)).toBeUndefined();
    // Sales không tạo được phiếu guide
    expect((await actAs(salesU, () => D.createGuideLink(b, as[0].id))).error).toBeTruthy();
  });
  it("dòng đang Cần huỷ không lên lịch của khách lẫn guide", async () => {
    const d0 = await db(), bk = d0.bookings.find((x) => x.id === b)!;
    const doc = bookingDocData(await withQuotes(d0, [bk.acceptedQuoteId]), bk);
    expect(doc.hotels.map((x) => x.s.supplierName)).toEqual([sup.name, "KS Từ Chối"]);
    expect(doc.days[2].stays).toEqual([]);
  });
});

describe("NCC trả lời qua link", () => {
  it("xác nhận cả loạt bằng 1 mã, điều hành nhận 1 tin gộp; nhà xe bổ sung lái xe = đã nhận lịch", async () => {
    const [car] = await q<{ id: string }>("INSERT INTO app.supplier (name, code, types, category) VALUES ('Xe Thử', 'CAR-DOC-1', ARRAY['TRANSPORT'], 'TRANSPORT') RETURNING id");
    const ids = [await sv({ category: "TRANSPORT", description: "Chặng 1", supplier_id: car.id, supplier_name: "Xe Thử", date: day(1), status: "PENDING" }), await sv({ category: "TRANSPORT", description: "Chặng 2", supplier_id: car.id, supplier_name: "Xe Thử", date: day(2), status: "PENDING" })];
    const r = await actAs(admin, () => O.createSupplierRequest(b, car.id));
    const token = r.link!.split("/s/")[1];
    expect(await O.supplierConfirmAll({ token, bookingRef: "XE-1", by: "A. Phát" })).toEqual({ ok: true, count: 2 });
    expect(await q("SELECT status AS s, booking_ref AS r FROM app.ops_service WHERE id = ANY($1::uuid[])", [ids])).toEqual([{ s: "BOOKED", r: "XE-1" }, { s: "BOOKED", r: "XE-1" }]);
    const notes = await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND kind = 'SUPPLIER_REPLY' AND user_id = $2", [b, admin]);
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toMatch(/^Xe Thử xác nhận: Chặng 1 · mã XE-1 · Chặng 2 · mã XE-1$/);
    expect((await O.supplierConfirmAll({ token })).error).toBeTruthy();
    expect(await O.supplierRespond({ token, serviceId: ids[0], reply: "CONFIRM", driverInfo: "Sơn 0900" })).toEqual({ ok: true });
    const [x] = await q<{ d: string; r: string | null }>("SELECT driver_info AS d, reconfirmed_at AS r FROM app.ops_service WHERE id = $1", [ids[0]]);
    expect([x.d, !!x.r]).toEqual(["Sơn 0900", true]);
  });
});

it("đề nghị thanh toán nhiều NCC gửi một lần: mỗi NCC một đề nghị; một NCC sai thì không gửi NCC nào", async () => {
  const { createPaymentRequests } = await import("@/app/actions/payment-requests");
  const [x] = await q<{ id: string }>("INSERT INTO app.supplier (name, code, types, category) VALUES ('NCC Hai', 'DOC-2', ARRAY['TICKET'], 'TICKET') RETURNING id");
  const a = await sv({ category: "HOTEL", description: "Phòng", supplier_id: sup.id, supplier_name: sup.name, unit_price: 1_000_000 });
  const c = await sv({ category: "TICKET", description: "Vé", supplier_id: x.id, supplier_name: "NCC Hai", unit_price: 200_000 });
  const n = async () => (await q("SELECT 1 FROM app.payment_request r JOIN app.payment_request_line l ON l.request_id = r.id WHERE l.booking_id = $1", [b])).length;
  const send = (ticket: number) => actAs(admin, () => createPaymentRequests([{ items: [{ serviceId: a, amount: 300_000 }], kind: "DEPOSIT" }, { items: [{ serviceId: c, amount: ticket }], kind: "FULL" }]));
  expect((await send(999_999)).error).toMatch(/chỉ còn/);
  expect(await n()).toBe(0);
  expect((await send(200_000)).ids).toHaveLength(2);
  expect(await q("SELECT supplier_name AS s, kind AS k, amount::int AS a FROM app.payment_request WHERE id IN (SELECT request_id FROM app.payment_request_line WHERE booking_id = $1) ORDER BY amount", [b])).toEqual([{ s: "NCC Hai", k: "FULL", a: 200_000 }, { s: sup.name, k: "DEPOSIT", a: 300_000 }]);
  expect((await send(1)).error).toBeTruthy();
});
