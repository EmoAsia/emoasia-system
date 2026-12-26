import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Luồng tiền đi hết từ đầu tới cuối bằng server action thật; sau mỗi bước mọi màn (Tổng quan booking, Thu, Chi, Dashboard, Sổ thu chi,
 * Công nợ, Trả NCC, Lãi tour, Báo cáo tháng, Tổng quan, Hoa hồng, link invoice của khách) phải ra cùng một số — `screens` tự đối chiếu.
 */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import { cancelBooking, restoreBooking } from "@/app/actions/booking-cancel";
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as GS from "@/app/actions/guide-settle";
import * as IV from "@/app/actions/invoice";
import * as OP from "@/app/actions/ops-pending";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import * as PR from "@/app/actions/payment-requests";
import * as RF from "@/app/actions/refunds";
import { bookingMoney } from "@/lib/booking-money";
import { ledgerView } from "@/lib/data/finance-ledger";
import { prepaidFunds } from "@/lib/data/funds";
import { allBookingViews, computeView, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { receivables } from "@/lib/domain/cashflow";
import { overdueDues, salesFigures } from "@/lib/domain/dashboard";
import { addDays, todayISO } from "@/lib/domain/dates";
import { opsCost } from "@/lib/domain/finance";
import { guideAdvances, guideCover, guideSettle } from "@/lib/domain/finance/guide";
import { inTourReport, monthlyReport, tourMonth, tourProfit } from "@/lib/domain/finance/reports";
import { fundBalances, inAccountCurrency, isLive, TXN_SIGN } from "@/lib/domain/finance/txn";
import { priceGap } from "@/lib/domain/invoice";
import { monthFigures } from "@/lib/domain/overview";
import { vndPerUnit } from "@/lib/domain/receivable";
import { isOutstanding, supplierLines, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import type { User } from "@/lib/domain/types";
import { bookingInvoiceCalcs, invoiceDocData } from "@/lib/invoice-view";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
const D = todayISO(), M = 1_000_000;
const ok = { ok: true };
let U: Record<"acc" | "sales" | "ops" | "boss", User>;
let sup = "", sup2 = "", bank = "", wise = "", guide = "", n = 0;
const as = <T,>(u: User, f: () => Promise<T>) => { S.user = u; return f(); };
const booking = (o: Record<string, unknown> = {}) => insert("booking", {
  code: `MF-${++n}-TEST`, customerName: "Khach", salesId: U.sales.id, adults: 2, closedAt: D, startDate: addDays(D, 40), endDate: addDays(D, 44),
  opsStatus: "IN_PROGRESS", opsOwnerId: U.ops.id, landTourVN: 40 * M, currency: "VND", fxRate: 1, ...o,
});
const service = (b: string, price: number, o: Record<string, unknown> = {}) =>
  insert("ops_service", { bookingId: b, category: "HOTEL", description: `DV ${++n}`, supplierId: sup, supplierName: "MF NCC", status: "BOOKED", unitPrice: price, quantity: 1, date: addDays(D, 40), ...o });
const guideLine = (b: string, price: number, category: string, o: Record<string, unknown> = {}) => service(b, price, { category, supplierId: null, resourceId: guide, supplierName: "MF Guide", ...o });
const customerPays = (b: string, amount: number, o: Record<string, unknown> = {}) => BK.addPayment(b, {}, fd({ date: D, currency: "VND", originalAmount: amount, kind: "DEPOSIT", accountId: bank, confirm: "on", ...o }));
const usd = (fxRate: number) => ({ currency: "USD", fxRate, accountId: wise });
const pay = (b: string, sv: string, amount: number, o = {}) => as(U.acc, () => BK.paySupplier(b, sv, {}, fd({ date: D, amount, confirmUnverified: "on", accountId: bank, ...o })));
const cancel = (b: string, fee: number) => as(U.sales, () => cancelBooking(b, {}, fd({ reason: "PLAN", fee })));
const lastTxn = async (b: string, kind: string) => (await db()).finTxns.filter((t) => t.bookingId === b && t.kind === kind && !t.voidedAt).sort((x, y) => (x.createdAt ?? "").localeCompare(y.createdAt ?? "")).at(-1)!;
const lastReq = async (b: string) => (await q<{ id: string; kind: string; status: string; amount: number }>("SELECT p.id, p.kind, p.status, p.amount FROM app.payment_request p JOIN app.payment_request_line l ON l.request_id = p.id WHERE l.booking_id = $1 ORDER BY p.requested_at DESC LIMIT 1", [b]))[0];
const near = (a: number, b: number, what: string, tol = 1) => expect(Math.abs(a - b), `${what}: ${a} ≠ ${b}`).toBeLessThanOrEqual(tol);

/** Số của một booking đọc theo đúng cách từng màn đang đọc, đối chiếu chéo rồi trả về để so với số tính tay */
async function screens(id: string) {
  const d = await db();
  const b = d.bookings.find((x) => x.id === id)!;
  const v = computeView(d, b, D), f = v.finance;
  const txns = d.finTxns.filter((t) => t.bookingId === id && isLive(t));
  const sum = (kinds: string[], p: (t: (typeof txns)[number]) => boolean = () => true) => txns.filter((t) => kinds.includes(t.kind) && p(t)).reduce((t, x) => t + x.amount, 0);

  // Bookings / Dashboard đọc allBookingViews, trang booking đọc computeView
  expect((await allBookingViews(D)).find((x) => x.booking.id === id)!.finance).toEqual(f);

  // Khách còn nợ: Dashboard sales · Dashboard kế toán · Tài chính, Công nợ · Tổng quan booking / Thu
  const ar = receivables(f.dues, D);
  near(ar.reduce((t, x) => t + x.amount, 0), f.receivable, "Công nợ khách ↔ booking");
  near(salesFigures([v], [], D.slice(0, 7), D).receivable, f.receivable, "Dashboard ↔ booking");
  near(overdueDues([v]).amount, ar.filter((x) => x.daysOverdue > 0).reduce((t, x) => t + x.amount, 0), "Quá hạn Dashboard ↔ Công nợ");
  // Đã thu = tiền khách trong sổ thu chi = theo tỷ giá hợp đồng + chênh tỷ giá
  near(f.paid, sum(["CUSTOMER_IN"]) - sum(["CUSTOMER_REFUND"]), "Đã thu ↔ Sổ thu chi");
  near(f.paid, f.credited + f.fxDiff, "Đã thu ↔ quy theo tỷ giá booking + chênh tỷ giá");
  const book = ledgerView(d, { month: "all" }).filter((r) => r.bookingIds.includes(id) && !r.awaiting && !r.voided);
  near(book.filter((r) => r.kind === "CUSTOMER_IN" || r.kind === "CUSTOMER_REFUND").reduce((t, r) => t + r.signed, 0), f.paid, "Sổ thu chi ↔ đã thu");

  // NCC: Trả NCC / Công nợ / Tài chính ↔ Chi của booking
  const lines = supplierLines(d.services, d.supplierPayments, d.bookings, undefined, guideCover(d)).filter((l) => l.booking.id === id);
  if (b.opsStatus !== "NOT_SENT") near(lines.filter(isOutstanding).reduce((t, l) => t + l.due, 0), f.supplierDue, "Trả NCC ↔ Chi");
  near(supplierOverpaid(d.services, d.supplierPayments, d.bookings).filter((x) => x.booking.id === id).reduce((t, x) => t + x.over, 0), f.supplierOver, "NCC phải hoàn");
  near(f.supplierPaid, sum(["SUPPLIER_PAY", "GUIDE_SPEND"]) - sum(["SUPPLIER_REFUND"]), "Đã trả NCC ↔ Sổ thu chi");

  // Lãi: Lãi tour ↔ Báo cáo tháng ↔ Tổng quan ↔ Hoa hồng
  const tour = tourProfit(b, f), listed = inTourReport(b, f, D), month = tourMonth(b);
  const report = monthlyReport({ month, tours: listed ? [tour] : [], txns, categories: d.finCategories, accounts: d.finAccounts, usdRate: d.settings.usdRate });
  if (listed) {
    near(report.revenue, tour.revenue, "Báo cáo tháng ↔ Lãi tour: doanh thu");
    near(report.net, tour.profit + f.fxDiff, "Báo cáo tháng: lãi ròng = lãi tour + chênh tỷ giá");
    const ov = monthFigures([v], month, D);
    near(ov.revenueEnding, tour.revenue, "Tổng quan ↔ Lãi tour: doanh thu");
    near(ov.profitEnding, tour.profit, "Tổng quan ↔ Lãi tour: lãi");
  }
  near(tour.profit, f.profit, "Lãi tour ↔ booking");
  if (b.status !== "CANCELLED") near(v.commission.profit, v.commission.noCost ? 0 : f.profit, "Hoa hồng ↔ booking");

  // Tiền thật ra / vào quỹ = lãi + chênh tỷ giá + các khoản còn treo
  const held = guideAdvances(txns).reduce((t, g) => t + g.outstanding, 0);
  const cash = txns.reduce((t, x) => t + (x.accountId ? TXN_SIGN[x.kind] * x.amount : 0), 0);
  const services = d.services.filter((s) => s.bookingId === id);
  const hang = f.credited - (f.revenue - (f.extraIncome ?? 0)) + (opsCost(services) - f.supplierPaid);
  near(cash, f.profit + f.fxDiff + hang - held, "Tiền trong quỹ ↔ lãi + khoản còn treo", 2);

  // Khách mở link invoice
  const invoices = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, D).filter((x) => x.inv.status !== "VOID").map((x) => invoiceDocData(x, b, D, undefined, f.dues));
  if (invoices.length === 1 && b.status !== "CANCELLED" && !priceGap(invoices[0].calc.total * vndPerUnit(b, d.customerInvoices.find((x) => x.invoiceNo === invoices[0].invoiceNo)!), f.price)) {
    const c = invoices[0].calc;
    expect(c.paidInFull, "Link khách báo đủ ↔ booking hết nợ").toBe(f.receivable === 0);
  }
  const m = bookingMoney(b, f);
  return { b, f, m, tour, listed, report, cash, held, invoices, commission: v.commission, lines, services, txns };
}
/** Mọi số trên màn, để so trước ↔ sau khi ghi rồi huỷ một khoản */
async function figures(id: string) {
  const { f, m, tour, cash, held, invoices, commission } = await screens(id);
  const d = await db();
  return { f, m, profit: [tour.revenue, tour.cost, tour.profit], cash, held, invoices, commission, funds: fundBalances(d.finAccounts, d.finTxns, 25_500).map((x) => [x.account.name, Math.round(x.balance * 100) / 100]) };
}
const balance = async (id: string) => { const d = await db(); return fundBalances(d.finAccounts.filter((a) => a.id === id), d.finTxns, 25_500)[0].balance; };

beforeAll(async () => {
  await db();
  const mk = async (role: string, teams: string[]) => {
    const id = await insert("app_user", { email: `mf${++n}@x`, name: `MF${n}`, role, teams, rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 });
    return (await db()).users.find((u) => u.id === id)!;
  };
  U = { acc: await mk("ACCOUNTANT", []), sales: await mk("SALES", ["SALES"]), ops: await mk("OPERATOR", ["OPS"]), boss: await mk("MANAGER", []) };
  sup = await insert("supplier", { name: "MF NCC", code: "MF1" });
  sup2 = await insert("supplier", { name: "MF NCC hai", code: "MF2" });
  bank = await insert("fin_account", { name: "MF bank", kind: "BANK", currency: "VND", openingBalance: 500 * M, active: true });
  wise = await insert("fin_account", { name: "MF Wise", kind: "GATEWAY", currency: "USD", active: true });
  guide = await insert("resource", { kind: "GUIDE", name: "MF Guide" });
}, 120_000);

describe("tiền khách", () => {
  it("(1) booking USD thu đủ USD ở hai tỷ giá, ngân hàng trừ phí", async () => {
    const b = await booking({ currency: "USD", fxRate: 25_000, landTourVN: 2000 });
    await service(b, 30 * M);
    await as(U.sales, () => IV.createInvoice(b));
    await as(U.sales, () => customerPays(b, 600, usd(25_000)));
    // Về tài khoản 585 USD, tỷ giá hôm đó 25.400
    expect(await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: wise, received: 585, fxRate: 25_400 }]))).toEqual({ count: 1 });
    let s = await screens(b);
    expect([s.f.receivable, s.f.paid, s.f.fxDiff, s.f.cost]).toEqual([1400 * 25_000, 600 * 25_400, 600 * 400, 30 * M + 15 * 25_400]);
    expect(await as(U.acc, () => customerPays(b, 1400, { ...usd(24_800), kind: "BALANCE" }))).toEqual(ok);
    s = await screens(b);
    const fee = 15 * 25_400, fx = 600 * 400 - 1400 * 200;
    expect([s.f.receivable, s.f.overpaid, s.f.fxDiff, s.f.revenue, s.f.profit]).toEqual([0, 0, fx, 50 * M, 20 * M - fee]);
    expect(s.commission.main.amount).toBeCloseTo((20 * M - fee) * 0.08, 3);
    expect([s.m.paid.value, s.m.due.value]).toEqual(["2,000 USD", "0 USD"]);
    expect(s.invoices[0].calc).toMatchObject({ received: 2000, balanceDue: 0, paidInFull: true });
    expect(await balance(wise)).toBe(1985);
  });

  it("(2) booking VND, invoice USD làm tròn theo đầu khách: khách trả đủ invoice là hết nợ ở mọi màn", async () => {
    const b = await booking({ landTourVN: 25_010_000, adults: 3 });
    await service(b, 10 * M);
    await as(U.sales, () => IV.createInvoice(b, "USD"));
    let s = await screens(b);
    const total = s.invoices[0].calc.total;
    expect(s.invoices[0].currency).toBe("USD");
    expect(await as(U.acc, () => customerPays(b, total, { ...usd(25_100), kind: "BALANCE" }))).toEqual(ok);
    s = await screens(b);
    expect([s.f.receivable, s.f.overpaid, s.f.price, s.f.profit]).toEqual([0, 0, 25_010_000, 15_010_000]);
  });

  it("(3) sales báo cọc, Kế toán nhận thiếu: khách trả thiếu thì còn nợ phần thiếu; công ty chịu thì thành chi phí", async () => {
    for (const short of ["UNDERPAID", "FEE"] as const) {
      const b = await booking();
      await service(b, 30 * M);
      await as(U.sales, () => IV.createInvoice(b));
      expect(await as(U.sales, () => customerPays(b, 12 * M))).toEqual(ok);
      let s = await screens(b);
      expect([s.f.paid, s.f.awaiting, s.f.receivable, s.f.dues[0].waiting]).toEqual([0, 12 * M, 40 * M, true]);
      expect(s.invoices[0].calc.installments[0].verifying).toBe(true);
      const id = (await lastTxn(b, "CUSTOMER_IN")).id;
      await as(U.acc, () => confirmCustomerPayments([{ id, accountId: bank, received: 11 * M, short }]));
      s = await screens(b);
      expect([s.f.paid, s.f.receivable, s.f.profit, s.cash]).toEqual(short === "FEE" ? [12 * M, 28 * M, 9 * M, 11 * M] : [11 * M, 29 * M, 10 * M, 11 * M]);
      expect(s.f.dues[0].state).toBe(short === "FEE" ? "PAID" : "PARTIAL");
    }
  });

  it("(4) huỷ booking USD đã cọc: giữ một phần, hoàn phần còn lại qua đề nghị, rồi khôi phục", async () => {
    const b = await booking({ currency: "USD", fxRate: 26_000, landTourVN: 2000 });
    const sv = await service(b, 10 * M);
    await as(U.sales, () => IV.createInvoice(b));
    await as(U.acc, () => customerPays(b, 1000, usd(25_000)));
    expect(await cancel(b, 400)).toEqual(ok);
    let s = await screens(b);
    // Khách thấy và app đều tính theo USD khách trả; phần VND lệch là chênh tỷ giá
    expect([s.m.paid.value, s.m.kept.value, s.m.refund.value]).toEqual(["1,000 USD", "400 USD", "600 USD"]);
    expect([s.f.revenue, s.f.refundDue, s.f.receivable, s.f.fxDiff]).toEqual([400 * 26_000, 600 * 26_000, 0, -1000 * 1000]);
    expect(await as(U.ops, () => OP.resolveCancel(b, sv, 3 * M))).toEqual({ refund: 0 });
    expect(await as(U.sales, () => RF.refundCustomer(b, {}, fd({ currency: "USD", originalAmount: 600, fxRate: 25_500, note: "Hoàn huỷ tour", payeeInfo: "Wise" })))).toEqual(ok);
    expect((await screens(b)).f.refundDue).toBe(600 * 26_000); // mới đề nghị, tiền chưa đi
    const req = await lastReq(b);
    expect(await as(U.acc, () => PR.markPaid([req.id], { date: D, accountId: wise }))).toEqual({ count: 1 });
    s = await screens(b);
    expect([s.f.refundDue, s.f.revenue, s.f.profit, s.f.supplierDue]).toEqual([0, 400 * 26_000, 400 * 26_000 - 3 * M, 3 * M]);
    expect(s.cash).toBe(1000 * 25_000 - 600 * 25_500);
    expect(s.commission.state).toBe("NONE");
    await pay(b, s.services.find((x) => x.category === "CANCELLATION")!.id, 3 * M);
    await screens(b);

    expect(await as(U.sales, () => restoreBooking(b))).toMatchObject(ok);
    s = await screens(b);
    // Khách đã trả ròng 400 USD, dịch vụ phải đặt lại, phí huỷ đã trả NCC vẫn là chi phí
    expect([s.m.paid.value, s.f.receivable, s.f.cost, s.f.supplierDue]).toEqual(["400 USD", 1600 * 26_000, 13 * M, 10 * M]);
  });
});

