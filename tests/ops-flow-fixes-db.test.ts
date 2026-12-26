import { beforeAll, describe, expect, it, vi } from "vitest";

/** Lỗi Booking form ↔ Phiếu điều tour, dời tour, NCC, guide tìm được khi rà 12/2026 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import * as F from "@/app/actions/booking-form";
import * as C from "@/app/actions/booking-cancel";
import * as B from "@/app/actions/bookings";
import * as O from "@/app/actions/ops";
import * as P from "@/app/actions/ops-pending";
import * as Q from "@/app/actions/quotes";
import * as R from "@/app/actions/resources";
import { db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { addDays } from "@/lib/domain/dates";
import { selectableSupplier } from "@/lib/domain/suppliers";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

type Row = { id: string; d: string; date: string; co: string; qty: number; st: string; pa: string | null; sn: string | null; br: string | null };
let admin = "", opsU = "", salesU = "", supA = "", supB = "", guides: { id: string; name: string }[] = [];
let n = 0;
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
async function mk(extra: Record<string, unknown> = {}) {
  const c: Record<string, unknown> = { code: `FLOW-${++n}`, customer_name: "Khach", sales_id: salesU, adults: 2, closed_at: "2027-01-01", start_date: "2027-03-10", end_date: "2027-03-15", ops_status: "NOT_SENT", ...extra };
  const k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.booking (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
}
const add = async (b: string, o: Record<string, string> = {}, id: string | null = null) =>
  expect(await as(() => F.saveFormItem(b, id, {}, fd({ category: "HOTEL", description: "Hotel A", date: "2027-03-10", checkOut: "2027-03-12", units: "2", ...o })))).toMatchObject({ ok: true });
const svcs = (b: string) => q<Row>("SELECT id, description d, date, check_out co, quantity qty, status st, pending_action pa, supplier_name sn, booking_ref br FROM app.ops_service WHERE booking_id=$1 ORDER BY description, date, status", [b]);
const items = (b: string) => q<{ id: string; date: string; co: string }>("SELECT id, date, check_out co FROM app.booking_form_item WHERE booking_id=$1 ORDER BY description", [b]);
const send = (b: string) => as(() => B.sendToOps(b, opsU));
const update = (b: string) => as(() => F.sendFormUpdate(b));
const patch = (b: string, id: string, p: Parameters<typeof B.patchServices>[2]) => as(() => B.patchServices(b, [id], p));
/** Booking đã gửi, Hotel A đã đặt với NCC A */
async function booked() {
  const b = await mk(); await add(b); await send(b);
  const [s] = await svcs(b);
  await patch(b, s.id, { payee: supA }); await patch(b, s.id, { status: "BOOKED" });
  return { b, s: s.id, i: (await items(b))[0].id };
}

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  opsU = d.users.find((u) => u.role === "OPERATOR" && (u.teams ?? []).includes("OPS"))!.id;
  salesU = d.users.find((u) => u.role === "SALES")!.id;
  [supA, supB] = d.suppliers.filter((s) => selectableSupplier(s)).map((s) => s.id);
  guides = d.resources.filter((r) => r.kind === "GUIDE" && r.active);
}, 120_000);

vi.setConfig({ testTimeout: 30_000 }); // mỗi bước là 1 server action thật trên PGlite

describe("Gửi cập nhật Booking form", () => {
  it("bản sau không xoá thay đổi đang chờ của bản trước; quay về giá trị cũ thì bỏ nhãn", async () => {
    const { b, s, i } = await booked();
    await add(b, { date: "2027-03-11", checkOut: "2027-03-13" }, i); await update(b);
    await add(b, { date: "2027-03-11", checkOut: "2027-03-13", units: "3" }, i); await update(b);
    await as(() => P.resolveChange(b, s));
    expect((await svcs(b)).map((x) => [x.date, x.co, x.qty, x.pa])).toEqual([["2027-03-11", "2027-03-13", 6, null]]);

    const t = await booked();
    await add(t.b, { units: "3" }, t.i); await update(t.b);
    expect((await svcs(t.b))[0].pa).toBe("CHANGE");
    await add(t.b, {}, t.i); await update(t.b);
    expect((await svcs(t.b)).map((x) => [x.qty, x.pa, x.st])).toEqual([[4, null, "BOOKED"]]);
  });

  it("dòng điều hành đã huỷ / xoá không mọc lại; sales đổi dòng đó thì thêm lại", async () => {
    const b = await mk(); await add(b); await add(b, { description: "Hotel B" }); await send(b);
    const [s1, s2] = await svcs(b);
    await patch(b, s1.id, { status: "CANCELLED" }); await as(() => B.deleteService(b, s2.id));
    await add(b, { description: "Hotel C" }); await update(b);
    expect((await svcs(b)).map((x) => [x.d, x.st])).toEqual([["Hotel A", "CANCELLED"], ["Hotel C", "PENDING"]]);
    await add(b, { description: "Hotel B", units: "5" }, (await items(b))[1].id); await update(b);
    expect((await svcs(b)).map((x) => x.d)).toContain("Hotel B");
  });
});

