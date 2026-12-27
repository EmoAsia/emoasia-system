import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Luồng tiền đi hết từ đầu tới cuối bằng server action thật; sau mỗi bước mọi màn (Tổng quan booking, Thu, Chi, Dashboard, Sổ thu chi,
 * Công nợ, Trả NCC, Lãi tour, Báo cáo tháng, Tổng quan, Hoa hồng, link invoice của khách) phải ra cùng một số — `screens` tự đối chiếu.
 */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined, forbidWhileImpersonating: async () => undefined }));
import { cancelBooking, restoreBooking } from "@/app/actions/booking-cancel";
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as GS from "@/app/actions/guide-settle";
import * as IV from "@/app/actions/invoice";
import * as OP from "@/app/actions/ops-pending";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import * as PR from "@/app/actions/payment-requests";
import * as RF from "@/app/actions/refunds";
import * as TS from "@/app/actions/tour-settle";
import { bookingMoney } from "@/lib/booking-money";
import { refundForm } from "@/lib/data/customer-pay";
import { ledgerView } from "@/lib/data/finance-ledger";
import { prepaidFunds } from "@/lib/data/funds";
import { allBookingViews, computeView, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { openReceivables } from "@/lib/domain/cashflow";
import { overdueDues, salesFigures } from "@/lib/domain/dashboard";
import { isHolding, isSale } from "@/lib/domain/booking-state";
import { addDays, todayISO } from "@/lib/domain/dates";
import { opsCost } from "@/lib/domain/finance";
import { awaitsSettle, isSettled } from "@/lib/domain/finance/settle";
import { savePaymentFees, saveSettings } from "@/app/actions/settings";
import { settleView } from "@/lib/data/tour-settle";
import { guideAdvances, guideCover, guideSettle } from "@/lib/domain/finance/guide";
import { inTourReport, monthlyReport, tourMonth, tourProfit } from "@/lib/domain/finance/reports";
import { fundBalances, inAccountCurrency, isLive, TXN_SIGN } from "@/lib/domain/finance/txn";
import { feeLine, goodsTotal, priceGap, type FeePart, type InvoiceAdjustment } from "@/lib/domain/invoice";
import { kpiRevenue } from "@/lib/domain/commission";
import { figurePeriod, tourFigures } from "@/lib/domain/tour-figures";
import { vndPerUnit } from "@/lib/domain/receivable";
import { isOutstanding, supplierLines, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import type { User } from "@/lib/domain/types";
import { bookingInvoiceCalcs, invoiceDocData } from "@/lib/invoice-view";
import { noInvoiceFee } from "./no-fee";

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
const edit = async (id: string, o: Record<string, unknown>) => {
  const x = (await db()).bookings.find((y) => y.id === id)!;
  return as(U.boss, () => BK.updateBooking(id, {}, fd({ code: x.code, customerName: x.customerName, closedAt: x.closedAt, adults: x.adults, children: x.children, landTourVN: x.landTourVN, landTourIntl: x.landTourIntl, airfare: x.airfare, currency: x.currency ?? "VND", fxRate: x.fxRate ?? 1, startDate: x.startDate, endDate: x.endDate, ...o })));
};
const setFee = async (id: string, line?: InvoiceAdjustment) => {
  const { title, issuedDate, currency, fxRate, lines, depositLandPct, depositOtherPct, installments, adjustments, updatedAt } = (await db()).customerInvoices.find((x) => x.id === id)!;
  return IV.saveInvoice(id, { title, issuedDate, currency, fxRate, lines, depositLandPct, depositOtherPct, installments, adjustments: [...adjustments.filter((a) => !a.fee), ...(line ? [line] : [])] }, updatedAt);
};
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
  // Đang giữ chỗ (khách chưa chốt): trang booking vẫn hiện số phải trả, các màn tổng hợp chưa tính là nợ
  const ar = openReceivables([v], D), owed = isHolding(b) ? 0 : f.receivable;
  near(ar.reduce((t, x) => t + x.amount, 0), owed, "Công nợ khách ↔ booking");
  near(salesFigures([v], [], D.slice(0, 7), D).receivable, owed, "Dashboard ↔ booking");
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
    near(report.net, tour.profit + f.unbooked, "Báo cáo tháng: lãi ròng = lãi tour + phần chưa vào lãi tour");
    if (isSale(b) && !v.commission.noCost) {
      const ov = tourFigures([v], { range: figurePeriod("m", month).range, by: "endDate" }, D);
      near(ov.revenue, f.price, "Tổng quan: doanh thu là giá bán");
      near(ov.gross, tour.profit, "Tổng quan ↔ Lãi tour: lãi");
    }
  }
  near(tour.profit, f.profit, "Lãi tour ↔ booking");
  if (isSale(b)) near(v.commission.profit, v.commission.noCost ? 0 : f.profit, "Hoa hồng ↔ booking");

  // Tiền thật ra / vào quỹ = lãi + phần chưa vào lãi tour + các khoản còn treo
  const held = guideAdvances(txns).reduce((t, g) => t + g.outstanding, 0);
  const cash = txns.reduce((t, x) => t + (x.kind === "CUSTOMER_IN" && x.resourceId ? 0 : TXN_SIGN[x.kind] * x.amount), 0); // guide thu hộ: tiền ở guide, chưa vào quỹ
  const services = d.services.filter((s) => s.bookingId === id);
  const hang = f.credited - f.sold - f.feesIn + (opsCost(services) - f.supplierPaid);
  near(cash, f.profit + f.unbooked + hang - held, "Tiền trong quỹ ↔ lãi + khoản còn treo", 2);

  // Khách mở link invoice
  const invoices = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, D).filter((x) => x.inv.status !== "VOID").map((x) => invoiceDocData(x, b, D, undefined, f.dues));
  if (invoices.length === 1 && b.status !== "CANCELLED" && !priceGap(goodsTotal(invoices[0].calc) * vndPerUnit(b, d.customerInvoices.find((x) => x.invoiceNo === invoices[0].invoiceNo)!), f.price)) {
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
  await noInvoiceFee();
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

describe("dữ liệu mẫu", () => {
  it("booking mẫu ở mọi chặng: các màn khớp nhau", async () => {
    for (const b of (await db()).bookings.filter((x) => !x.code.startsWith("MF-"))) await screens(b.id).catch((e) => { throw new Error(`${b.bookingNo} ${b.customerName}: ${e.message}`); });
  });
});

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
    expect([s.f.receivable, s.f.overpaid, s.f.fxDiff, s.f.revenue, s.f.profit]).toEqual([0, 0, fx, 50 * M + fx, 20 * M - fee + fx]);
    expect(s.commission.main.amount).toBeCloseTo((20 * M - fee + fx) * 0.08, 3);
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
    expect([s.f.receivable, s.f.overpaid, s.f.price, s.f.profit]).toEqual([0, 0, 25_010_000, 15_010_000 + total * (25_100 - 25_500)]);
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
    expect([s.f.revenue, s.f.refundDue, s.f.receivable, s.f.fxDiff]).toEqual([400 * 25_000, 600 * 26_000, 0, -1000 * 1000]); // giữ 400 USD đã về ở 25.000
    expect(await as(U.ops, () => OP.resolveCancel(b, sv, 3 * M))).toEqual({ refund: 0 });
    expect(await as(U.sales, () => RF.refundCustomer(b, {}, fd({ currency: "USD", originalAmount: 600, fxRate: 25_500, note: "Hoàn huỷ tour", payeeInfo: "Wise" })))).toEqual(ok);
    s = await screens(b);
    expect(s.f.refundDue).toBe(600 * 26_000); // mới đề nghị, tiền chưa đi
    const req = await lastReq(b);
    // Đã đề nghị đủ 600 USD (tỷ giá hoàn khác tỷ giá booking): nút Hoàn tiền không mời hoàn thêm phần lệch tỷ giá
    const form = async (open: { amount: number; currency: "VND" | "USD"; originalAmount?: number }[]) => refundForm(await db(), U.acc, s.b, s.f, D, open).amount;
    expect([await form([]), await form([{ amount: 600 * 25_500, currency: "USD", originalAmount: 600 }])]).toEqual([600, undefined]);
    expect(await as(U.acc, () => PR.markPaid([req.id], { date: D, accountId: wise }))).toEqual({ count: 1 });
    s = await screens(b);
    expect([s.f.refundDue, s.f.revenue, s.f.profit, s.f.supplierDue]).toEqual([0, 1000 * 25_000 - 600 * 25_500, 1000 * 25_000 - 600 * 25_500 - 3 * M, 3 * M]);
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
    expect(await edit(b, { startDate: addDays(D, 50), endDate: addDays(D, 54) })).toMatchObject(ok);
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

  it("(6a) thu hộ sales báo, Kế toán chưa xác nhận: tiền đã ở tay guide nên không chi bù / trả thẳng thêm phần đó", async () => {
    const b = await booking(), cong = await guideLine(b, 5 * M, "GUIDE"), an = await guideLine(b, M, "MEAL");
    await as(U.sales, () => customerPays(b, 4 * M, { accountId: `guide:${guide}` }));
    expect((await pay(b, cong, 3 * M)).fieldErrors?.amount).toContain("thu hộ chờ xác nhận");
    const settle = (amount: number) => as(U.ops, () => GS.settleGuide(b, guide, { date: D, held: 0, items: [{ serviceId: cong, due: 5 * M, actual: 5 * M }, { serviceId: an, due: M, actual: M }], extras: [], topUp: { amount, payeeInfo: "Tiền mặt" } }));
    expect((await settle(6 * M)).error).toContain("2.000.000đ");
    expect(await settle(2 * M)).toEqual(ok);
    await as(U.acc, async () => PR.markPaid([(await lastReq(b)).id], { date: D, accountId: bank }));
    await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id }]));
    const s = await screens(b);
    expect([s.held, s.f.supplierDue, s.f.paid, s.cash]).toEqual([0, 0, 4 * M, -2 * M]);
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
    expect([s.commission.state, Math.round(s.commission.main.amount), s.tour.closed, s.tour.profit]).toEqual(["FINAL", 20.6 * M * 0.08, true, 20.6 * M]); // 2.000 USD về ở 25.300, tỷ giá booking 25.000
    await pay(b, x, 30 * M);
    s = await screens(b);
    expect([s.tour.profit, s.f.supplierDue, s.report.net]).toEqual([20.6 * M, 0, 20.6 * M]);
    expect(await as(U.ops, () => BK.reopenOps(b, {}, fd({ reason: "Thiếu vé" })))).toEqual(ok);
    await service(b, 2 * M);
    s = await screens(b);
    expect([s.commission.state, s.tour.closed, s.f.profit]).toEqual(["ESTIMATED", false, 18.6 * M]);
    expect(await as(U.ops, () => BK.completeOps(b))).toEqual(ok);
    s = await screens(b);
    expect([s.commission.state, Math.round(s.commission.main.amount), s.tour.profit]).toEqual(["FINAL", 18.6 * M * 0.08, 18.6 * M]);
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

