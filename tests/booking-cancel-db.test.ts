import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Vòng đời booking: Huỷ / Khôi phục, trạng thái cọc theo tiền, khoá tour đã hoàn tất, sửa đè nhau */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { cancelBooking, restoreBooking } from "@/app/actions/booking-cancel";
import * as B from "@/app/actions/bookings";
import { voidTxn } from "@/app/actions/finance";
import * as P from "@/app/actions/ops-pending";
import { confirmCustomerPayments, flagCustomerPayments } from "@/app/actions/payment-confirm";
import * as R from "@/app/actions/payment-requests";
import { refundCustomer } from "@/app/actions/refunds";
import { saveSupplier } from "@/app/actions/suppliers";
import { cancelFeeOf } from "@/lib/domain/cancel-policy";
import { computeView, db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { depositState } from "@/lib/domain/booking-state";
import { addDays, todayISO } from "@/lib/domain/dates";
import { opsTasks } from "@/lib/domain/ops-tasks";
import { selectableSupplier } from "@/lib/domain/suppliers";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const T = todayISO();
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const U = {} as Record<"admin" | "manager" | "sales" | "sales2" | "ops" | "acc", User>;
let sup = "", sup2 = "", fund = "", n = 0;

async function mk(extra: Record<string, unknown> = {}) {
  const c: Record<string, unknown> = { code: `LIFE-${++n}`, customer_name: "Khach", sales_id: U.sales.id, ops_owner_id: U.ops.id, adults: 2, closed_at: T, start_date: addDays(T, 30), end_date: addDays(T, 34), land_tour_vn: 20_000_000, ops_status: "IN_PROGRESS", ...extra };
  const k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.booking (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
}
const svc = async (bookingId: string, status = "BOOKED", o: Record<string, unknown> = {}) => {
  const c: Record<string, unknown> = { booking_id: bookingId, category: "HOTEL", description: `KS ${status}`, unit_price: 4_000_000, quantity: 1, status, supplier_id: sup, supplier_name: "NCC", ...o };
  const k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.ops_service (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
};
const pay = (who: User, b: string, amount: number, kind = "DEPOSIT", o: Record<string, string> = {}) =>
  actAs(who.id, () => B.addPayment(b, {}, fd({ date: T, currency: "VND", originalAmount: String(amount), kind, accountId: fund, confirm: "on", ...o })));
const cancel = (b: string, fee: number, who = U.sales, reason = "PLAN") => actAs(who.id, () => cancelBooking(b, {}, fd({ reason, fee: String(fee), note: "Hoãn" })));
const view = async (b: string) => computeView(await db(), (await getBooking(b))!);
const st = (id: string) => q<{ st: string; pa: string | null }>("SELECT status st, pending_action pa FROM app.ops_service WHERE id = $1", [id]).then((r) => r[0]);
const edit = async (b: string, patch: Record<string, string>, who = U.sales, was?: Record<string, unknown>) => {
  const x = (await getBooking(b))!;
  const base = { code: x.code, customerName: x.customerName, startDate: x.startDate, endDate: x.endDate, closedAt: x.closedAt, adults: x.adults, children: x.children, landTourVN: x.landTourVN, landTourIntl: x.landTourIntl, airfare: x.airfare, currency: x.currency ?? "VND", fxRate: x.fxRate ?? 1, note: x.note };
  const w = was ?? base;
  const form = Object.fromEntries(Object.entries({ ...w, ...patch }).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
  return actAs(who.id, () => B.updateBooking(b, {}, fd({ ...form, was: JSON.stringify(w) })));
};
const snap = async (b: string) => { const x = (await getBooking(b))!; return { code: x.code, customerName: x.customerName, startDate: x.startDate, endDate: x.endDate, closedAt: x.closedAt, adults: x.adults, children: x.children, landTourVN: x.landTourVN, landTourIntl: x.landTourIntl, airfare: x.airfare, currency: x.currency ?? "VND", fxRate: x.fxRate ?? 1, note: x.note }; };

const refund = async (b: string, amount: number) => expect(await actAs(U.acc.id, () => refundCustomer(b, {}, fd({ date: T, currency: "VND", originalAmount: String(amount), note: "Hoàn huỷ tour", accountId: fund })))).toEqual({ ok: true });
beforeAll(async () => {
  const d = await db();
  const pick = (role: string, team?: string) => d.users.filter((u) => u.active && u.role === role && (!team || (u.teams ?? []).includes(team as never)));
  Object.assign(U, { admin: pick("ADMIN")[0], manager: pick("MANAGER")[0], sales: pick("SALES", "SALES")[0], sales2: pick("SALES", "SALES")[1], ops: pick("OPERATOR", "OPS")[0], acc: pick("ACCOUNTANT")[0] });
  fund = d.finAccounts.find((a) => a.active && a.currency === "VND")!.id;
  [sup, sup2] = d.suppliers.filter((s) => selectableSupplier(s)).map((s) => s.id);
}, 120_000);
beforeEach(async () => { await q("DELETE FROM app.notification"); });

describe("trạng thái cọc theo tiền đã xác nhận", () => {
  it("sales báo → chờ; Kế toán báo chưa thấy → chưa cọc; xác nhận → đã cọc; huỷ khoản → lại chưa cọc; trả đủ một lần cũng là đã cọc", async () => {
    const b = await mk({ ops_status: "NOT_SENT" });
    const state = async () => depositState((await view(b)).finance);
    expect(await state()).toBe("NONE");
    await pay(U.sales, b, 6_000_000);
    expect(await state()).toBe("WAITING");
    const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
    await actAs(U.acc.id, () => flagCustomerPayments([id], "Chưa thấy"));
    expect(await state()).toBe("NONE");
    await actAs(U.acc.id, () => confirmCustomerPayments([{ id, accountId: fund }]));
    expect(await state()).toBe("PAID");
    await actAs(U.admin.id, () => voidTxn({ id }, "Nhầm"));
    expect(await state()).toBe("NONE");
    await pay(U.acc, b, 20_000_000, "BALANCE");
    expect(await state()).toBe("PAID");
  });
});

describe("huỷ booking", () => {
  it("chưa đụng NCC huỷ luôn, đã gửi / đặt thành Cần huỷ; doanh thu = phí huỷ, còn lại phải hoàn; điều hành + Kế toán có việc", async () => {
    const b = await mk();
    const [booked, asked, pending, self, fee] = [await svc(b), await svc(b, "REQUESTED"), await svc(b, "PENDING"), await svc(b, "BOOKED", { self_booked: true, unit_price: 0, supplier_id: null }), await svc(b, "BOOKED", { category: "CANCELLATION", description: "Phí huỷ cũ", unit_price: 100_000 })];
    await pay(U.acc, b, 6_000_000);
    expect(await cancel(b, 2_000_000)).toMatchObject({ ok: true });
    expect([await st(booked), await st(asked), await st(pending), await st(self), await st(fee)].map((x) => `${x.st} ${x.pa ?? ""}`.trim())).toEqual(["BOOKED CANCEL", "REQUESTED CANCEL", "CANCELLED", "CANCELLED", "BOOKED"]);
    const bk = (await getBooking(b))!;
    expect(bk).toMatchObject({ status: "CANCELLED", cancelReason: "PLAN", cancelNote: "Hoãn", cancelFee: 2_000_000, cancelledAt: T, cancelledById: U.sales.id });
    const f = (await view(b)).finance;
    expect([f.revenue, f.receivable, f.refundDue, f.paid]).toEqual([2_000_000, 0, 4_000_000, 6_000_000]);
    const d = await db();
    const task = opsTasks([{ booking: bk, services: d.services.filter((s) => s.bookingId === b), deadlines: [] }], T);
    expect(task.map((t) => [t.kind, t.detail])).toEqual([["CANCEL", "Huỷ với NCC: KS BOOKED, KS REQUESTED"]]);
    const told = await q<{ user_id: string; text: string }>("SELECT user_id, text FROM app.notification WHERE booking_id = $1", [b]);
    expect(told.find((x) => x.user_id === U.ops.id)?.text).toMatch(/2 dịch vụ cần huỷ với NCC/);
    expect(told.find((x) => x.user_id === U.acc.id)?.text).toMatch(/phải hoàn khách 4\.000\.000đ/);
    // Không còn đợt phải thu
    expect(f.dues).toEqual([]);
    // Hoàn khách xong → hết nợ, doanh thu vẫn là phí huỷ
    await refund(b, 4_000_000);
    expect((await view(b)).finance).toMatchObject({ revenue: 2_000_000, refundDue: 0, paid: 2_000_000 });
  });

  it("lý do bắt buộc, phí huỷ không quá số đã trả; Kế toán và sales khác không huỷ được; bấm lại là sửa phí huỷ", async () => {
    const b = await mk();
    const s = await svc(b);
    expect((await actAs(U.sales.id, () => cancelBooking(b, {}, fd({ fee: "0" })))).fieldErrors?.reason).toBeTruthy();
    expect((await cancel(b, 1)).fieldErrors?.fee).toMatch(/chưa trả/);
    expect((await cancel(b, 0, U.acc)).error).toMatch(/quyền/);
    expect((await cancel(b, 0, U.sales2)).error).toMatch(/quyền/);
    expect((await getBooking(b))!.status).toBe("ACTIVE");
    await pay(U.sales, b, 5_000_000); // đang chờ xác nhận vẫn tính là khách đã trả
    expect((await cancel(b, 5_000_001)).fieldErrors?.fee).toMatch(/5\.000\.000/);
    expect(await cancel(b, 5_000_000)).toMatchObject({ ok: true });
    expect(await cancel(b, 1_000_000, U.manager, "HEALTH")).toMatchObject({ ok: true });
    expect(await getBooking(b)).toMatchObject({ cancelFee: 1_000_000, cancelReason: "HEALTH", cancelledById: U.sales.id });
    expect((await st(s)).pa).toBe("CANCEL");
  });

  it("USD: phí huỷ và phần hoàn tính theo USD khách trả, chênh tỷ giá không thành khoản nợ, vào lãi theo phần giữ lại", async () => {
    const b = await mk({ currency: "USD", fx_rate: 25_000, land_tour_vn: 1000 });
    await pay(U.acc, b, 300, "DEPOSIT", { currency: "USD", fxRate: "25400" });
    await cancel(b, 300);
    expect((await view(b)).finance).toMatchObject({ revenue: 7_620_000, refundDue: 0 });
    await cancel(b, 100);
    expect((await view(b)).finance).toMatchObject({ revenue: 2_540_000, refundDue: 5_000_000 });
  });

  it("đề nghị thanh toán: chờ lập lệnh thì rút (đề nghị gộp chỉ gỡ khoản của booking huỷ), đã lập lệnh thì báo Kế toán", async () => {
    const b = await mk(), other = await mk();
    const [s1, s2, s3, o1] = [await svc(b), await svc(b, "BOOKED", { supplier_id: sup2 }), await svc(b, "BOOKED"), await svc(other)];
    const req = async (...ids: string[]) => (await actAs(U.ops.id, () => R.createPaymentRequest({ items: ids.map((serviceId) => ({ serviceId, amount: 4_000_000 })), kind: "FULL" }))).id!;
    const [merged, alone, ordered] = [await req(s1, o1), await req(s2), await req(s3)];
    await actAs(U.acc.id, () => R.markOrdered([ordered], { confirmUnverified: true }));
    await q("DELETE FROM app.notification");
    await cancel(b, 0);
    const row = async (id: string) => (await q<{ status: string; amount: number; n: number; why: string | null }>("SELECT status, amount::int AS amount, reject_reason AS why, (SELECT count(*)::int FROM app.payment_request_line WHERE request_id = r.id) AS n FROM app.payment_request r WHERE id = $1", [id]))[0];
    expect(await row(merged)).toMatchObject({ status: "PENDING", amount: 4_000_000, n: 1 });
    expect(await row(alone)).toMatchObject({ status: "REJECTED", why: expect.stringMatching(/huỷ/) });
    expect(await row(ordered)).toMatchObject({ status: "ORDERED" });
    expect((await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1", [U.acc.id])).some((x) => /đã lập lệnh chi/.test(x.text))).toBe(true);
    // Đang Cần huỷ thì không gửi đề nghị mới cho dòng đó
    expect((await actAs(U.ops.id, () => R.createPaymentRequest({ items: [{ serviceId: s2, amount: 1 }], kind: "FULL" }))).error).toMatch(/Cần huỷ/);
  });

  it("dịch vụ huỷ sau khi gửi đề nghị: không lập lệnh được; tiền đã đi thì vẫn ghi được khi xác nhận", async () => {
    const b = await mk(), s = await svc(b);
    const { id } = await actAs(U.ops.id, () => R.createPaymentRequest({ items: [{ serviceId: s, amount: 4_000_000 }], kind: "FULL" }));
    await q("UPDATE app.ops_service SET pending_action = 'CANCEL' WHERE id = $1", [s]);
    expect((await actAs(U.acc.id, () => R.markOrdered([id!]))).error).toMatch(/đã huỷ/);
    await q("UPDATE app.ops_service SET pending_action = NULL WHERE id = $1", [s]);
    expect(await actAs(U.acc.id, () => R.markOrdered([id!], { confirmUnverified: true }))).toEqual({ count: 1 });
    // Đổi tình trạng Huỷ trên bảng → Kế toán được báo dừng lệnh
    await q("DELETE FROM app.notification");
    await actAs(U.ops.id, () => B.patchServices(b, [s], { status: "CANCELLED" }));
    expect((await q("SELECT 1 FROM app.notification WHERE user_id = $1", [U.acc.id])).length).toBe(1);
    expect((await actAs(U.acc.id, () => R.markPaid([id!], { date: T, accountId: fund }))).error).toMatch(/đã huỷ/);
    expect(await actAs(U.acc.id, () => R.markPaid([id!], { date: T, accountId: fund }, true))).toEqual({ count: 1 });
  });

  it("chính sách huỷ của NCC: lưu ở hồ sơ, phí huỷ theo mốc vào Chi; mở form cũ không xoá mốc vừa nhập", async () => {
    const form = (o: Record<string, string> = {}) => { const f = fd({ name: "NCC có chính sách", address: "", legalName: "", taxCode: "", website: "", paymentTerms: "", note: "", paymentDays: "", depositPct: "", ...o }); f.append("types", "HOTEL"); return f; };
    const save = (id: string | undefined, o: Record<string, string> = {}) => actAs(U.manager.id, () => saveSupplier(id, {}, form(o)));
    expect((await save(undefined, { cancelPolicy: "14:100,7:50" })).fieldErrors?.cancelPolicy).toContain("bằng hoặc cao hơn");
    const id = (await save(undefined, { cancelPolicy: "7:100,14:50" })).id!;
    const policy = async () => (await db()).suppliers.find((x) => x.id === id)!.cancelPolicy;
    expect(await policy()).toEqual([{ under: 14, pct: 50 }, { under: 7, pct: 100 }]);
    // Form không có ô này (kết nối AI) giữ nguyên; người khác mở form từ trước khi có chính sách rồi lưu cũng không xoá
    expect(await save(id)).toMatchObject({ ok: true });
    expect(await save(id, { cancelPolicy: "", note: "x", __opened: JSON.stringify({ name: "NCC có chính sách", address: "", legalName: "", taxCode: "", website: "", paymentTerms: "", note: "", paymentDays: "", depositPct: "", cancelPolicy: "" }) })).toMatchObject({ ok: true });
    expect((await policy())?.length).toBe(2);

    // KS 4 triệu còn 10 ngày: 50%; tour 6 triệu còn 3 ngày: 100%; NCC khác chưa có chính sách, đã trả 1 triệu
    const b = await mk();
    const [s1, s2, s3] = [await svc(b, "BOOKED", { supplier_id: id, date: addDays(T, 10) }), await svc(b, "BOOKED", { supplier_id: id, date: addDays(T, 3), unit_price: 6_000_000 }), await svc(b, "BOOKED", { date: addDays(T, 3) })];
    await actAs(U.acc.id, () => B.paySupplier(b, s3, {}, fd({ date: T, amount: "1000000", accountId: fund, confirmUnverified: "on" })));
    await cancel(b, 0);
    const d = await db();
    const fees = [s1, s2, s3].map((x) => { const s = d.services.find((y) => y.id === x)!; return { id: x, fee: cancelFeeOf(s, d.suppliers.find((y) => y.id === s.supplierId)?.cancelPolicy, x === s3 ? 1_000_000 : 0, T).fee }; });
    expect(fees.map((x) => x.fee)).toEqual([2_000_000, 6_000_000, 1_000_000]);
    expect(await actAs(U.ops.id, () => P.resolveCancels(b, fees))).toEqual({ count: 3 });
    expect((await view(b)).finance).toMatchObject({ cost: 9_000_000, supplierPaid: 1_000_000, supplierDue: 8_000_000, supplierOver: 0 });
    expect(await save(id, { cancelPolicy: "" })).toMatchObject({ ok: true });
    expect(await policy()).toBeFalsy();
  });

  it("huỷ xong với NCC → hoàn tất được dù không còn dịch vụ; hoàn khách sau đó vẫn trừ vào lãi tour", async () => {
    const b = await mk();
    const ids = [await svc(b), await svc(b, "REQUESTED")];
    await pay(U.acc, b, 6_000_000);
    await cancel(b, 6_000_000);
    expect((await actAs(U.ops.id, () => B.completeOps(b))).error).toMatch(/Cần huỷ/);
    expect(await actAs(U.ops.id, () => P.resolveCancels(b, ids.map((id) => ({ id, fee: 0 }))))).toEqual({ count: 2 });
    expect(await actAs(U.ops.id, () => B.completeOps(b))).toMatchObject({ ok: true });
    expect((await cancel(b, 0)).error).toMatch(/hoàn tất/);
    const { tourProfit } = await import("@/lib/domain/finance/reports");
    const profit = async () => tourProfit((await getBooking(b))!, (await view(b)).finance).revenue;
    expect(await profit()).toBe(6_000_000);
    await refund(b, 5_000_000);
    expect(await profit()).toBe(1_000_000);
  });

  it("chưa gửi điều hành: huỷ hết dịch vụ dự kiến, giữ cọc vẫn là doanh thu", async () => {
    const b = await mk({ ops_status: "NOT_SENT", ops_owner_id: null });
    const s = await svc(b);
    await pay(U.acc, b, 3_000_000);
    await cancel(b, 3_000_000);
    expect(await st(s)).toEqual({ st: "CANCELLED", pa: null });
    expect((await view(b)).finance).toMatchObject({ revenue: 3_000_000, cost: 0, profit: 3_000_000 });
  });
});

describe("khôi phục", () => {
  it("trả đúng từng dòng về trước khi huỷ; dòng đã huỷ với NCC về Chưa đặt", async () => {
    const b = await mk();
    const [booked, done, pending, was] = [await svc(b), await svc(b, "REQUESTED"), await svc(b, "PENDING"), await svc(b, "BOOKED", { pending_action: "CHANGE", pending_detail: JSON.stringify({ version: 2, quantity: 3 }) })];
    await cancel(b, 0);
    await actAs(U.ops.id, () => P.resolveCancel(b, done, 0));
    expect(await actAs(U.sales.id, () => restoreBooking(b))).toMatchObject({ ok: true, notice: expect.stringMatching(/^1 dịch vụ/) });
    expect([await st(booked), await st(done), await st(pending), await st(was)].map((x) => `${x.st} ${x.pa ?? ""}`.trim())).toEqual(["BOOKED", "PENDING", "PENDING", "BOOKED CHANGE"]);
    expect((await db()).services.find((s) => s.id === was)?.pendingDetail).toMatchObject({ quantity: 3 });
    expect(await getBooking(b)).toMatchObject({ status: "ACTIVE" });
    expect((await getBooking(b))!.cancelFee).toBeUndefined();
    expect((await actAs(U.sales.id, () => restoreBooking(b))).error).toMatch(/đang chạy/);
  });
});

describe("khoá tour đã hoàn tất, ngày chốt, sửa đè nhau", () => {
  it("đã hoàn tất: mọi vai trò không đổi ngày / số khách / giá, không huỷ; ghi chú vẫn sửa được", async () => {
    const b = await mk({ start_date: addDays(T, -10), end_date: addDays(T, -6) });
    await svc(b);
    expect(await actAs(U.ops.id, () => B.completeOps(b))).toMatchObject({ ok: true });
    for (const who of [U.sales, U.manager, U.admin]) {
      const r = await edit(b, { startDate: addDays(T, 1), endDate: addDays(T, 5), adults: "5", landTourVN: "60000000" }, who);
      expect(Object.keys(r.fieldErrors ?? {}).sort()).toEqual(["adults", "endDate", "landTourVN", "startDate"]);
      expect((await cancel(b, 0, who)).error).toMatch(/hoàn tất/);
    }
    expect(await edit(b, { note: "Khách khen guide" })).toMatchObject({ ok: true });
  });

  it("khoản chi gắn booking đã hoàn tất: không huỷ được khi chưa mở lại tour", async () => {
    const b = await mk({ start_date: addDays(T, -10), end_date: addDays(T, -6) });
    await svc(b);
    const cat = (await db()).finCategories.find((c) => c.direction === "OUT")!.id;
    const [x] = await q<{ id: string }>("INSERT INTO app.fin_txn (kind, date, amount, category_id, booking_id, created_by_id) VALUES ('EXPENSE', $1, 5000000, $2, $3, $4) RETURNING id", [T, cat, b, U.acc.id]);
    await actAs(U.ops.id, () => B.completeOps(b));
    expect((await actAs(U.admin.id, () => voidTxn({ id: x.id }, "Nhầm"))).error).toMatch(/mở lại tour/);
  });

  it("ngày chốt: không ở tương lai, sales chỉ lùi 7 ngày, quản lý lùi tự do", async () => {
    const b = await mk({ ops_status: "NOT_SENT" });
    expect((await edit(b, { closedAt: addDays(T, 1) }, U.manager)).fieldErrors?.closedAt).toMatch(/hôm nay/);
    expect((await edit(b, { closedAt: addDays(T, -8) })).fieldErrors?.closedAt).toMatch(/7 ngày/);
    expect(await edit(b, { closedAt: addDays(T, -7) })).toMatchObject({ ok: true });
    expect(await edit(b, { closedAt: addDays(T, -60) }, U.manager)).toMatchObject({ ok: true });
    // Ô ngày chốt không đổi thì không kiểm lại
    expect(await edit(b, { note: "x" })).toMatchObject({ ok: true });
  });

  it("tỷ giá lệch quá 5%: lưu được kèm cảnh báo", async () => {
    const b = await mk({ ops_status: "NOT_SENT", currency: "USD", fx_rate: 25_000, land_tour_vn: 1000 });
    const rate = (await db()).settings.usdRate;
    expect((await edit(b, { fxRate: String(Math.round(rate * 1.03)) })).notice).toBeUndefined();
    expect((await edit(b, { fxRate: String(Math.round(rate * 1.2)) })).notice).toMatch(/cao hơn tỷ giá công ty 20%/);
  });

  it("form mở từ trước: ô không đổi giữ bản mới nhất, ô cùng sửa thì báo, đổi tiền tệ thì cả nhóm giá báo", async () => {
    const b = await mk({ ops_status: "NOT_SENT" });
    const was = await snap(b);
    expect(await edit(b, { landTourVN: "30000000", adults: "6" }, U.manager)).toMatchObject({ ok: true });
    expect(await edit(b, { note: "Sales ghi" }, U.sales, was)).toMatchObject({ ok: true });
    expect(await getBooking(b)).toMatchObject({ landTourVN: 30_000_000, adults: 6, note: "Sales ghi" });
    const r = await edit(b, { landTourVN: "25000000" }, U.sales, was);
    expect(r.fieldErrors?.landTourVN).toMatch(/người khác đổi/);
    const was2 = await snap(b);
    await edit(b, { currency: "USD", fxRate: "25000", landTourVN: "1200" }, U.manager);
    expect((await edit(b, { airfare: "2000000" }, U.sales, was2)).fieldErrors?.airfare).toMatch(/người khác đổi/);
  });
});