describe("dời ngày tour", () => {
  it("Booking form + thay đổi đang chờ dời theo; gửi cập nhật sau đó không dựng lại phiếu", async () => {
    const { b, s, i } = await booked();
    await add(b, { date: "2027-03-11", checkOut: "2027-03-13" }, i); await update(b);
    expect(await as(() => R.shiftTour(b, {}, fd({ newStart: "2027-04-10" })))).toMatchObject({ ok: true });
    expect((await items(b)).map((x) => [x.date, x.co])).toEqual([["2027-04-11", "2027-04-13"]]);
    await as(() => P.resolveChange(b, s));
    expect((await svcs(b)).map((x) => [x.date, x.co])).toEqual([["2027-04-11", "2027-04-13"]]);
  });

  it("booking từ báo giá: dời rồi Gửi cập nhật từ Tính giá không nhân đôi dịch vụ, không mất NCC", async () => {
    await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
    const d = await dbq();
    let tried = 0;
    for (const b of d.bookings.filter((x) => x.acceptedQuoteId && x.opsStatus === "IN_PROGRESS" && x.status !== "CANCELLED")) {
      const live = async () => (await svcs(b.id)).filter((x) => x.st !== "CANCELLED");
      const before = await live();
      if (!before.length || !d.quoteLines.some((l) => l.quoteId === b.acceptedQuoteId)) continue;
      tried++;
      const c0 = await as(() => Q.quoteOpsChanges(b.acceptedQuoteId!));
      await as(() => R.shiftTour(b.id, {}, fd({ newStart: addDays(b.startDate, 7) })));
      expect((await as(() => Q.quoteOpsChanges(b.acceptedQuoteId!)))?.counts).toEqual(c0?.counts);
      await as(() => Q.pushQuoteToOps(b.acceptedQuoteId!));
      const after = await live();
      expect([after.length, after.filter((x) => x.sn).length]).toEqual([before.length, before.filter((x) => x.sn).length]);
    }
    expect(tried).toBeGreaterThan(0);
  }, 60_000);

  it("sales đổi ngày đến trước khi gửi điều hành: dịch vụ đã soạn (cả đêm trước tour) dời theo; dòng đã nhập đúng ngày mới giữ nguyên", async () => {
    const b = await mk(); await add(b); await add(b, { description: "Đêm trước tour" }); await add(b, { description: "Nhập sẵn ngày mới" });
    await q("UPDATE app.booking_form_item SET date = '2027-03-08', check_out = '2027-03-10' WHERE booking_id = $1 AND description = 'Đêm trước tour'", [b]);
    await q("UPDATE app.booking_form_item SET date = '2027-04-12', check_out = '2027-04-13' WHERE booking_id = $1 AND description = 'Nhập sẵn ngày mới'", [b]);
    const bk = (await getBooking(b))!;
    const r = await as(() => B.updateBooking(b, {}, fd({ code: bk.code, customerName: "Khach", startDate: "2027-04-10", endDate: "2027-04-15", closedAt: "2027-01-01", adults: "2", children: "0", landTourVN: "0", landTourIntl: "0", airfare: "0" })));
    expect(r.notice).toContain("Dời 2 dịch vụ +31 ngày");
    expect((await items(b)).map((x) => x.date).sort()).toEqual(["2027-04-08", "2027-04-10", "2027-04-12"]);
  });
});

describe("nhà cung cấp", () => {
  it("đổi sang NCC khác: link của NCC cũ không trả lời được nữa; dòng Cần huỷ không gửi yêu cầu lại", async () => {
    const b = await mk(); await add(b); await send(b);
    const [s] = await svcs(b);
    await patch(b, s.id, { payee: supA });
    const token = (await as(() => O.createSupplierRequest(b, supA))).link!.split("/s/")[1];
    await patch(b, s.id, { payee: supB }); await patch(b, s.id, { status: "BOOKED" }); await patch(b, s.id, { bookingRef: "B-OK" });
    expect((await O.supplierRespond({ token, serviceId: s.id, reply: "DECLINE" })).error).toBeTruthy();
    expect((await svcs(b)).map((x) => [x.st, x.br])).toEqual([["BOOKED", "B-OK"]]);

    const c = await mk(); await add(c); await send(c);
    const [t] = await svcs(c);
    await patch(c, t.id, { payee: supA }); await as(() => O.createSupplierRequest(c, supA));
    await as(async () => F.removeFormItem(c, (await items(c))[0].id)); await update(c);
    expect((await svcs(c))[0].pa).toBe("CANCEL");
    expect((await as(() => O.createSupplierRequest(c, supA))).error).toBeTruthy();
  });
});