describe("huỷ / khôi phục booking", () => {
  it("(4b) khôi phục khi đề nghị hoàn tiền huỷ còn mở: rút đề nghị, không hoàn cho khách đang đi; đã lập lệnh thì báo Kế toán dừng", async () => {
    for (const ordered of [false, true]) {
      const b = await booking();
      await as(U.acc, () => customerPays(b, 12 * M));
      await cancel(b, 2 * M);
      await as(U.sales, () => RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: 10 * M, note: "Hoàn huỷ tour", payeeInfo: "Wise" })));
      const { id } = await lastReq(b);
      if (ordered) expect(await as(U.acc, () => PR.markOrdered([id]))).toEqual({ count: 1 });
      expect(await as(U.sales, () => restoreBooking(b))).toMatchObject(ok);
      expect((await lastReq(b)).status).toBe(ordered ? "ORDERED" : "REJECTED");
      const told = (await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND user_id = $2 ORDER BY created_at", [b, U.acc.id])).map((x) => x.text);
      expect(told.some((t) => t.includes("dừng lệnh trên ngân hàng"))).toBe(ordered);
      expect((await screens(b)).f.receivable).toBe(28 * M);
    }
  });

  it("(4c) huỷ khi chưa gửi điều hành: dịch vụ dự kiến không phải nợ NCC, tiền giữ lại vào Lãi tour tháng huỷ", async () => {
    const b = await booking({ opsStatus: "NOT_SENT", opsOwnerId: null });
    await service(b, 10 * M, { status: "PENDING" });
    await as(U.acc, () => customerPays(b, 12 * M));
    expect((await screens(b)).f.supplierDue).toBe(0);
    await cancel(b, 5 * M);
    expect(await as(U.acc, () => RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: 7 * M, note: "Hoàn huỷ tour", accountId: bank })))).toEqual(ok);
    const s = await screens(b);
    expect([s.listed, s.f.profit, s.f.refundDue, s.cash]).toEqual([true, 5 * M, 0, 5 * M]);
  });
});