describe("quyết toán tour", () => {
  const done = { startDate: addDays(D, -5), endDate: addDays(D, -1) };
  const notes = async (b: string, u: User) => (await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 AND user_id = $2 ORDER BY created_at", [b, u.id])).map((x) => x.text);

  it("(10) khách trả nốt sau khi hoàn tất, tỷ giá khác và ngân hàng trừ phí: số chốt giữ nguyên tới khi Kế toán quyết toán", async () => {
    const b = await booking({ ...done, currency: "USD", fxRate: 25_000, landTourVN: 2000 });
    await service(b, 30 * M);
    await as(U.acc, () => customerPays(b, 600, usd(25_400)));
    expect((await as(U.acc, () => TS.settleTours([b]))).error).toContain("chưa Hoàn tất");
    expect(await as(U.ops, () => BK.completeOps(b))).toEqual(ok);
    // Đã về 600 USD × 400 = +240.000; 1.400 USD chưa thu tạm tính 25.000
    let s = await screens(b);
    expect([s.f.profit, s.commission.main.amount, s.commission.settled]).toEqual([20.24 * M, 20.24 * M * 0.08, undefined]);
    await as(U.sales, () => customerPays(b, 1400, { ...usd(25_000), kind: "BALANCE" }));
    await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: wise, received: 1390, fxRate: 24_700 }]));
    s = await screens(b);
    const more = -1400 * 300 - 10 * 24_700;
    expect([s.f.profit, s.commission.main.amount, s.f.drift, s.f.unbooked, s.report.net]).toEqual([20.24 * M, 20.24 * M * 0.08, more, more, 20.24 * M + more]);
    for (const u of [U.sales, U.ops]) expect((await as(u, () => TS.settleTours([b]))).error).toBeTruthy();
    expect(await as(U.acc, () => TS.settleTours([b]))).toEqual({ count: 1 });
    s = await screens(b);
    expect([s.f.profit, Math.round(s.commission.main.amount), s.f.drift, s.f.unbooked, s.report.net, s.commission.settled]).toEqual([20.24 * M + more, Math.round((20.24 * M + more) * 0.08), 0, 0, 20.24 * M + more, true]);
    expect((await notes(b, U.sales)).at(-1)).toContain("hoa hồng cập nhật");

    // Huỷ khoản ghi nhầm sau quyết toán: số chốt không tự đổi, báo lệch để quyết toán lại
    expect(await as(U.acc, async () => FI.voidTxn({ id: (await lastTxn(b, "CUSTOMER_IN")).id }, "nhầm"))).toMatchObject({ ok: true, count: 2 });
    s = await screens(b);
    expect([s.f.profit, s.f.drift]).toEqual([20.24 * M + more, -more]);
    expect(await as(U.acc, () => TS.settleTours([b]))).toEqual({ count: 1 });
    expect((await screens(b)).f.profit).toBe(20.24 * M);

    // Phí ngân hàng của khoản về sau quyết toán: chi phí công ty, không gắn tour đã chốt
    await as(U.sales, () => customerPays(b, 1400, { ...usd(25_000), kind: "BALANCE" }));
    await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: wise, received: 1390, fxRate: 25_000 }]));
    expect((await screens(b)).f.drift).toBe(0);
  });

  it("(11) mở lại tour đã quyết toán: báo Kế toán, hoàn tất lại thì chờ quyết toán lại; bỏ quyết toán giữ số", async () => {
    const b = await booking(done), x = await service(b, 10 * M);
    await as(U.ops, () => BK.completeOps(b));
    await as(U.acc, () => TS.settleTours([b]));
    expect(isSettled((await screens(b)).b)).toBe(true);
    expect(await as(U.ops, () => BK.reopenOps(b, {}, fd({ reason: "Thiếu vé" })))).toEqual(ok);
    expect((await notes(b, U.acc)).at(-1)).toContain("phải quyết toán lại");
    await as(U.ops, () => BK.patchServices(b, [x], { unitPrice: 12 * M }));
    await as(U.ops, () => BK.completeOps(b));
    let s = await screens(b);
    expect([s.f.profit, awaitsSettle(s.b)]).toEqual([28 * M, true]);
    await as(U.acc, () => TS.settleTours([b]));
    expect((await as(U.sales, () => TS.unsettleTour(b))).error).toBeTruthy();
    expect(await as(U.acc, () => TS.unsettleTour(b))).toEqual({});
    s = await screens(b);
    expect([s.f.profit, awaitsSettle(s.b)]).toEqual([28 * M, true]);
    expect((await as(U.acc, () => TS.unsettleTour(b))).error).toContain("chưa quyết toán");
  });

  it("(12) việc còn vướng chỉ nhắc, không chặn; đổi tỷ lệ hoa hồng sau khi hoàn tất không đổi tỷ lệ đã chốt", async () => {
    const b = await booking(done);
    await service(b, 10 * M, { date: addDays(D, -5) });
    await as(U.acc, () => customerPays(b, 15 * M));
    await as(U.ops, () => BK.completeOps(b));
    const s = await screens(b);
    expect(settleView(await db(), s.b, D).issues).toEqual(["Khách còn nợ 25.000.000", "Còn phải trả NCC 10.000.000", "1 dịch vụ thiếu hoá đơn"]);
    await q("UPDATE app.app_user SET rate_solo = 0.5 WHERE id = $1", [U.sales.id]);
    await as(U.acc, () => TS.settleTours([b]));
    await q("UPDATE app.app_user SET rate_solo = 0.08 WHERE id = $1", [U.sales.id]);
    expect(Math.round((await screens(b)).commission.main.amount)).toBe(2.4 * M);
  });
});

