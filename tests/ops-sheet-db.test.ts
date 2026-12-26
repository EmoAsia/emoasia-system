import { OPENED } from "@/lib/form-merge";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Phiếu điều tour: chốt tour, đổi NCC, NCC trả lời song song, Booking form (rà 12/2026) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import * as F from "@/app/actions/booking-form";
import * as B from "@/app/actions/bookings";
import * as O from "@/app/actions/ops";
import * as D from "@/app/actions/ops-docs";
import * as P from "@/app/actions/ops-pending";
import { db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { askedKey } from "@/lib/domain/ops";
import { selectableSupplier } from "@/lib/domain/suppliers";
import { actAs } from "@/lib/session";

type Row = { id: string; d: string; st: string; pa: string | null; sup: string | null; price: number; qty: number; br: string | null; note: string | null; time: string | null; re: string | null };
let admin = "", opsU = "", salesU = "", sales2 = "", supA = "", supB = "", guide = { id: "", name: "" };
let n = 0;
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(u: string, fn: () => Promise<T>) => actAs(u, fn);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
async function mk(extra: Record<string, unknown> = {}) {
  const c: Record<string, unknown> = { code: `SHEET-${++n}`, customer_name: "Khach", sales_id: salesU, adults: 2, closed_at: "2027-01-01", start_date: "2027-03-10", end_date: "2027-03-15", ops_status: "NOT_SENT", land_tour_vn: 50_000_000, ...extra };
  const k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.booking (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
}
const add = async (b: string, o: Record<string, string> = {}, id: string | null = null) =>
  expect(await as(salesU, () => F.saveFormItem(b, id, {}, fd({ category: "HOTEL", description: "Hotel A", date: "2027-03-10", checkOut: "2027-03-12", units: "1", ...o })))).toMatchObject({ ok: true });
const svcs = (b: string) => q<Row>("SELECT id, description d, status st, pending_action pa, supplier_id sup, unit_price price, quantity qty, booking_ref br, note, start_time AS time, reconfirmed_at re FROM app.ops_service WHERE booking_id=$1 ORDER BY description, status", [b]);
const item = async (b: string, d = "Hotel A") => (await q<{ id: string }>("SELECT id FROM app.booking_form_item WHERE booking_id=$1 AND description=$2", [b, d]))[0].id;
const send = (b: string) => as(salesU, () => B.sendToOps(b, opsU));
const update = (b: string) => as(salesU, () => F.sendFormUpdate(b));
const patch = (b: string, ids: string | string[], p: Parameters<typeof B.patchServices>[2]) => as(opsU, () => B.patchServices(b, [ids].flat(), p));
const texts = async (b: string, user: string) => (await q<{ t: string }>("SELECT text t FROM app.notification WHERE booking_id=$1 AND user_id=$2 ORDER BY created_at", [b, user])).map((x) => x.t);
async function booked(o: Record<string, string> = {}) {
  const b = await mk(); await add(b, o); expect(await send(b)).toMatchObject({ ok: true });
  const [s] = await svcs(b);
  await patch(b, s.id, { payee: supA }); await patch(b, s.id, { unitPrice: 1_000_000 }); await patch(b, s.id, { bookingRef: "REF-A" });
  expect(await patch(b, s.id, { status: "BOOKED" })).toMatchObject({ count: 1 });
  return { b, s: s.id };
}

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  opsU = d.users.find((u) => u.role === "OPERATOR" && (u.teams ?? []).includes("OPS"))!.id;
  [salesU, sales2] = d.users.filter((u) => u.role === "SALES" && u.active).map((u) => u.id);
  [supA, supB] = d.suppliers.filter((s) => selectableSupplier(s)).map((s) => s.id);
  guide = d.resources.find((r) => r.kind === "GUIDE" && r.active)!;
}, 120_000);
vi.setConfig({ testTimeout: 30_000 });