describe("tiền NCC", () => {
  it("(5) trả, huỷ có phí, NCC giữ lại phần dư làm trả trước, dùng cho booking khác", async () => {
    const [a, c] = [await booking(), await booking()];
    const x = await service(a, 10 * M), y = await service(c, 5 * M);
    expect(await pay(a, x, 8 * M)).toEqual(ok);
    expect((await screens(a)).f.supplierDue).toBe(2 * M);
    expect(await as(U.ops, () => BK.patchServices(a, [x], { status: "CANCELLED", cancelFee: 3 * M }))).toMatchObject({ refund: 5 * M });
    let s = await screens(a);
    expect([s.f.cost, s.f.supplierPaid, s.f.supplierDue, s.f.supplierOver]).toEqual([3 * M, 8 * M, 0, 5 * M]);
    const fee = s.services.find((z) => z.category === "CANCELLATION")!.id;
    expect(await as(U.acc, () => RF.saveSupplierRefund(fee, {}, fd({ amount: 5 * M, date: D, accountId: "prepaid" })))).toEqual(ok);
    s = await screens(a);
    expect([s.f.supplierPaid, s.f.supplierOver, s.f.supplierDue]).toEqual([3 * M, 0, 0]);
    const pre = prepaidFunds(await db()).get(sup)!;
    expect(pre.balance).toBe(5 * M);
    const cash = await balance(bank);
    expect(await pay(c, y, 5 * M, { accountId: pre.id })).toEqual(ok);
    expect([await balance(bank) - cash, prepaidFunds(await db()).get(sup)!.balance]).toEqual([0, 0]);
    s = await screens(c);
    expect([s.f.supplierPaid, s.f.supplierDue, s.f.cost]).toEqual([5 * M, 0, 5 * M]);
    // Khoản NCC giữ lại đã dùng: huỷ thì báo, không để số dư âm
    expect((await as(U.acc, async () => FI.voidTxn({ id: (await lastTxn(a, "SUPPLIER_REFUND")).id }, "nhầm"))).error).toContain("đã dùng để trả NCC");
  });

  it("(5b) NCC miễn phí huỷ sau đó: huỷ dòng phí thì không còn nợ ở màn nào", async () => {
    const b = await booking(), x = await service(b, 10 * M);
    await as(U.ops, () => BK.patchServices(b, [x], { status: "CANCELLED", cancelFee: 3 * M }));
    let s = await screens(b);
    expect([s.f.supplierDue, s.f.cost]).toEqual([3 * M, 3 * M]);
    expect(await as(U.ops, () => BK.patchServices(b, [s.services.find((z) => z.category === "CANCELLATION")!.id], { status: "CANCELLED" }))).toMatchObject({ count: 1 });
    s = await screens(b);
    expect([s.f.supplierDue, s.f.cost, s.lines]).toEqual([0, 0, []]);
  });

  it("(7) dời ngày tour đã trả NCC một phần: số tiền giữ nguyên ở mọi màn, chỉ hạn dời theo", async () => {
    const b = await booking();
    const x = await service(b, 10 * M);
    await as(U.sales, () => IV.createInvoice(b));
    await as(U.acc, () => customerPays(b, 12 * M));
    await pay(b, x, 4 * M);
    const before = await screens(b);
    const form = { code: before.b.code, customerName: before.b.customerName, closedAt: before.b.closedAt, adults: 2, children: 0, landTourVN: 40 * M, landTourIntl: 0, airfare: 0, currency: "VND", fxRate: 1, startDate: addDays(D, 50), endDate: addDays(D, 54), shiftServices: "on" };
    expect(await as(U.boss, () => BK.updateBooking(b, {}, fd(form)))).toMatchObject(ok);
    const s = await screens(b);
    expect([s.f.receivable, s.f.supplierDue, s.f.supplierPaid, s.f.profit]).toEqual([before.f.receivable, 6 * M, 4 * M, before.f.profit]);
    expect(s.services.map((z) => z.date)).toEqual([addDays(D, 50)]);
    expect([s.f.dues.at(-1)!.dueDate, s.lines[0].dueDate]).toEqual([addDays(D, 50), addDays(D, 50)]);
  });
});

