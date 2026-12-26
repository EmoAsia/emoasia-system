import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Lỗi tiền tìm được khi rà 12/2026: trả hai lần, xoá mất giao dịch, hoa hồng đã chốt bị đổi, quyền huỷ / trả NCC… */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as IV from "@/app/actions/invoice";
import * as OD from "@/app/actions/ops-docs";
import * as OP from "@/app/actions/ops-pending";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import * as PR from "@/app/actions/payment-requests";
import { sendFormVersion } from "@/lib/data/booking-form";
import { computeView, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { fundBalances } from "@/lib/domain/finance/txn";
import { outstandingBySupplier } from "@/lib/domain/supplier-ledger";
import type { User } from "@/lib/domain/types";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { noInvoiceFee } from "./no-fee";

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const D = "2026-12-20";
const M = 1_000_000;
let U: Record<"acc" | "sales" | "s2" | "s3" | "ops", User>;
let sup = "";
/** Quỹ VND / USD: tiền thật vào ra phải ghi quỹ */
let F = "", FU = "";
let n = 0;

async function insert(table: string, v: Record<string, unknown>) {
  const k = Object.keys(v);
  return (await q<{ id: string }>(`INSERT INTO app.${table} (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(v)))[0].id;
}
const booking = (o: Record<string, unknown> = {}) => insert("booking", {
  code: `ZZ-${++n}-TEST`, customer_name: "Khach", sales_id: U.sales.id, adults: 2, closed_at: "2026-12-01", start_date: "2027-03-01", end_date: "2027-03-05",
  ops_status: "IN_PROGRESS", ops_owner_id: U.ops.id, land_tour_vn: 20 * M, currency: "VND", fx_rate: 1, ...o,
});
const service = (b: string, price: number, o: Record<string, unknown> = {}) =>
  insert("ops_service", { booking_id: b, category: "HOTEL", description: "KS", supplier_id: sup, supplier_name: "NCC", status: "BOOKED", unit_price: price, quantity: 1, ...o });
const fund = (name: string, currency: string, bal = 0) => insert("fin_account", { name, kind: "BANK", currency, opening_balance: bal, active: true });
const view = async (id: string) => { const d = await db(); return computeView(d, d.bookings.find((x) => x.id === id)!); };
const paid = async (sv: string) => Number((await q<{ s: number }>("SELECT coalesce(sum(amount),0) s FROM app.fin_txn WHERE ops_service_id=$1 AND voided_at IS NULL", [sv]))[0].s);
const balance = async (id: string, rate = 25_500) => { const d = await db(); return fundBalances(d.finAccounts.filter((a) => a.id === id), d.finTxns, rate)[0].balance; };
/** Điều hành gửi đề nghị trả đủ → id đề nghị */
async function request(sv: string, amount: number) {
  S.user = U.ops;
  const r = await PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: sv, amount }] });
  S.user = U.acc;
  return r.id!;
}
const pay = (b: string, sv: string, amount: number, extra = {}) => BK.paySupplier(b, sv, {}, fd({ date: D, amount, accountId: F, confirmUnverified: "on", ...extra }));

beforeAll(async () => {
  await db();
  await noInvoiceFee();
  const mk = async (role: string, teams: string[]) => {
    const id = await insert("app_user", { email: `zz${++n}@x`, name: `U${n}`, role, teams, rate_solo: 0.05, rate_pair_main: 0.03, rate_pair_sub: 0.02 });
    return (await db()).users.find((u) => u.id === id)!;
  };
  U = { acc: await mk("ACCOUNTANT", []), sales: await mk("SALES", ["SALES"]), s2: await mk("SALES", ["SALES"]), s3: await mk("SALES", ["SALES"]), ops: await mk("OPERATOR", ["OPS"]) };
  sup = await insert("supplier", { name: "ZZ NCC" });
  F = await fund("ZZ quỹ VND", "VND");
  FU = await fund("ZZ quỹ USD", "USD");
}, 120_000);
afterEach(() => vi.useRealTimers());

vi.setConfig({ testTimeout: 30_000 }); // mỗi bước là 1 server action thật trên PGlite

describe("không trả NCC hai lần", () => {
  it("đề nghị còn mở → trả thẳng bị chặn; Đã chi rồi thì cũng không trả thêm", async () => {
    const b = await booking(), sv = await service(b, 10 * M);
    const id = await request(sv, 10 * M);
    await PR.markOrdered([id], { confirmUnverified: true });
    expect(await OD.paySupplierBatch({ date: D, items: [{ serviceId: sv, amount: 10 * M }], accountId: F, confirmUnverified: true })).toMatchObject({ error: expect.stringContaining("đang có đề nghị thanh toán 10.000.000đ") });
    expect((await pay(b, sv, M)).fieldErrors?.amount).toContain("đang có đề nghị");
    expect(await PR.markPaid([id], { date: D, accountId: F })).toEqual({ count: 1 });
    expect((await pay(b, sv, M)).fieldErrors?.amount).toContain("đã trả đủ");
    expect(await paid(sv)).toBe(10 * M);
  });

  it("dịch vụ huỷ sau khi đề nghị → đề nghị tự rút, không chi", async () => {
    const b = await booking(), sv = await service(b, 10 * M);
    const id = await request(sv, 10 * M);
    S.user = U.ops; await BK.patchServices(b, [sv], { status: "CANCELLED" });
    S.user = U.acc;
    expect((await q("SELECT status, reject_reason FROM app.payment_request WHERE id = $1", [id]))[0]).toEqual({ status: "REJECTED", reject_reason: "Đã huỷ “KS”" });
    expect((await PR.markPaid([id], { date: D, accountId: F })).error).toBeTruthy();
    expect(await paid(sv)).toBe(0);
  });

  it("hai người cùng bấm: Đã chi, từ chối, trả lẻ, trả gộp, gửi đề nghị — chỉ một lần có hiệu lực", async () => {
    const b = await booking();
    const [a, c, e, g, h] = [await service(b, 10 * M), await service(b, 10 * M), await service(b, 10 * M), await service(b, 10 * M), await service(b, 10 * M)];
    const id = await request(a, 10 * M);
    const r1 = await Promise.all([PR.markPaid([id], { date: D, accountId: F, confirmUnverified: true }), PR.markPaid([id], { date: D, accountId: F, confirmUnverified: true })]);
    expect(r1.filter((x) => !x.error)).toHaveLength(1);
    expect(await paid(a)).toBe(10 * M);

    const id2 = await request(c, 10 * M);
    await Promise.all([PR.markPaid([id2], { date: D, accountId: F, confirmUnverified: true }), PR.rejectRequests([id2], "trùng")]);
    const st = (await q("SELECT status FROM app.payment_request WHERE id=$1", [id2]))[0].status;
    expect([st, await paid(c)]).toEqual(st === "PAID" ? ["PAID", 10 * M] : ["REJECTED", 0]);

    await Promise.all([pay(b, e, 10 * M), pay(b, e, 10 * M)]);
    expect(await paid(e)).toBe(10 * M);
    const batch = () => OD.paySupplierBatch({ date: D, items: [{ serviceId: g, amount: 10 * M }], accountId: F, confirmUnverified: true });
    await Promise.all([batch(), batch()]);
    expect(await paid(g)).toBe(10 * M);

    S.user = U.ops;
    const ask = () => PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: h, amount: 10 * M }] });
    const r2 = await Promise.all([ask(), ask()]);
    expect(r2.filter((x) => x.id)).toHaveLength(1);
  });

  it("guide chi từ tạm ứng cũng không quá tiền dịch vụ", async () => {
    const b = await booking(), sv = await service(b, 2 * M);
    const g = await insert("resource", { kind: "GUIDE", name: "G" });
    S.user = U.acc;
    const spend = () => FI.saveTxn({}, fd({ kind: "GUIDE_SPEND", date: D, amount: 2 * M, serviceId: sv, resourceId: g }));
    expect(await spend()).toMatchObject({ ok: true });
    expect((await spend()).fieldErrors?.amount).toContain("đã trả đủ");
  });

  it("D26: điều hành không ghi trả NCC trực tiếp", async () => {
    const b = await booking(), sv = await service(b, 10 * M);
    S.user = U.ops;
    expect((await pay(b, sv, M)).error).toContain("Đề nghị thanh toán");
    expect(await OD.paySupplierBatch({ date: D, items: [{ serviceId: sv, amount: M }], accountId: F, confirmUnverified: true })).toHaveProperty("error");
    expect(await paid(sv)).toBe(0);
  });
});

describe("không mất giao dịch tiền", () => {
  it("xoá dịch vụ đã chi / đang đề nghị → chặn, số dư quỹ giữ nguyên", async () => {
    const f = await fund("ZZ xoá", "VND", 50 * M);
    const b = await booking(), sv = await service(b, 10 * M), asked = await service(b, M), free = await service(b, M);
    S.user = U.acc; await pay(b, sv, 10 * M, { accountId: f });
    await request(asked, M);
    S.user = U.ops;
    expect((await BK.deleteService(b, sv)).error).toContain("Huỷ thay vì xoá");
    expect((await BK.deleteService(b, asked)).error).toBeTruthy();
    expect(await BK.deleteService(b, free)).toEqual({});
    expect(await balance(f)).toBe(40 * M);
    // Chặn cả ở DB; xoá cả booking vẫn được
    await expect(q("DELETE FROM app.ops_service WHERE id=$1", [sv])).rejects.toThrow(/fin_txn_service_fk/);
    await q("DELETE FROM app.booking WHERE id=$1", [b]);
    expect(await paid(sv)).toBe(0);
  });

  it("gửi bản Booking form mới bỏ một dòng đang có đề nghị thanh toán → Cần huỷ cho điều hành, không tự huỷ / xoá", async () => {
    const b = await booking();
    const item = await insert("booking_form_item", { booking_id: b, category: "HOTEL", description: "KS", quantity: 1, sort: 1 });
    const sv = await service(b, M, { status: "PENDING", form_item_id: item });
    await request(sv, M);
    await q("DELETE FROM app.booking_form_item WHERE id=$1", [item]);
    await (await sql()).tx((t) => sendFormVersion(t, b, U.sales.id));
    expect((await q("SELECT status, pending_action FROM app.ops_service WHERE id=$1", [sv]))[0]).toEqual({ status: "PENDING", pending_action: "CANCEL" });
  });

  it("D26: sales không huỷ được tiền khách Kế toán đã xác nhận", async () => {
    const b = await booking();
    S.user = U.sales;
    await BK.addPayment(b, {}, fd({ date: D, currency: "VND", originalAmount: 5 * M, kind: "DEPOSIT" }));
    const id = (await q<{ id: string }>("SELECT id FROM app.fin_txn WHERE booking_id=$1", [b]))[0].id;
    S.user = U.acc; await confirmCustomerPayments([{ id, accountId: F }]);
    S.user = U.sales;
    expect((await FI.voidTxn({ id }, "nhầm")).error).toContain("Kế toán");
    expect((await view(b)).finance.paid).toBe(5 * M);
  });
});

describe("số tiền đúng", () => {
  it("tỷ giá gõ 25.500 là 25500; không gõ thì theo tỷ giá booking", async () => {
    const b = await booking({ currency: "USD", fx_rate: 26_000, land_tour_vn: 2000 });
    S.user = U.acc;
    await BK.addPayment(b, {}, fd({ date: D, currency: "USD", originalAmount: "1000", fxRate: "25.500", kind: "DEPOSIT", accountId: FU }));
    expect((await view(b)).finance.paid).toBe(25_500_000);
    const no = (await db()).bookings.find((x) => x.id === b)!.bookingNo;
    await FI.saveTxn({}, fd({ kind: "CUSTOMER_IN", date: D, currency: "USD", amount: 1000, bookingCode: no, accountId: FU, confirm: "on" }));
    expect((await view(b)).finance.paid).toBe(51_500_000);
  });

  it("huỷ invoice → tiền đã gán chuyển cho invoice thay thế", async () => {
    const b = await booking({ currency: "USD", fx_rate: 25_000, land_tour_vn: 1000 });
    S.user = U.acc;
    const i1 = (await IV.createInvoice(b)).id!;
    await BK.addPayment(b, {}, fd({ date: D, currency: "USD", originalAmount: "300", fxRate: "25000", kind: "DEPOSIT", invoiceId: i1, accountId: FU }));
    await IV.voidInvoice(i1, true);
    await IV.createInvoice(b);
    const d = await db();
    const live = bookingInvoiceCalcs(d.bookings.find((x) => x.id === b)!, d.customerInvoices, d.payments, D).filter((x) => x.inv.status !== "VOID");
    expect(live.map((x) => [x.calc.received, x.calc.balanceDue])).toEqual([[300, 700]]);
  });

  it("huỷ nhầm invoice rồi khôi phục: tiền gán lại đúng invoice đó", async () => {
    const b = await booking({ currency: "USD", fx_rate: 25_000, land_tour_vn: 1000 });
    S.user = U.acc;
    const i1 = (await IV.createInvoice(b)).id!, i2 = (await IV.createInvoice(b)).id!;
    await BK.addPayment(b, {}, fd({ date: D, currency: "USD", originalAmount: "300", fxRate: "25000", kind: "DEPOSIT", invoiceId: i1, accountId: FU }));
    await IV.voidInvoice(i1, true); await IV.voidInvoice(i1, false);
    expect((await q("SELECT invoice_id FROM app.fin_txn WHERE booking_id = $1", [b])).map((x) => x.invoice_id)).toEqual([i1]);
    expect(i2).not.toBe(i1);
  });

  it("huỷ dịch vụ đã cọc, NCC giữ cọc làm phí → không đòi trả phí lần nữa", async () => {
    const b = await booking(), sv = await service(b, 10 * M, { pending_action: "CANCEL" });
    S.user = U.acc; await pay(b, sv, 3 * M);
    S.user = U.ops; await OP.resolveCancel(b, sv, 3 * M);
    const d = await db();
    expect(outstandingBySupplier(d.services.filter((s) => s.bookingId === b), d.supplierPayments, d.bookings).reduce((t, g) => t + g.total, 0)).toBe(0);
    const f = (await view(b)).finance;
    expect([f.cost, f.supplierPaid, f.supplierDue]).toEqual([3 * M, 3 * M, 0]);
  });

  it("tiền đã trả cho dịch vụ huỷ không bù nợ của NCC khác", async () => {
    const b = await booking(), x = await service(b, 10 * M);
    await service(b, 5 * M);
    S.user = U.acc; await pay(b, x, 3 * M);
    S.user = U.ops;
    expect((await BK.patchServices(b, [x], { status: "CANCELLED" })).error).toContain("đã trả 3.000.000đ");
    expect(await BK.patchServices(b, [x], { status: "CANCELLED", cancelFee: 0 })).toMatchObject({ count: 1, refund: 3 * M });
    expect((await view(b)).finance.supplierDue).toBe(5 * M);
  });

  it("quỹ USD nhận tiền đổi từ VND: số dư không đổi khi sửa tỷ giá Thông số", async () => {
    const v = await fund("ZZ v", "VND", 100 * M), u = await fund("ZZ u", "USD");
    S.user = U.acc;
    expect(await FI.saveTxn({}, fd({ kind: "TRANSFER", date: D, amount: "51.000.000", currency: "VND", accountId: v, toAccountId: u }))).toMatchObject({ ok: true });
    const at = await balance(u, (await db()).settings.usdRate);
    expect(await balance(u, 30_000)).toBe(at);
  });
});

describe("hoa hồng đã chốt không đổi", () => {
  it("hoàn tất trước ngày về, sau đó đổi tỷ lệ → vẫn số lúc chốt", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-03T05:00:00Z") });
    const b = await booking(); await service(b, 10 * M);
    S.user = U.ops;
    expect(await BK.completeOps(b)).toMatchObject({ ok: true });
    expect((await view(b)).commission.state).toBe("ESTIMATED");
    vi.setSystemTime(new Date("2027-03-10T05:00:00Z"));
    await q("UPDATE app.app_user SET rate_solo = 0.1 WHERE id=$1", [U.sales.id]);
    const c = (await view(b)).commission;
    await q("UPDATE app.app_user SET rate_solo = 0.05 WHERE id=$1", [U.sales.id]);
    expect([c.state, c.main.amount]).toEqual(["FINAL", 500_000]);
  });

  it("tour đã hoàn tất: không đổi / bỏ sales hỗ trợ", async () => {
    const b = await booking({ support_sales_id: U.s2.id }); await service(b, 10 * M);
    S.user = U.ops; await BK.completeOps(b);
    const bk = (await db()).bookings.find((x) => x.id === b)!;
    const edit = (support: string) => BK.updateBooking(b, {}, fd({ code: bk.code, customerName: "Khach", startDate: bk.startDate, endDate: bk.endDate, closedAt: bk.closedAt, adults: 2, children: 0, landTourVN: 20 * M, landTourIntl: 0, airfare: 0, supportSalesId: support }));
    S.user = U.sales;
    expect((await edit(U.s3.id)).fieldErrors?.supportSalesId).toBeTruthy();
    expect((await edit("")).fieldErrors?.supportSalesId).toBeTruthy();
    expect(await edit(U.s2.id)).toMatchObject({ ok: true });
  });
});
