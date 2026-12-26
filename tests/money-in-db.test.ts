import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Tiền khách vào: gán invoice, tạo invoice thêm, xác nhận tiền về (thực nhận / phí / tỷ giá / quỹ), chống ghi trùng — server action thật trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as IV from "@/app/actions/invoice";
import { confirmCustomerPayments, flagCustomerPayments } from "@/app/actions/payment-confirm";
import { incomingRows } from "@/lib/data/customer-pay";
import { computeView, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { fundBalances } from "@/lib/domain/finance/txn";
import type { User } from "@/lib/domain/types";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { noInvoiceFee } from "./no-fee";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
const D = todayISO(), M = 1_000_000;
let U: Record<"acc" | "sales" | "admin", User>, n = 0, usdFund = "", vndFund = "";
const booking = (o: Record<string, unknown> = {}) => insert("booking", {
  code: `MI-${++n}-TEST`, customerName: "Khach", salesId: U.sales.id, adults: 2, closedAt: "2026-12-01", startDate: addDays(D, 60), endDate: addDays(D, 64),
  opsStatus: "NOT_SENT", landTourVN: 1000, currency: "USD", fxRate: 25_500, ...o,
});
const load = async (id: string) => { const d = await db(); const b = d.bookings.find((x) => x.id === id)!; return { d, b, f: computeView(d, b).finance, txns: d.finTxns.filter((t) => t.bookingId === id && !t.voidedAt), views: bookingInvoiceCalcs(b, d.customerInvoices, d.payments, D) }; };
const pay = (b: string, o: Record<string, unknown>) => BK.addPayment(b, {}, fd({ date: D, currency: "USD", fxRate: "25.500", kind: "DEPOSIT", ...o }));
const balance = async (id: string) => { const d = await db(); return fundBalances(d.finAccounts.filter((a) => a.id === id), d.finTxns, 25_500)[0].balance; };
/** Sales báo khoản tiền → id khoản đang chờ */
async function report(b: string, o: Record<string, unknown>) {
  S.user = U.sales;
  expect(await pay(b, o)).toEqual({ ok: true });
  S.user = U.acc;
  return (await load(b)).txns.find((t) => t.needsConfirm)!.id;
}

beforeAll(async () => {
  const d = await db();
  await noInvoiceFee();
  const admin = d.users.find((u) => u.role === "ADMIN")!;
  const mk = async (role: string, teams: string[]) => { const id = await insert("app_user", { email: `mi${++n}@x`, name: `MI${n}`, role, teams }); return (await db()).users.find((u) => u.id === id)!; };
  U = { admin, acc: await mk("ACCOUNTANT", []), sales: await mk("SALES", ["SALES"]) };
  usdFund = await insert("fin_account", { name: "MI Wise", kind: "GATEWAY", currency: "USD", methods: ["MI-Wise"] });
  vndFund = await insert("fin_account", { name: "MI VND", kind: "BANK", currency: "VND" });
}, 120_000);

describe("invoice và tiền khách đã trả", () => {
  it("tạo invoice thứ hai: khoản đã trả vẫn thuộc INV1, nợ không nhân đôi; bản mới chỉ là phần còn thiếu / phát sinh", async () => {
    const b = await booking();
    S.user = U.sales;
    const i1 = (await IV.createInvoice(b)).id!;
    S.user = U.acc;
    // Nút Ghi tiền về chung không gửi invoiceId
    expect(await pay(b, { originalAmount: "300", accountId: usdFund })).toEqual({ ok: true });
    expect((await load(b)).txns[0].invoiceId).toBe(i1);
    S.user = U.sales;
    const i2 = (await IV.createInvoice(b)).id!;
    let v = await load(b);
    expect(v.views.find((x) => x.inv.id === i1)!.calc).toMatchObject({ received: 300, balanceDue: 700 });
    expect(v.views.find((x) => x.inv.id === i2)!.calc.total).toBe(0);
    expect(v.f.receivable).toBe(700 * 25_500);
    // Giá bán tăng 200 USD → invoice mới lấy đúng 200
    await q("UPDATE app.booking SET land_tour_vn = 1200 WHERE id = $1", [b]);
    await IV.deleteInvoice(i2);
    const i3 = (await IV.createInvoice(b)).id!;
    v = await load(b);
    expect(v.views.find((x) => x.inv.id === i3)!.calc.total).toBe(200);
    expect(v.f.receivable).toBe(900 * 25_500);
  });

  it("invoice mặc định theo tiền tệ booking, tổng bằng giá bán", async () => {
    const b = await booking({ currency: "VND", fxRate: 1, landTourVN: 20 * M, adults: 4 });
    S.user = U.sales;
    await IV.createInvoice(b);
    const v = await load(b);
    expect(v.views[0].inv.currency).toBe("VND");
    expect(v.views[0].calc.total).toBe(20 * M);
    const usd = (await IV.createInvoice(await booking({ currency: "VND", fxRate: 1, landTourVN: 25.5 * M }), "USD")).id!;
    expect((await db()).customerInvoices.find((x) => x.id === usd)!.currency).toBe("USD");
  });

  it("đổi invoice của khoản tiền ngay trên dòng, kể cả khi đã xác nhận; người ngoài không đổi được", async () => {
    const b = await booking();
    S.user = U.acc;
    const i1 = (await IV.createInvoice(b)).id!, i2 = (await IV.createInvoice(b)).id!;
    await pay(b, { originalAmount: "300", accountId: usdFund, invoiceId: i1 });
    const t = (await load(b)).txns[0].id;
    S.user = U.sales;
    expect(await IV.assignPaymentInvoice(t, i2)).toEqual({ ok: true });
    expect((await load(b)).txns[0].invoiceId).toBe(i2);
    expect((await IV.assignPaymentInvoice(t, (await IV.createInvoice(await booking())).id!)).error).toBeTruthy();
    S.user = { ...U.sales, id: U.acc.id, role: "OPERATOR" };
    expect((await IV.assignPaymentInvoice(t, i1)).error).toBeTruthy();
  });
});

describe("ghi tiền khách", () => {
  it("trả đủ USD ở tỷ giá khác: hết nợ, quỹ USD đúng số", async () => {
    const b = await booking(), before = await balance(usdFund);
    S.user = U.acc;
    await pay(b, { originalAmount: "1,000.00", fxRate: "24.900", kind: "BALANCE", accountId: usdFund });
    const { f } = await load(b);
    expect([f.paid, f.receivable, f.fxDiff]).toEqual([24_900_000, 0, -600_000]);
    expect(await balance(usdFund) - before).toBe(1000);
  });

  it("số lạ / trùng / ngày tương lai: hỏi lại, tick mới ghi", async () => {
    const b = await booking({ currency: "VND", fxRate: 1, landTourVN: 24 * M });
    S.user = U.acc;
    expect((await pay(b, { originalAmount: "5.000.000", accountId: vndFund })).fieldErrors?.confirm).toContain("Khách chỉ còn phải trả 24.000.000đ");
    expect((await pay(b, { currency: "VND", originalAmount: "6.000.000", accountId: vndFund, date: addDays(D, 1) })).fieldErrors?.date).toBeTruthy();
    expect(await report(b, { currency: "VND", originalAmount: "6.000.000", date: addDays(D, -3) })).toBeTruthy();
    // Kế toán ghi lại đúng khoản sales đã báo
    const again = { currency: "VND", originalAmount: "6.000.000", accountId: vndFund };
    expect((await pay(b, again)).fieldErrors?.confirm).toContain("đang chờ xác nhận");
    const no = (await load(b)).b.bookingNo;
    expect((await FI.saveTxn({}, fd({ kind: "CUSTOMER_IN", date: D, currency: "VND", amount: "6.000.000", bookingCode: no, accountId: vndFund }))).fieldErrors?.confirm).toContain("ghi trùng");
    expect((await load(b)).txns).toHaveLength(1);
    expect(incomingRows(await db(), D).find((x) => x.bookingId === b)!.over).toBe(0);
    // Tick cho cảnh báo này không dùng được cho số khác
    const read = (await pay(b, again)).fieldErrors!.confirm;
    expect((await pay(b, { ...again, originalAmount: "60.000.000", confirm: read })).fieldErrors?.confirm).toContain("Khách chỉ còn");
    expect(await pay(b, { ...again, confirm: read })).toEqual({ ok: true });
    expect((await load(b)).txns).toHaveLength(2);
    // Đã thu đủ mà vẫn còn khoản chờ → Thu chi báo có thể trùng
    expect(await pay(b, { ...again, originalAmount: "18.000.000", kind: "BALANCE" })).toEqual({ ok: true });
    expect(incomingRows(await db(), D).find((x) => x.bookingId === b)!.over).toBe(6 * M);
  });

  it("mất mạng sau khi server đã ghi: Lưu lại cùng form không ghi hai lần, không báo hai lần; sửa số rồi lưu lại thì báo đã ghi", async () => {
    const b = await booking({ currency: "VND", fxRate: 1, landTourVN: 24 * M });
    S.user = U.sales;
    const form = { currency: "VND", originalAmount: "6.000.000", opId: randomUUID() };
    expect(await pay(b, form)).toEqual({ ok: true });
    expect(await pay(b, form)).toEqual({ ok: true });
    expect((await load(b)).txns.map((t) => t.id)).toEqual([form.opId]);
    expect(await q("SELECT 1 FROM app.notification WHERE booking_id = $1 AND user_id = $2", [b, U.acc.id])).toHaveLength(1);
    expect((await pay(b, { ...form, originalAmount: "7.000.000" })).error).toContain("6.000.000đ");
    // Mã của khoản booking khác: không lộ số tiền
    expect((await pay(await booking(), { ...form })).error).not.toContain("6.000.000");
    S.user = U.acc;
    const cat = (await db()).finCategories.find((c) => c.direction === "OUT" && c.active)!.id;
    const out = fd({ kind: "EXPENSE", date: D, currency: "VND", amount: "1.500.000", accountId: vndFund, categoryId: cat, opId: randomUUID() });
    const before = await balance(vndFund);
    expect([await FI.saveTxn({}, out), await FI.saveTxn({}, out)]).toEqual([{ ok: true }, { ok: true }]);
    expect(before - await balance(vndFund)).toBe(1.5 * M);
  });

  it("người có quyền tài chính phải chọn quỹ; sales không chọn quỹ thay Kế toán", async () => {
    const b = await booking();
    S.user = U.acc;
    expect((await pay(b, { originalAmount: "300" })).fieldErrors?.accountId).toBeTruthy();
    await report(b, { originalAmount: "300", accountId: usdFund });
    expect((await load(b)).txns[0].accountId).toBeUndefined();
  });

  it("sales huỷ được khoản mình báo khi còn chờ, không huỷ được khi đã xác nhận; Kế toán huỷ được, phải có lý do", async () => {
    const b = await booking();
    const t = await report(b, { originalAmount: "300" });
    expect(await confirmCustomerPayments([{ id: t, accountId: usdFund, received: 290 }])).toEqual({ count: 1 });
    S.user = U.sales;
    expect((await FI.voidTxn({ id: t }, "nhầm")).error).toContain("Kế toán");
    S.user = U.acc;
    expect((await FI.voidTxn({ id: t }, " ")).error).toBeTruthy();
    // Phí ngân hàng ghi kèm huỷ theo
    expect(await FI.voidTxn({ id: t }, "ghi nhầm booking")).toMatchObject({ ok: true, count: 2 });
    expect((await load(b)).txns).toEqual([]);
  });
});

describe("xác nhận tiền về", () => {
  it("thiếu quỹ thì không xác nhận; đúng số thì vào quỹ", async () => {
    const b = await booking();
    const t = await report(b, { originalAmount: "300" });
    expect((await confirmCustomerPayments([{ id: t }])).error).toContain("chọn quỹ");
    expect((await load(b)).f.paid).toBe(0);
    const before = await balance(usdFund);
    expect(await confirmCustomerPayments([{ id: t, accountId: usdFund }])).toEqual({ count: 1 });
    expect(await balance(usdFund) - before).toBe(300);
    expect((await load(b)).f.receivable).toBe(700 * 25_500);
  });

  it("phí ngân hàng công ty chịu: khách tính đủ, quỹ khớp sao kê, chi phí vào booking", async () => {
    const b = await booking(), before = await balance(usdFund);
    const t = await report(b, { originalAmount: "1000", kind: "BALANCE" });
    expect(await confirmCustomerPayments([{ id: t, accountId: usdFund, received: 985, fxRate: 25_000 }])).toEqual({ count: 1 });
    const { f, txns } = await load(b);
    expect([f.receivable, f.paid, f.cost]).toEqual([0, 25 * M, 15 * 25_000]);
    expect(await balance(usdFund) - before).toBe(985);
    expect(txns.find((x) => x.kind === "EXPENSE")).toMatchObject({ batchId: t, originalAmount: 15, bookingId: b });
    expect((await db()).finCategories.find((c) => c.id === txns.find((x) => x.kind === "EXPENSE")!.categoryId)!.systemKey).toBe("BANK_FEE");
  });

  it("khách trả thiếu: sửa số đã nhận, đợt còn thiếu; nhận nhiều hơn thì ghi theo số thực", async () => {
    const b = await booking();
    let t = await report(b, { originalAmount: "1000", kind: "BALANCE" });
    await confirmCustomerPayments([{ id: t, accountId: usdFund, received: 985, short: "UNDERPAID" }]);
    let v = await load(b);
    expect([v.f.receivable, v.txns.length, v.txns[0].originalAmount]).toEqual([15 * 25_500, 1, 985]);
    const c = await booking();
    t = await report(c, { originalAmount: "300" });
    await confirmCustomerPayments([{ id: t, accountId: usdFund, received: 302.5, date: addDays(D, -1) }]);
    v = await load(c);
    expect([v.txns[0].originalAmount, v.txns[0].amount, v.txns[0].date]).toEqual([302.5, 302.5 * 25_500, addDays(D, -1)]);
  });

  it("tour đã hoàn tất: phí gắn tour, chờ vào lãi lúc quyết toán; đã quyết toán thì ghi chi phí công ty", async () => {
    for (const settled of [false, true]) {
      const b = await booking();
      const t = await report(b, { originalAmount: "1000", kind: "BALANCE" });
      await q("UPDATE app.booking SET ops_status = 'COMPLETED', settled_at = CASE WHEN $2 THEN now() END WHERE id = $1", [b, settled]);
      await confirmCustomerPayments([{ id: t, accountId: usdFund, received: 990 }]);
      const fee = (await q<{ booking_id: string | null; note: string }>("SELECT booking_id, note FROM app.fin_txn WHERE batch_id = $1", [t]))[0];
      expect(fee.booking_id).toBe(settled ? null : b);
      expect(fee.note).toContain((await load(b)).b.bookingNo);
    }
  });

  it("nhiều booking một lần: mỗi booking một dòng nhật ký; báo Chưa thấy tiền cũng vậy", async () => {
    const [b, c] = [await booking(), await booking()];
    const ids = [await report(b, { originalAmount: "300" }), await report(c, { originalAmount: "200" })];
    const logs = (a: string) => q<{ entity_id: string }>("SELECT entity_id FROM app.audit_log WHERE entity = 'fin_txn' AND action = $1 AND entity_id = ANY($2::uuid[]) ORDER BY 1", [a, [b, c]]).then((r) => r.map((x) => x.entity_id));
    S.user = U.acc;
    expect(await flagCustomerPayments(ids, "sao kê chưa có")).toEqual({ count: 2 });
    expect(await logs("flag")).toEqual([b, c].sort());
    expect(await confirmCustomerPayments(ids.map((id) => ({ id, accountId: usdFund })))).toEqual({ count: 2 });
    expect(await logs("confirm")).toEqual([b, c].sort());
    expect((await flagCustomerPayments(ids, "x")).error).toBeTruthy();
  });

  it("không có quyền, ngày tương lai, khoản đã xử lý → báo lỗi, không đổi gì", async () => {
    const b = await booking();
    const t = await report(b, { originalAmount: "300" });
    expect((await confirmCustomerPayments([{ id: t, accountId: usdFund, date: addDays(D, 1) }])).error).toContain("Ngày về");
    S.user = U.sales;
    expect((await confirmCustomerPayments([{ id: t, accountId: usdFund }])).error).toBeTruthy();
    S.user = U.acc;
    await confirmCustomerPayments([{ id: t, accountId: usdFund }]);
    expect((await confirmCustomerPayments([{ id: t, accountId: usdFund }])).error).toBeTruthy();
    expect((await load(b)).txns).toHaveLength(1);
  });
});

describe("đổi tiền tệ giá bán", () => {
  const edit = async (id: string, o: Record<string, unknown>) => {
    const { b } = await load(id);
    return BK.updateBooking(id, {}, fd({ code: b.code, customerName: b.customerName, startDate: b.startDate, endDate: b.endDate, closedAt: b.closedAt, adults: b.adults, children: b.children, landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare, currency: b.currency, fxRate: b.fxRate, ...o }));
  };
  it("giá giữ nguyên con số khi đổi USD → VND: báo kiểm lại; giá USD giữ số lẻ", async () => {
    const id = await booking();
    S.user = U.admin;
    expect((await edit(id, { currency: "VND" })).fieldErrors?.landTourVN).toBeTruthy();
    expect(await edit(id, { currency: "VND", landTourVN: "25.500.000" })).toMatchObject({ ok: true });
    expect(await edit(id, { currency: "USD", fxRate: "25.500", landTourVN: "1,250.50" })).toMatchObject({ ok: true });
    expect((await load(id)).b.landTourVN).toBe(1250.5);
  });
});