describe("tiền guide", () => {
  it("(6) tạm ứng + thu hộ, quyết toán thiếu rồi chi bù: không giục trả lần hai ở đâu cả", async () => {
    const b = await booking({ startDate: addDays(D, -5), endDate: addDays(D, -1) });
    const [ve, cong] = [await guideLine(b, 2 * M, "TICKET", { date: addDays(D, -4) }), await guideLine(b, 5 * M, "GUIDE", { date: addDays(D, -5) })];
    await as(U.acc, () => customerPays(b, 37 * M));
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 2 * M, date: D, accountId: bank })));
    expect(await as(U.acc, () => customerPays(b, 3 * M, { kind: "BALANCE", accountId: `guide:${guide}` }))).toEqual(ok);
    let s = await screens(b);
    // Guide giữ 5 tr: đủ vé 2 tr + 3 tr công → chỉ còn phải trả 2 tr
    expect([s.f.receivable, s.held, s.f.supplierDue]).toEqual([0, 5 * M, 2 * M]);
    const st = guideSettle(guide, b, await db());
    expect(st.mine.map((l) => l.left)).toEqual([2 * M, 5 * M]);
    const settled = await as(U.ops, () => GS.settleGuide(b, guide, {
      date: D, held: 5 * M, items: [{ serviceId: ve, due: 2 * M, actual: 2.2 * M }, { serviceId: cong, due: 5 * M, actual: 5 * M }], extras: [], topUp: { amount: 2.2 * M, payeeInfo: "Tiền mặt" },
    }));
    expect(settled).toEqual(ok);
    s = await screens(b);
    expect([s.f.supplierDue, s.f.supplierOver, s.held, Math.round(s.f.cost)]).toEqual([0, 0, -2.2 * M, 7.2 * M]);
    expect((await as(U.ops, () => PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: cong, amount: M }] }))).error).toBeTruthy();
    expect((await pay(b, cong, M)).fieldErrors?.amount).toBeTruthy();
    expect(await as(U.acc, async () => PR.markPaid([(await lastReq(b)).id], { date: D, accountId: bank }))).toEqual({ count: 1 });
    s = await screens(b);
    expect([s.held, s.f.supplierDue, s.cash, Math.round(s.f.profit)]).toEqual([0, 0, 32_800_000, 32_800_000]);
  });

  it("(6b) quyết toán dư: hoàn ứng về quỹ, tiền ra đúng bằng thực chi", async () => {
    const b = await booking();
    const an = await guideLine(b, 3 * M, "MEAL");
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 4 * M, date: D, accountId: bank })));
    expect(await as(U.acc, () => GS.settleGuide(b, guide, { date: D, held: 4 * M, items: [{ serviceId: an, due: 3 * M, actual: 2.5 * M }], extras: [{ category: "OTHER", description: "Thuốc", amount: 0.2 * M }], giveBack: { amount: 1.3 * M, accountId: bank } }))).toEqual(ok);
    const s = await screens(b);
    expect([s.held, s.f.supplierDue, s.cash, s.f.cost]).toEqual([0, 0, -2.7 * M, 2.7 * M]);
  });
});