describe("cách tính lãi: theo tỷ giá booking", () => {
  it("(13) chênh tỷ giá không vào lãi tour, hoa hồng; Báo cáo tháng ghi dòng riêng; đổi cấu hình không sửa tour đã chốt", async () => {
    const mk = async () => { const b = await booking({ startDate: addDays(D, -5), endDate: addDays(D, -1), currency: "USD", fxRate: 25_000, landTourVN: 2000 }); await service(b, 30 * M); await as(U.acc, () => customerPays(b, 2000, usd(25_300))); return b; };
    const [a, c] = [await mk(), await mk()];
    await as(U.ops, () => BK.completeOps(a));
    const mode = (v: string) => as(U.boss, () => saveSettings({}, fd({ profitRate: v })));
    expect(await mode("BOOKING")).toEqual(ok);
    try {
      const [x, y] = [await screens(a), await screens(c)];
      expect([x.f.profit, x.report.net, y.f.profit, y.f.unbooked, y.report.net, Math.round(y.commission.main.amount)]).toEqual([20.6 * M, 20.6 * M, 20 * M, 0.6 * M, 20.6 * M, 1.6 * M]);
      expect((await mode("XYZ")).fieldErrors?.profitRate).toBeTruthy();
    } finally { await mode("RECEIVED"); }
    expect((await screens(c)).f.profit).toBe(20.6 * M);
  });
});