describe("Hoàn tất tour", () => {
  it("dòng giá 0 phải xác nhận miễn phí; khách tự đặt thì không hỏi", async () => {
    const { b, s } = await booked();
    await patch(b, s, { unitPrice: 0 });
    expect((await as(opsU, () => B.completeOps(b))).error).toContain("Hotel A");
    expect((await getBooking(b))!.opsStatus).toBe("IN_PROGRESS");
    expect(await as(opsU, () => B.completeOps(b, { zeroOk: true }))).toMatchObject({ ok: true });
    // Đã chốt: sửa dòng dịch vụ bị chặn
    expect((await patch(b, s, { unitPrice: 5 })).error).toMatch(/hoàn tất/);

    const c = await booked();
    await as(opsU, () => B.saveService(c.b, c.s, {}, fd({ category: "HOTEL", description: "Hotel A", status: "BOOKED", unitPrice: "0", quantity: "2", selfBooked: "on", selfBookedField: "1" })));
    expect(await as(opsU, () => B.completeOps(c.b))).toMatchObject({ ok: true });
  });
  it("hai người cùng bấm: chỉ một lần có hiệu lực, sales nhận một tin", async () => {
    const { b } = await booked();
    const r = await Promise.all([as(opsU, () => B.completeOps(b)), as(admin, () => B.completeOps(b))]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect((await texts(b, salesU)).filter((t) => t?.includes("đã hoàn tất tour"))).toHaveLength(1);
  });
});

describe("Đổi dịch vụ", () => {
  it("đã đặt, đổi hẳn khách sạn khác: Đã đổi không giữ NCC, giá, mã của khách sạn cũ", async () => {
    const { b, s } = await booked();
    await add(b, { description: "Hotel B 5 sao", units: "3" }, await item(b)); expect((await update(b)).version).toBe(2);
    expect((await as(opsU, () => P.resolveChange(b, s, { status: "BOOKED" }))).error).toMatch(/Chọn NCC/);
    expect(await as(opsU, () => P.resolveChange(b, s))).toEqual({ notice: undefined });
    expect((await svcs(b)).map((x) => [x.d, x.sup, Number(x.price), x.br, x.st, Number(x.qty)])).toEqual([["Hotel B 5 sao", null, 0, null, "PENDING", 6]]);
  });
  it("chỉ đổi số phòng: ghi luôn giá, mã mới và giữ NCC", async () => {
    const { b, s } = await booked();
    await add(b, { units: "2" }, await item(b)); await update(b);
    await as(opsU, () => P.resolveChange(b, s, { payee: supA, unitPrice: 900_000, bookingRef: "REF-A2", status: "BOOKED" }));
    expect((await svcs(b)).map((x) => [x.sup, Number(x.price), x.br, x.st, Number(x.qty), x.pa])).toEqual([[supA, 900_000, "REF-A2", "BOOKED", 4, null]]);
  });
  it("chưa đặt, đổi hẳn dịch vụ khác: phiếu bỏ NCC + giá cũ và điều hành được báo", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    await patch(b, s.id, { payee: supA }); await patch(b, s.id, { unitPrice: 1_000_000 });
    await add(b, { description: "Hotel B" }, await item(b)); await update(b);
    expect((await svcs(b)).map((x) => [x.d, x.sup, Number(x.price)])).toEqual([["Hotel B", null, 0]]);
    expect((await texts(b, opsU)).at(-1)).toContain("Chọn lại NCC, giá: Hotel B");
    // Chỉ sửa hoa thường → giữ nguyên
    await patch(b, s.id, { payee: supB }); await add(b, { description: "HOTEL B" }, await item(b, "Hotel B")); await update(b);
    expect((await svcs(b))[0].sup).toBe(supB);
  });
  it("dòng đã trả tiền / đang đề nghị: không đổi NCC được ở bảng, form, Đã đổi", async () => {
    const { b, s } = await booked();
    await q("INSERT INTO app.fin_txn (kind, date, amount, currency, booking_id, ops_service_id) VALUES ('SUPPLIER_PAY', '2027-01-05', 2000000, 'VND', $1, $2)", [b, s]);
    expect((await patch(b, s, { payee: supB })).error).toMatch(/đã trả .* cho/);
    const form = { category: "HOTEL", description: "Hotel A", status: "BOOKED", unitPrice: "1000000", quantity: "2", supplierId: supB };
    expect((await as(opsU, () => B.saveService(b, s, {}, fd(form)))).error).toMatch(/đã trả .* cho/);
    await add(b, { description: "Hotel C" }, await item(b)); await update(b);
    expect((await as(opsU, () => P.resolveChange(b, s, { payee: supB }))).error).toMatch(/đã trả .* cho/);
    expect((await svcs(b))[0].sup).toBe(supA);
  });
  it("đổi NCC, ngày, số lượng → bỏ dấu đã chốt lại và mã đặt chỗ của NCC cũ", async () => {
    const { b, s } = await booked();
    expect(await patch(b, s, { reconfirmed: true })).toMatchObject({ count: 1 });
    await patch(b, s, { note: "gọi chị Lan" });
    expect((await svcs(b))[0].re).toBeTruthy();
    // Trang đọc mốc này dạng chuỗi như requested_at / confirmed_at
    expect(typeof (await db()).services.find((x) => x.id === s)!.reconfirmedAt).toBe("string");
    await patch(b, s, { rooms: 2 });
    expect((await svcs(b))[0].re).toBeNull();
    await patch(b, s, { reconfirmed: true }); await patch(b, s, { payee: supB });
    expect((await svcs(b)).map((x) => [x.re, x.br, x.sup])).toEqual([[null, null, supB]]);
  });
});