describe("tiền guide khi huỷ", () => {
  it("(6c) huỷ dòng guide có phí khi guide đang giữ tạm ứng: trừ phí được ở Quyết toán, không kẹt", async () => {
    const b = await booking(), x = await guideLine(b, 5 * M, "GUIDE");
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 2 * M, date: D, accountId: bank })));
    await as(U.ops, () => BK.patchServices(b, [x], { status: "CANCELLED", cancelFee: M }));
    let s = await screens(b);
    const fee = s.services.find((z) => z.category === "CANCELLATION")!.id;
    expect([s.f.supplierDue, s.held]).toEqual([0, 2 * M]);
    expect((await pay(b, fee, M)).fieldErrors?.amount).toContain("Quyết toán guide");
    const st = guideSettle(guide, b, await db());
    expect([st.mine.map((l) => [l.service.id, l.left]), st.suggest]).toEqual([[[fee, M]], 0]);
    expect(await as(U.acc, () => GS.settleGuide(b, guide, { date: D, held: 2 * M, items: [{ serviceId: fee, due: M, actual: M }], extras: [], giveBack: { amount: M, accountId: bank } }))).toEqual(ok);
    s = await screens(b);
    expect([s.f.supplierDue, s.held, s.cash]).toEqual([0, 0, -M]);
  });

  it("(6d) guide đã hoàn ứng thì không huỷ riêng khoản tạm ứng được (thành công ty nợ guide)", async () => {
    const b = await booking();
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 2 * M, date: D, accountId: bank })));
    await as(U.acc, () => GS.settleGuide(b, guide, { date: D, held: 2 * M, items: [], extras: [], giveBack: { amount: 2 * M, accountId: bank } }));
    const void1 = async (kind: string) => as(U.acc, async () => FI.voidTxn({ id: (await lastTxn(b, kind)).id }, "ghi nhầm"));
    expect((await void1("GUIDE_ADVANCE")).error).toContain("huỷ khoản hoàn ứng trước");
    expect([await void1("GUIDE_RETURN"), await void1("GUIDE_ADVANCE")]).toMatchObject([ok, ok]);
    expect((await screens(b)).cash).toBe(0);
  });
});