describe("phí thanh toán", () => {
  const kpi = async () => kpiRevenue((await db()).bookings.filter((b) => b.code.startsWith("MF-FEE")), U.sales.id, D.slice(0, 7));

  it("(14) OnePay 3,5%: phí vào invoice và công nợ, bù phí ngân hàng trong lãi, không vào KPI; đổi sang phần cọc, bỏ dòng", async () => {
    const b = await booking({ code: "MF-FEE1", currency: "USD", fxRate: 25_000, landTourVN: 2000 });
    await service(b, 30 * M);
    await as(U.boss, () => savePaymentFees({}, fd({ paymentFees: JSON.stringify({ fees: [{ method: "OnePay", pct: 3.5, fixed: 0 }, { method: "Wise", pct: 0, fixed: 0 }], auto: "OnePay" }) })));
    const { id } = await as(U.sales, () => IV.createInvoice(b));
    await noInvoiceFee();
    let s = await screens(b), c = s.invoices[0].calc;
    expect([c.subtotal, c.fee, c.total, c.totalDeposit, c.totalRemaining, s.f.receivable]).toEqual([2000, 70, 2070, 621, 1449, 2070 * 25_000]);
    expect(s.invoices[0].adjustments[0]).toMatchObject({ label: "Payment fee – OnePay 3.5%", amount: 70 });
    // Khách trả cọc 621 USD, OnePay giữ 3,5% = 21,73 USD
    await as(U.sales, () => customerPays(b, 621, usd(25_000)));
    await as(U.acc, async () => confirmCustomerPayments([{ id: (await lastTxn(b, "CUSTOMER_IN")).id, accountId: wise, received: 599.27 }]));
    s = await screens(b);
    const profit = 20 * M + 21 * 25_000 - 21.73 * 25_000;
    expect([s.f.receivable, s.f.dues[0].state, s.f.feesIn, s.f.profit, await kpi()]).toEqual([1449 * 25_000, "PAID", 21 * 25_000, profit, 50 * M]);

    // Phần còn lại khách trả tiền mặt: chỉ thu phí phần cọc
    expect((await as(U.sales, async () => setFee(id!, feeLine((await db()).settings.paymentFees, "OnePay", "DEPOSIT")))).error).toBeUndefined();
    s = await screens(b); c = s.invoices[0].calc;
    expect([c.fee, c.total, c.totalDeposit, s.f.receivable]).toEqual([21, 2021, 621, 1400 * 25_000]);
    await as(U.acc, () => customerPays(b, 1400, { ...usd(25_000), kind: "BALANCE" }));
    s = await screens(b);
    expect([s.f.receivable, s.f.feesIn, s.f.profit, s.invoices[0].calc.paidInFull]).toEqual([0, 21 * 25_000, profit, true]);
  });

  it("(15) khách trả bằng cách khác, còn thiếu đúng phần phí: bỏ phí thì hết nợ; sửa số tiền tay; giá đổi thì phí tính lại", async () => {
    const b = await booking({ code: "MF-FEE2", landTourVN: 40 * M });
    await service(b, 10 * M);
    const { id } = await as(U.sales, () => IV.createInvoice(b));
    const line = feeLine([{ method: "OnePay", pct: 3.5, fixed: 10_000 }], "OnePay")!;
    await as(U.sales, () => setFee(id!, line));
    expect((await screens(b)).f.receivable).toBe(41_410_000);
    expect(await edit(b, { landTourVN: 50 * M })).toMatchObject(ok);
    expect([(await screens(b)).invoices[0].calc.total]).toEqual([51_760_000]);
    await as(U.acc, () => customerPays(b, 50 * M));
    expect((await screens(b)).f.receivable).toBe(1_760_000);
    expect((await as(U.ops, () => IV.dropInvoiceFee(id!))).error).toBeTruthy();
    expect(await as(U.sales, () => IV.dropInvoiceFee(id!))).toEqual(ok);
    let s = await screens(b);
    expect([s.f.receivable, s.f.feesIn, s.f.profit]).toEqual([0, 0, 40 * M]);
    await as(U.sales, () => setFee(id!, { ...line, amount: 700_000, fee: { ...line.fee!, pct: null } }));
    s = await screens(b);
    expect([s.f.receivable, s.invoices[0].adjustments[0].label]).toEqual([700_000, "Payment fee – OnePay"]);
    for (const bad of [{ pct: 25 }, { pct: -1 }]) expect((await as(U.sales, () => setFee(id!, { ...line, fee: { ...line.fee!, ...bad } }))).error).toContain("từ 0 đến 20%");
  });

  it("(16) cấu hình: chặn ngoài khoảng, phương thức tự thêm phải có mức phí, chỉ Quản lý sửa", async () => {
    const save = (u: User, fees: object[], auto = "") => as(u, () => savePaymentFees({}, fd({ paymentFees: JSON.stringify({ fees, auto }) })));
    expect((await save(U.boss, [{ method: "OnePay", pct: 21, fixed: 0 }])).fieldErrors?.paymentFees).toContain("0 đến 20");
    expect((await save(U.boss, [{ method: "Wise", pct: 0, fixed: 0 }], "Wise")).fieldErrors?.paymentFees).toContain("chưa có mức phí");
    for (const u of [U.sales, U.acc]) expect((await save(u, [])).error).toBeTruthy();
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

describe("bấm ngẫu nhiên", () => {
  /** Chuỗi thao tác cố định theo số seed; dò sâu hơn: `FUZZ_SEED=1000 FUZZ_RUNS=300 npx vitest run tests/money-flow-db.test.ts -t ngẫu` */
  it("sau mỗi thao tác tiền mọi màn vẫn khớp; huỷ hết giao dịch thì mọi số về 0", async () => {
    const env = (k: string, v: number) => Number(process.env[k] ?? v);
    for (let run = env("FUZZ_SEED", 1), end = run + env("FUZZ_RUNS", 4); run < end; run++) {
      let r = run * 7919 + 13;
      const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
      const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
      const inUsd = rnd() < 0.5, over = rnd() < 0.4, ncc = await insert("supplier", { name: `MF NCC ${++n}`, code: `MFR${n}` });
      const b = await booking({ ...(inUsd ? { currency: "USD", fxRate: 25_000 + Math.floor(rnd() * 20) * 100, landTourVN: 1000 + Math.floor(rnd() * 3000) } : { landTourVN: (20 + Math.floor(rnd() * 60)) * M + Math.floor(rnd() * 1000) }), adults: 1 + Math.floor(rnd() * 5), ...(over ? { startDate: addDays(D, -5), endDate: addDays(D, -1) } : {}) });
      for (let i = 0; i < 3; i++) await service(b, (1 + Math.floor(rnd() * 12)) * M, { supplierId: pick([ncc, sup2]) });
      await guideLine(b, 2 * M, "TICKET");
      await guideLine(b, 4 * M, "GUIDE");
      const now = async () => { const d = await db(); return { d, b: d.bookings.find((x) => x.id === b)!, sv: d.services.filter((x) => x.bookingId === b), tx: d.finTxns.filter((t) => t.bookingId === b && !t.voidedAt) }; };
      const asked = async (...st: string[]) => (await q<{ id: string }>("SELECT DISTINCT p.id FROM app.payment_request p JOIN app.payment_request_line l ON l.request_id = p.id WHERE l.booking_id = $1 AND p.status = ANY($2::text[])", [b, st]))[0]?.id;
      const vnd = () => (1 + Math.floor(rnd() * 15)) * M, dollars = () => 50 + Math.floor(rnd() * 900), some = async () => pick((await now()).sv);
      const other = async (kind: "EXPENSE" | "INCOME") => { const { d, b: x } = await now(); return FI.saveTxn({}, fd({ kind, date: D, amount: M, bookingCode: x.bookingNo, accountId: bank, categoryId: d.finCategories.find((c) => c.active && c.direction === (kind === "EXPENSE" ? "OUT" : "IN"))!.id })); };
      const voidOf = (t: { id: string; kind: string; batchId?: string }) => as(U.boss, () => FI.voidTxn(t.batchId ? (t.kind === "SUPPLIER_PAY" ? { batchId: t.batchId } : { id: t.batchId }) : { id: t.id }, "nhầm"));
      const acts: Record<string, () => Promise<unknown>> = {
        "khách trả VND": () => as(U.acc, () => customerPays(b, vnd())),
        "khách trả USD": () => as(U.acc, () => customerPays(b, dollars(), usd(24_500 + Math.floor(rnd() * 15) * 100))),
        "sales báo": () => as(U.sales, () => (rnd() < 0.5 ? customerPays(b, vnd()) : customerPays(b, dollars(), usd(25_000)))),
        "guide thu hộ": () => as(pick([U.acc, U.sales]), () => customerPays(b, vnd(), { accountId: `guide:${guide}` })),
        "xác nhận": async () => {
          const t = (await now()).tx.find((x) => x.needsConfirm);
          const said = t && (t.currency === "USD" ? t.originalAmount! : t.amount);
          return t && as(U.acc, () => confirmCustomerPayments([{ id: t.id, accountId: t.currency === "USD" ? wise : bank, received: rnd() < 0.5 ? Math.round(said! * 0.98) : said, ...(t.currency === "USD" ? { fxRate: 24_900 } : {}), short: pick(["FEE", "UNDERPAID"] as const) }]));
        },
        "hoàn khách": () => as(U.acc, () => RF.refundCustomer(b, {}, fd({ note: "hoàn", confirm: "on", ...(rnd() < 0.5 ? { currency: "VND", originalAmount: vnd(), accountId: bank } : { currency: "USD", originalAmount: dollars(), fxRate: 25_600, accountId: wise }) }))),
        "đề nghị hoàn": () => as(U.sales, () => RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: vnd(), note: "hoàn", payeeInfo: "x" }))),
        "lập lệnh": async () => { const id = await asked("PENDING"); return id && as(U.acc, () => PR.markOrdered([id], { confirmUnverified: true })); },
        "đã chi": async () => { const id = await asked("PENDING", "ORDERED"); return id && as(U.acc, () => PR.markPaid([id], { date: D, accountId: bank, confirmUnverified: true }, rnd() < 0.3)); },
        "từ chối": async () => { const id = await asked("PENDING", "ORDERED"); return id && as(U.acc, () => PR.rejectRequests([id], "x")); },
        "trả NCC": async () => { const x = await some(); return pay(b, x.id, Math.max(1, Math.round(x.unitPrice * x.quantity * pick([0.3, 0.5, 1])))); },
        "trả bằng trả trước": async () => { const p = prepaidFunds((await now()).d).get(ncc), x = (await now()).sv.find((y) => y.supplierId === ncc); return p && x && pay(b, x.id, M, { accountId: p.id }); },
        "đề nghị NCC": async () => { const x = await some(); return as(U.ops, () => PR.createPaymentRequest({ kind: "DEPOSIT", items: [{ serviceId: x.id, amount: Math.max(1, Math.round(x.unitPrice * x.quantity * pick([0.3, 1]))) }] })); },
        "huỷ dịch vụ": async () => { const x = await some(); return as(U.ops, () => BK.patchServices(b, [x.id], { status: "CANCELLED", cancelFee: pick([0, 0.5, 2]) * M })); },
        "sửa giá": async () => { const x = await some(); return as(U.ops, () => BK.patchServices(b, [x.id], { unitPrice: Math.round(x.unitPrice * pick([0.5, 1.2])) })); },
        "NCC hoàn": async () => { const { d, sv } = await now(), x = sv.find((y) => y.supplierId && d.supplierPayments.some((p) => p.opsServiceId === y.id)); return x && as(pick([U.acc, U.ops]), () => RF.saveSupplierRefund(x.id, {}, fd({ amount: pick([0.3, 1, 2]) * M, date: D, accountId: pick([bank, "prepaid"]) }))); },
        "tạm ứng": () => as(pick([U.acc, U.ops]), () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: pick([1, 3]) * M, date: D, accountId: bank }))),
        "quyết toán": async () => {
          const { d, tx } = await now(), held = guideAdvances(tx).find((g) => g.resourceId === guide)?.outstanding ?? 0;
          const items = guideSettle(guide, b, d).mine.filter(() => rnd() < 0.7).map((l) => ({ serviceId: l.service.id, due: l.left, actual: Math.round(l.left * pick([1, 1, 1.1])) }));
          const left = Math.round(held - items.reduce((t, x) => t + x.actual, 0));
          return as(U.acc, () => GS.settleGuide(b, guide, { date: D, held, items, extras: [], ...(left > 0 ? { giveBack: { amount: left, accountId: bank } } : left < 0 ? { topUp: { amount: -left, accountId: bank } } : {}) }));
        },
        "chi khác": () => as(U.acc, () => other("EXPENSE")),
        "thu khác": () => as(U.acc, () => other("INCOME")),
        "đổi giá bán": async () => edit(b, { landTourVN: Math.round((await now()).b.landTourVN * pick([0.8, 1.1])), ...(inUsd && rnd() < 0.3 ? { fxRate: 25_800 } : {}) }),
        "dời ngày": async () => { const x = (await now()).b, by = pick([-2, 3]); return edit(b, { startDate: addDays(x.startDate, by), endDate: addDays(x.endDate, by) }); },
        "huỷ booking": () => cancel(b, Math.floor(rnd() * 5) * (inUsd ? 50 : M)),
        "khôi phục": () => as(U.sales, () => restoreBooking(b)),
        "xong với NCC": async () => { const x = (await now()).sv.find((y) => y.pendingAction === "CANCEL"); return x && as(U.ops, () => OP.resolveCancel(b, x.id, pick([0, 1]) * M)); },
        "hoàn tất": () => as(U.ops, () => BK.completeOps(b, { zeroOk: true })),
        "quyết toán tour": () => as(U.acc, () => TS.settleTours([b])),
        "mở lại": () => as(U.ops, () => BK.reopenOps(b, {}, fd({ reason: "x" }))),
        "tạo invoice": () => as(U.sales, () => IV.createInvoice(b, pick(["USD", "VND"] as const))),
        "phí thanh toán": async () => {
          const { d } = await now(), x = d.customerInvoices.find((i) => i.bookingId === b && i.status !== "VOID"), on = pick(["ALL", "DEPOSIT", "BALANCE"] as FeePart[]);
          const line = pick([undefined, feeLine(d.settings.paymentFees, "OnePay", on)!, { label: "x", amount: x?.currency === "VND" ? 500_000 : 20, fee: { method: "OnePay", on } }]);
          return x && as(U.sales, () => setFee(x.id, line));
        },
        "huỷ invoice": async () => { const x = (await now()).d.customerInvoices.find((i) => i.bookingId === b && i.status !== "VOID"); return x && as(U.sales, () => IV.voidInvoice(x.id, true)); },
        "huỷ khoản": async () => { const { tx } = await now(); return tx.length ? voidOf(pick(tx)) : undefined; },
      };
      const log = [`seed ${run} ${inUsd ? "USD" : "VND"}`];
      try {
        for (let i = 0; i < 25; i++) {
          const name = pick(Object.keys(acts));
          log.push(name);
          await acts[name](); // bị từ chối cũng được, miễn số không lệch
          await screens(b);
        }
        if ((await now()).b.opsStatus === "COMPLETED") await acts["mở lại"]();
        // Khoản đã hoàn / đã dùng thì bị chặn tới khi khoản sau nó được huỷ
        for (let left = (await now()).tx; left.length; left = (await now()).tx) {
          const why: string[] = [];
          for (const t of left) { const v = await voidOf(t); if (v.ok) break; why.push(`${t.kind}: ${v.error}`); }
          expect(why.length, `không huỷ được: ${why.join(" | ")}`).toBeLessThan(left.length);
          await screens(b);
        }
        const s = await screens(b);
        expect([s.f.paid, s.f.supplierPaid, s.f.supplierOver, s.held, s.cash]).toEqual([0, 0, 0, 0, 0]);
      } catch (e) {
        throw new Error(`${log.join(" → ")}\n${(e as Error).message}`, { cause: e });
      }
    }
  }, 600_000);
});