describe("NCC trả lời trong lúc điều hành đang sửa", () => {
  it("form mở từ trước: ô không sửa thì giữ xác nhận + mã của NCC; tự đổi tình trạng thì báo tải lại", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    await patch(b, s.id, { payee: supA });
    const token = (await as(opsU, () => O.createSupplierRequest(b, supA))).link!.split("/s/")[1];
    expect(await O.supplierRespond({ token, serviceId: s.id, reply: "HOLD", holdUntil: "2020-01-01" })).toEqual({ error: "Ngày giữ chỗ phải từ hôm nay trở đi" });
    expect(await O.supplierRespond({ token, serviceId: s.id, reply: "CONFIRM", bookingRef: "KS-998877" })).toEqual({ ok: true });
    expect((await texts(b, opsU)).at(-1)).toMatch(/xác nhận: Hotel A · mã KS-998877/);
    const form = { category: "HOTEL", description: "Hotel A", unitPrice: "500000", quantity: "2", supplierId: supA, note: "tầng cao", statusWas: "REQUESTED", bookingRefWas: "", holdUntilWas: "", bookingRef: "", holdUntil: "" };
    expect(await as(opsU, () => B.saveService(b, s.id, {}, fd({ ...form, status: "REQUESTED" })))).toMatchObject({ ok: true });
    expect((await svcs(b)).map((x) => [x.st, x.br, x.note])).toEqual([["BOOKED", "KS-998877", "tầng cao"]]);
    expect((await as(opsU, () => B.saveService(b, s.id, {}, fd({ ...form, status: "ON_HOLD" })))).error).toMatch(/NCC vừa trả lời/);
    expect((await patch(b, s.id, { status: "WAITLIST", statusWas: "REQUESTED" })).error).toMatch(/NCC vừa trả lời/);
  });
  it("form mở từ trước: đơn giá, ghi chú người khác vừa sửa trên bảng được giữ; cùng sửa một ô thì báo, không đè", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    const one = async () => (await db()).services.find((x) => x.id === s.id)!;
    const o = await one();
    const opened = { category: o.category, description: o.description, date: o.date ?? "", checkOut: o.checkOut ?? "", unitPrice: String(o.unitPrice), quantity: String(o.quantity), note: o.note ?? "", status: o.status };
    await patch(b, s.id, { unitPrice: 777_000, note: "sales nhờ tầng cao" });
    const save = (x: Record<string, string>) => as(opsU, () => B.saveService(b, s.id, {}, fd({ ...opened, ...x, [OPENED]: JSON.stringify(opened) })));
    expect(await save({ detail: "phòng đôi" })).toMatchObject({ ok: true });
    expect(await one()).toMatchObject({ unitPrice: 777_000, note: "sales nhờ tầng cao", detail: "phòng đôi" });
    const clash = await save({ note: "ghi chú của tôi" });
    expect(clash.error).toMatch(/Chưa lưu.*sales nhờ tầng cao/);
    expect((await one()).note).toBe("sales nhờ tầng cao");
  });
  it("NCC xác nhận từ trang mở sẵn trước lúc dời ngày: không nhận, tải lại xem ngày mới thì nhận", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    await patch(b, s.id, { payee: supA });
    const token = (await as(opsU, () => O.createSupplierRequest(b, supA))).link!.split("/s/")[1];
    const sees = async () => askedKey((await db()).services.find((x) => x.id === s.id)!);
    const seen = await sees();
    await q("UPDATE app.ops_service SET date = date + 30, check_out = check_out + 30, status = 'PENDING' WHERE id = $1", [s.id]);
    expect((await O.supplierRespond({ token, serviceId: s.id, reply: "CONFIRM", bookingRef: "OLD", seen })).error).toMatch(/vừa đổi/);
    expect((await svcs(b)).map((x) => [x.st, x.br])).toEqual([["PENDING", null]]);
    expect((await O.supplierConfirmAll({ token, bookingRef: "OLD", seen: { [s.id]: seen } })).error).toMatch(/vừa đổi/);
    expect(await O.supplierConfirmAll({ token, bookingRef: "NEW", seen: { [s.id]: await sees() } })).toEqual({ ok: true, count: 1 });
    expect((await svcs(b)).map((x) => [x.st, x.br])).toEqual([["BOOKED", "NEW"]]);
  });
  it("dòng Cần đổi / Cần huỷ: không gửi lại yêu cầu mang số cũ, NCC không xác nhận được qua link cũ", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    await patch(b, s.id, { payee: supA });
    const token = (await as(opsU, () => O.createSupplierRequest(b, supA))).link!.split("/s/")[1];
    await add(b, { date: "2027-03-12", checkOut: "2027-03-14" }, await item(b)); await update(b);
    expect((await as(opsU, () => O.createSupplierRequest(b, supA))).error).toMatch(/Bấm Đã đổi|bấm Đã đổi/);
    expect((await O.supplierRespond({ token, serviceId: s.id, reply: "CONFIRM" })).error).toMatch(/đang đổi/);
    await as(salesU, async () => F.removeFormItem(b, await item(b))); await update(b);
    expect((await O.supplierRespond({ token, serviceId: s.id, reply: "CONFIRM" })).error).toMatch(/đang huỷ/);
  });
});