describe("hoàn tất tour", () => {
  it("(8) chụp đúng hoa hồng, tiền trả sau không đổi lãi; mở lại sửa chi phí rồi hoàn tất lại thì chụp số mới", async () => {
    const b = await booking({ startDate: addDays(D, -5), endDate: addDays(D, -1), currency: "USD", fxRate: 25_000, landTourVN: 2000 });
    const x = await service(b, 30 * M);
    await as(U.acc, () => customerPays(b, 2000, { ...usd(25_300), kind: "BALANCE" }));
    expect(await as(U.ops, () => BK.completeOps(b))).toEqual(ok);
    let s = await screens(b);
    expect([s.commission.state, Math.round(s.commission.main.amount), s.tour.closed, s.tour.profit]).toEqual(["FINAL", 1.6 * M, true, 20 * M]);
    await pay(b, x, 30 * M);
    s = await screens(b);
    expect([s.tour.profit, s.f.supplierDue, s.report.net]).toEqual([20 * M, 0, 20 * M + 600_000]);
    expect(await as(U.ops, () => BK.reopenOps(b, {}, fd({ reason: "Thiếu vé" })))).toEqual(ok);
    await service(b, 2 * M);
    s = await screens(b);
    expect([s.commission.state, s.tour.closed, s.f.profit]).toEqual(["ESTIMATED", false, 18 * M]);
    expect(await as(U.ops, () => BK.completeOps(b))).toEqual(ok);
    s = await screens(b);
    expect([s.commission.state, Math.round(s.commission.main.amount), s.tour.profit]).toEqual(["FINAL", 18 * M * 0.08, 18 * M]);
  });
});