describe("phiếu điều tour", () => {
  it("khách sạn nhập số phòng trước, điền ngày sau: vẫn đủ số phòng", async () => {
    const b = await mk(); await send(b);
    await as(() => B.saveService(b, null, {}, fd({ category: "HOTEL", description: "Z", units: "2", status: "PENDING", unitPrice: "1000000" })));
    const [z] = await svcs(b);
    await patch(b, z.id, { date: "2027-03-10", checkOut: "2027-03-12" });
    expect((await svcs(b))[0].qty).toBe(4);
    await patch(b, z.id, { checkOut: "2027-03-13" });
    expect((await svcs(b))[0].qty).toBe(6);
  });

  it("dòng Guide đổi ngày / đổi người / huỷ booking: lịch phân công đi theo", async () => {
    const b = await mk(); await send(b);
    await as(() => B.saveService(b, null, {}, fd({ category: "GUIDE", description: "Guide", date: "2027-03-10", quantity: "2", status: "PENDING", unitPrice: "1", supplierId: `guide:${guides[0].id}`, assignGuide: "on" })));
    const asg = async () => (await q<{ r: string; f: string; t: string }>("SELECT resource_id r, date_from f, date_to t FROM app.resource_assignment WHERE booking_id=$1", [b])).map((x) => [guides.findIndex((g) => g.id === x.r), x.f, x.t]);
    const [s] = await svcs(b);
    expect(await asg()).toEqual([[0, "2027-03-10", "2027-03-11"]]);
    await patch(b, s.id, { date: "2027-03-13" });
    expect(await asg()).toEqual([[0, "2027-03-13", "2027-03-14"]]);
    await patch(b, s.id, { payee: `guide:${guides[1].id}` });
    expect(await asg()).toEqual([[1, "2027-03-13", "2027-03-14"]]);
    // Booking huỷ → guide rảnh lại
    const free = async () => (await as(async () => R.assignResource(await mk({ ops_status: "IN_PROGRESS" }), {}, fd({ resourceId: guides[1].id, dateFrom: "2027-03-13", dateTo: "2027-03-13", note: "" })))).warning;
    expect(await free()).toContain("trùng ngày");
    await q("DELETE FROM app.resource_assignment WHERE booking_id <> $1 AND resource_id = $2", [b, guides[1].id]);
    await as(() => C.cancelBooking(b, {}, fd({ reason: "PLAN", fee: "0" })));
    expect(await free()).toBeUndefined();
  });

  it("phân công guide: dòng khác còn cần thì giữ; huỷ rồi khôi phục thì phân công lại; đổi số ngày giữ ghi chú", async () => {
    const g = guides[2] ?? guides[0];
    await q("DELETE FROM app.resource_assignment WHERE resource_id = $1", [g.id]);
    const b = await mk(); await send(b);
    const line = (description: string) => as(() => B.saveService(b, null, {}, fd({ category: "GUIDE", description, date: "2027-03-10", quantity: "1", status: "PENDING", unitPrice: "1", supplierId: `guide:${g.id}`, assignGuide: "on" })));
    await line("Guide"); await line("Phụ cấp");
    const asg = () => q<{ f: string; t: string; note: string | null }>("SELECT date_from f, date_to t, note FROM app.resource_assignment WHERE booking_id=$1", [b]);
    const [main, extra] = await svcs(b);
    expect(await asg()).toHaveLength(1);
    await patch(b, extra.id, { status: "CANCELLED" });
    expect(await asg()).toHaveLength(1);
    await q("UPDATE app.resource_assignment SET note = 'Đón 5h' WHERE booking_id = $1", [b]);
    await patch(b, main.id, { quantity: 3 });
    expect(await asg()).toEqual([{ f: "2027-03-10", t: "2027-03-12", note: "Đón 5h" }]);
    await patch(b, main.id, { status: "CANCELLED" });
    expect(await asg()).toHaveLength(0);
    await patch(b, main.id, { status: "BOOKED" });
    expect((await asg()).map((x) => [x.f, x.t])).toEqual([["2027-03-10", "2027-03-12"]]);
  });

  it("khôi phục booking huỷ mà code đã cấp cho booking khác: báo lỗi rõ, không vỡ trang", async () => {
    const b = await mk({ code: "SAMECODE" });
    await as(() => C.cancelBooking(b, {}, fd({ reason: "PLAN", fee: "0" })));
    await mk({ code: "SAMECODE" });
    expect((await as(() => C.restoreBooking(b))).error).toContain("SAMECODE");
  });
});

it("nhật ký điều hành: việc app tự ghi tách khỏi ghi chú người viết", async () => {
  const b = await mk({ ops_status: "NOT_SENT" });
  await send(b);
  expect(await as(() => B.addOpsLog(b, {}, fd({ content: "Khách xin đón sớm" })))).toMatchObject({ ok: true });
  const logs = (await db()).opsLogs.filter((l) => l.bookingId === b);
  expect(logs.filter((l) => l.manual).map((l) => l.content)).toEqual(["Khách xin đón sớm"]);
  expect(logs.some((l) => !l.manual && /gửi điều hành/i.test(l.content))).toBe(true);
  expect(typeof logs[0].createdAt).toBe("string");
});