describe("Đổi nhiều dòng một lúc", () => {
  it("không làm sống lại dòng đã huỷ, dòng NCC từ chối, phí huỷ", async () => {
    const b = await mk(); await add(b); await add(b, { description: "Hotel B" }); await add(b, { description: "Hotel C" }); await send(b);
    const [a, x, c] = await svcs(b);
    for (const s of [a, x, c]) await patch(b, s.id, { payee: supA });
    await patch(b, x.id, { status: "CANCELLED" }); await patch(b, c.id, { status: "DECLINED" });
    const r = await patch(b, [a.id, x.id, c.id], { status: "BOOKED" });
    expect(r.count).toBe(1);
    expect([...r.skipped!].sort()).toEqual(["Hotel B (đã huỷ)", "Hotel C (NCC đã từ chối, đổi riêng dòng này)"]);
    expect((await svcs(b)).map((s) => s.st)).toEqual(["BOOKED", "CANCELLED", "DECLINED"]);
    // Một dòng thì được: điều hành chủ ý khôi phục
    expect(await patch(b, x.id, { status: "PENDING" })).toMatchObject({ count: 1 });
  });
  it("điều hành huỷ / xoá dòng sales yêu cầu: sales được báo một tin", async () => {
    const b = await mk(); await add(b); await add(b, { description: "Hotel B" }); await add(b, { description: "Hotel C" }); await send(b);
    const [a, x, c] = await svcs(b);
    await patch(b, [a.id, x.id], { status: "CANCELLED" }); await as(opsU, () => B.deleteService(b, c.id));
    const t = await texts(b, salesU);
    expect(t.filter((s) => /Hotel [AB], Hotel [AB]/.test(s))).toHaveLength(1);
    expect(t.at(-1)).toContain("bỏ dịch vụ sales yêu cầu: Hotel C");
  });
  it("xoá dòng Guide → guide rảnh lại", async () => {
    const b = await mk(); await send(b);
    await as(opsU, () => B.saveService(b, null, {}, fd({ category: "GUIDE", description: "Guide", date: "2027-03-10", quantity: "2", unitPrice: "1", status: "BOOKED", supplierId: `guide:${guide.id}`, assignGuide: "on" })));
    const left = () => q("SELECT 1 FROM app.resource_assignment WHERE booking_id=$1", [b]);
    expect(await left()).toHaveLength(1);
    await as(opsU, async () => B.deleteService(b, (await svcs(b))[0].id));
    expect(await left()).toHaveLength(0);
  });
});