describe("tiền về sau khi hoàn tất", () => {
  it("(8b) khách trả nốt thiếu phí ngân hàng: hết nợ, lãi tour và hoa hồng đã chốt giữ nguyên; huỷ khoản thì về như cũ", async () => {
    const b = await booking({ startDate: addDays(D, -5), endDate: addDays(D, -1) });
    await service(b, 10 * M);
    expect(await as(U.ops, () => BK.completeOps(b))).toEqual(ok);
    const before = await figures(b);
    await as(U.sales, () => customerPays(b, 40 * M, { kind: "BALANCE" }));
    await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: bank, received: 39 * M }]));
    const s = await screens(b);
    expect([s.f.receivable, s.tour.profit, Math.round(s.commission.main.amount)]).toEqual([0, 30 * M, 2.4 * M]);
    expect(await as(U.acc, async () => FI.voidTxn({ id: (await lastTxn(b, "CUSTOMER_IN")).id }, "nhầm"))).toMatchObject({ ok: true, count: 2 });
    expect(await figures(b)).toEqual(before);
  });
});

describe("huỷ giao dịch", () => {
  it("(9) ghi rồi huỷ từng loại: mọi số quay lại như cũ", async () => {
    const b = await booking({ currency: "USD", fxRate: 25_000, landTourVN: 2000 });
    const x = await service(b, 10 * M), over = await service(b, 4 * M), ve = await guideLine(b, 2 * M, "TICKET");
    await as(U.sales, () => IV.createInvoice(b));
    await as(U.acc, () => customerPays(b, 500, usd(25_200)));
    await pay(b, over, 4 * M);
    await as(U.ops, () => BK.patchServices(b, [over], { status: "CANCELLED", cancelFee: M }));
    const fee = (await screens(b)).services.find((z) => z.category === "CANCELLATION")!.id;
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 3 * M, date: D, accountId: bank })));
    const no = (await screens(b)).b.bookingNo;
    const d = await db(), out = d.finCategories.find((c) => c.direction === "OUT" && c.active)!.id, inc = d.finCategories.find((c) => c.direction === "IN" && c.active)!.id;
    const save = (o: Record<string, unknown>) => FI.saveTxn({}, fd({ date: D, bookingCode: no, accountId: bank, ...o }));
    const cases: [string, string, () => Promise<unknown>][] = [
      ["tiền khách", "CUSTOMER_IN", () => customerPays(b, 700, { ...usd(24_700), kind: "BALANCE" })],
      ["tiền khách sales báo, nhận thiếu do phí", "CUSTOMER_IN", async () => { await as(U.sales, () => customerPays(b, 100, usd(25_000))); S.user = U.acc; return confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: wise, received: 90, fxRate: 24_900 }]); }],
      ["guide thu hộ", "CUSTOMER_IN", () => customerPays(b, 5 * M, { accountId: `guide:${guide}` })],
      ["hoàn tiền khách", "CUSTOMER_REFUND", () => RF.refundCustomer(b, {}, fd({ currency: "USD", originalAmount: 200, fxRate: 25_100, note: "Bớt dịch vụ", accountId: wise }))],
      ["trả NCC", "SUPPLIER_PAY", () => pay(b, x, 6 * M)],
      ["trả bằng tiền trả trước", "SUPPLIER_PAY", async () => pay(b, x, M, { accountId: prepaidFunds(await db()).get(sup)!.id })],
      ["NCC hoàn", "SUPPLIER_REFUND", () => RF.saveSupplierRefund(fee, {}, fd({ amount: 3 * M, date: D, accountId: bank }))],
      ["NCC giữ lại trừ kỳ sau", "SUPPLIER_REFUND", () => RF.saveSupplierRefund(fee, {}, fd({ amount: 3 * M, date: D, accountId: "prepaid" }))],
      ["chi khác gắn booking", "EXPENSE", () => save({ kind: "EXPENSE", amount: M, categoryId: out })],
      ["thu khác gắn booking", "INCOME", () => save({ kind: "INCOME", amount: M, categoryId: inc })],
      ["tạm ứng guide", "GUIDE_ADVANCE", () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: M, date: D, accountId: bank }))],
      ["guide chi", "GUIDE_SPEND", () => GS.settleGuide(b, guide, { date: D, held: 3 * M, items: [{ serviceId: ve, due: 2 * M, actual: 2 * M }], extras: [] })],
      ["guide hoàn ứng", "GUIDE_RETURN", () => GS.settleGuide(b, guide, { date: D, held: 3 * M, items: [], extras: [], giveBack: { amount: M, accountId: bank } })],
    ];
    // Quỹ trả trước tạo lần đầu khi NCC giữ lại tiền: có sẵn để danh sách quỹ không đổi giữa hai lần chụp
    await as(U.acc, () => FI.movePrepaid(sup, {}, fd({ direction: "IN", date: D, amount: M, accountId: bank })));
    for (const [name, kind, write] of cases) {
      const before = await figures(b);
      S.user = U.acc;
      const res = await write();
      expect(res, name).not.toHaveProperty("fieldErrors");
      expect(res, name).not.toHaveProperty("error");
      const after = await figures(b);
      expect(after, `${name}: ghi xong phải đổi số`).not.toEqual(before);
      expect(await as(U.acc, async () => FI.voidTxn({ id: (await lastTxn(b, kind)).id }, "ghi nhầm")), name).toMatchObject(ok);
      expect(await figures(b), `${name}: huỷ xong`).toEqual(before);
    }
  });
});