describe("Booking form", () => {
  it("chỉ đổi ghi chú chung / số khách vẫn gửi được và báo đúng điều đã đổi; không đổi gì thì không gửi", async () => {
    const b = await mk(); await add(b, { startTime: "", category: "TRANSPORT", description: "Đón sân bay" }); await send(b);
    expect((await update(b)).error).toMatch(/Không có thay đổi/);
    await as(salesU, () => F.saveFormNote(b, "Khách dị ứng hải sản nặng"));
    expect((await update(b)).version).toBe(2);
    expect((await texts(b, opsU)).at(-1)).toMatch(/v2: ghi chú chung: Khách dị ứng hải sản nặng$/);
    await add(b, { category: "TRANSPORT", description: "Đón sân bay", startTime: "8h30" }, await item(b, "Đón sân bay")); await update(b);
    expect((await svcs(b))[0].time).toBe("08:30");
  });
  it("điều hành chỉ xem bản đã gửi: không sửa, không gửi hộ; sales hỗ trợ được", async () => {
    const b = await mk({ support_sales_id: sales2 }); await add(b); await send(b);
    expect((await as(opsU, async () => F.removeFormItem(b, await item(b)))).error).toMatch(/quyền/);
    expect((await as(opsU, () => F.sendFormUpdate(b))).error).toMatch(/quyền/);
    expect(await as(sales2, async () => F.removeFormItem(b, await item(b)))).toEqual({});
    // Xác nhận cuối: ai đánh dấu được thì cũng tạo, tắt link được
    expect(await as(sales2, () => D.createBookingLink(b, "voucher"))).toMatchObject({ ok: true });
    expect(await as(sales2, () => D.revokeBookingLink(b, "voucher"))).toEqual({ ok: true });
    expect((await as(sales2, () => D.createBookingLink(b, "guide"))).error).toBeTruthy();
  });
});

it("booking mới có hạn chốt dịch vụ 7 ngày trước ngày đến; chốt sát ngày thì từ hôm nay", async () => {
  const { createDirectBooking } = await import("@/app/actions/requests");
  const make = async (days: number, code: string) => {
    const start = addDays(todayISO(), days);
    await as(salesU, () => createDirectBooking({}, fd({ customerName: code, code, source: "Website", startDate: start, endDate: addDays(start, 3), closedAt: todayISO(), adults: "2", children: "0", landTourVN: "1000", landTourIntl: "0", airfare: "0", currency: "USD", fxRate: "25500", nationality: "France" })).catch((e: Error) => { if (!e.message.startsWith("REDIRECT")) throw e; }));
    return (await db()).bookings.find((b) => b.code === code)?.cutOffDate;
  };
  expect(await make(30, "CUT-OFF-30")).toBe(addDays(todayISO(), 23));
  expect(await make(2, "CUT-OFF-2")).toBe(todayISO());
});
