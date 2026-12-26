import { describe, expect, it } from "vitest";
import { allocateTotal, inTourReport, monthEnd, monthlyReport, tourMonth, tourProfit } from "@/lib/domain/finance/reports";
import { guideAdvances } from "@/lib/domain/finance/guide";
import { fundBalances, ledgerRows, toPayments, toSupplierPayments } from "@/lib/domain/finance/txn";
import type { FinAccount, FinCategory, FinTxn } from "@/lib/domain/finance/types";
import { bookingFinance } from "@/lib/domain/finance";
import type { Booking, OpsService, Payment, Settings } from "@/lib/domain/types";

const acc = (x: Partial<FinAccount>): FinAccount => ({ id: "a1", name: "Tiền mặt", kind: "CASH", currency: "VND", openingBalance: 0, active: true, sort: 0, ...x });
const tx = (x: Partial<FinTxn>): FinTxn => ({ id: Math.random().toString(36).slice(2), date: "2026-11-10", kind: "EXPENSE", amount: 100, currency: "VND", ...x });

describe("fin_txn → dạng cũ", () => {
  it("tiền khách: hoàn tiền thành REFUND, bỏ dòng đã huỷ", () => {
    const ps = toPayments([
      tx({ id: "p1", kind: "CUSTOMER_IN", bookingId: "b", payKind: "DEPOSIT", amount: 500 }),
      tx({ id: "p2", kind: "CUSTOMER_REFUND", bookingId: "b", amount: 50 }),
      tx({ id: "p3", kind: "CUSTOMER_IN", bookingId: "b", amount: 70, voidedAt: "2026-11-11T00:00:00Z" }),
      tx({ id: "e", kind: "EXPENSE", categoryId: "c" }),
    ]);
    expect(ps.map((p) => [p.id, p.kind, p.amount])).toEqual([["p1", "DEPOSIT", 500], ["p2", "REFUND", 50]]);
  });
  it("trả NCC: gồm guide chi từ tạm ứng", () => {
    const sp = toSupplierPayments([
      tx({ id: "s1", kind: "SUPPLIER_PAY", opsServiceId: "sv", amount: 300 }),
      tx({ id: "s2", kind: "GUIDE_SPEND", opsServiceId: "sv", resourceId: "g", amount: 40 }),
      tx({ id: "s3", kind: "GUIDE_SPEND", resourceId: "g", amount: 10 }),
    ]);
    expect(sp.map((p) => [p.id, p.amount, !!p.byGuide])).toEqual([["s1", 300, false], ["s2", 40, true]]);
  });
});

describe("số dư quỹ", () => {
  const a = acc({ id: "a", openingBalance: 1000, openingDate: "2026-11-01" });
  const b = acc({ id: "b", name: "TK", kind: "BANK" });
  const usd = acc({ id: "u", currency: "USD", name: "TK USD" });
  const txns = [
    tx({ kind: "CUSTOMER_IN", bookingId: "x", accountId: "a", amount: 500, date: "2026-11-02" }),
    tx({ kind: "EXPENSE", categoryId: "c", accountId: "a", amount: 200, date: "2026-11-03" }),
    tx({ kind: "TRANSFER", accountId: "a", toAccountId: "b", amount: 300, date: "2026-11-04" }),
    tx({ kind: "GUIDE_ADVANCE", resourceId: "g", accountId: "a", amount: 100, date: "2026-11-05" }),
    tx({ kind: "GUIDE_SPEND", resourceId: "g", amount: 60, date: "2026-11-06" }),
    tx({ kind: "GUIDE_RETURN", resourceId: "g", accountId: "a", amount: 40, date: "2026-11-07" }),
    tx({ kind: "EXPENSE", categoryId: "c", accountId: "a", amount: 999, date: "2026-10-30" }), // trước ngày bắt đầu
    tx({ kind: "CUSTOMER_IN", bookingId: "x", accountId: "a", amount: 777, date: "2026-11-08", voidedAt: "x" }),
    tx({ kind: "CUSTOMER_IN", bookingId: "x", accountId: "u", amount: 2_550_000, currency: "USD", originalAmount: 100, fxRate: 25_500, date: "2026-11-08" }),
  ];
  it("đầu kỳ + thu − chi, chuyển quỹ 2 chiều, guide chi không qua quỹ, USD theo tiền gốc", () => {
    const m = new Map(fundBalances([a, b, usd], txns, 25_500).map((x) => [x.account.id, x.balance]));
    expect(m.get("a")).toBe(1000 + 500 - 200 - 300 - 100 + 40);
    expect(m.get("b")).toBe(300);
    expect(m.get("u")).toBe(100);
  });
  it("theo ngày", () => {
    expect(fundBalances([a], txns, 25_500, "2026-11-02")[0].balance).toBe(1500);
  });
  it("tạm ứng guide còn giữ", () => {
    expect(guideAdvances(txns)).toEqual([{ resourceId: "g", bookingId: undefined, advance: 100, collected: 0, spend: 60, returned: 40, outstanding: 0 }]);
  });
});

describe("sổ thu chi", () => {
  it("lô trả NCC gộp = 1 dòng", () => {
    const rows = ledgerRows([
      tx({ id: "1", kind: "SUPPLIER_PAY", opsServiceId: "s1", bookingId: "b1", batchId: "L", amount: 100 }),
      tx({ id: "2", kind: "SUPPLIER_PAY", opsServiceId: "s2", bookingId: "b2", batchId: "L", amount: 200 }),
      tx({ id: "3", kind: "CUSTOMER_IN", bookingId: "b1", amount: 50 }),
    ]);
    expect(rows).toHaveLength(2);
    const lot = rows.find((r) => r.batchId === "L")!;
    expect([lot.amount, lot.signed, lot.txns.length, lot.bookingIds]).toEqual([300, -300, 2, ["b1", "b2"]]);
  });
});

describe("trả NCC gộp: nhập tổng → chia hạn sớm trước", () => {
  it("100tr cho 10 khoản", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, due: 15_000_000, dueDate: `2026-12-${String(20 - i).padStart(2, "0")}` }));
    const r = allocateTotal(100_000_000, items);
    expect(r.left).toBe(0);
    expect(Object.keys(r.amounts)).toEqual(["s9", "s8", "s7", "s6", "s5", "s4", "s3"]);
    expect(r.amounts.s3).toBe(10_000_000);
    expect(Object.values(r.amounts).reduce((t, x) => t + x, 0)).toBe(100_000_000);
  });
  it("thừa tiền → báo phần dư; khoản không hạn trả sau", () => {
    const r = allocateTotal(500, [{ id: "x", due: 100 }, { id: "y", due: 200, dueDate: "2026-01-01" }]);
    expect(r).toEqual({ amounts: { y: 200, x: 100 }, left: 200 });
  });
});

const bk = (x: Partial<Booking>): Booking => ({
  id: "b", bookingNo: "EA26-0001", code: "C", salesId: "s", customerName: "K", adults: 2, children: 0, closedAt: "2026-10-01", startDate: "2026-11-01", endDate: "2026-11-05",
  status: "ACTIVE", landTourVN: 1000, landTourIntl: 0, airfare: 0, opsStatus: "IN_PROGRESS", ...x,
});
const fin = { price: 1000, sold: 1000, fxProfit: 0, feeProfit: 0, feesIn: 0, unbooked: 0, drift: 0, inRate: 1, revenue: 1000, awaiting: 0, refundDue: 0, cost: 700, profit: 300, marginPct: 30, minMargin: 15, marginFlag: null, paid: 1000, receivable: 0, dues: [], overpaid: 0, overdue: 0, credited: 1000, fxDiff: 0, holding: 0, supplierPaid: 600, supplierDue: 100, supplierOver: 0, ended: true, pendingServices: 0 };

describe("chốt tour", () => {
  it("vào báo cáo: đã gửi điều hành, đã kết thúc mà quên gửi, đã huỷ còn giữ tiền; tháng của tour huỷ = tháng huỷ", () => {
    const has = (x: Partial<Booking>, f = fin) => inTourReport(bk(x), f, "2026-11-10");
    expect(has({})).toBe(true);
    expect(has({ opsStatus: "NOT_SENT", endDate: "2026-12-05" })).toBe(false);
    expect(has({ opsStatus: "NOT_SENT" })).toBe(true);
    expect(has({ opsStatus: "NOT_SENT", endDate: "2026-12-05", status: "CANCELLED" })).toBe(true);
    expect(has({ status: "CANCELLED" }, { ...fin, revenue: 0, cost: 0 })).toBe(false);
    expect([tourMonth(bk({})), tourMonth(bk({ status: "CANCELLED", cancelledAt: "2026-09-02" })), tourMonth(bk({ status: "CANCELLED" }))]).toEqual(["2026-11", "2026-09", "2026-11"]);
  });
  it("lãi tour: đã chốt đọc số chụp, chưa chốt tạm tính; tour huỷ = tiền đang giữ, kể cả sau khi hoàn tất", () => {
    const f = (b: Booking) => tourProfit(b, bookingFinance(b, [{ status: "BOOKED", unitPrice: 700, quantity: 1 } as OpsService], [{ kind: "DEPOSIT", amount: 200, bookingId: "b" } as Payment], [], {} as Settings, "2026-12-01"));
    expect(f(bk({ landTourVN: 1000 }))).toMatchObject({ closed: false, revenue: 1000, cost: 700, profit: 300 });
    const closed = bk({ opsStatus: "COMPLETED", closeSnapshot: { closedAt: "x", revenue: 900, cost: 600, profit: 300, paid: 900, supplierPaid: 600 } });
    expect(f({ ...closed, landTourVN: 1000 })).toMatchObject({ closed: true, revenue: 900, cost: 600, profit: 300, unbooked: 0 });
    expect(f(bk({ status: "CANCELLED", landTourVN: 1000 }))).toMatchObject({ revenue: 200, profit: -500 });
    expect(f({ ...closed, status: "CANCELLED", landTourVN: 1000 })).toMatchObject({ closed: true, revenue: 200, cost: 700 });
  });
});

describe("báo cáo tháng", () => {
  const cats: FinCategory[] = [
    { id: "rent", name: "Thuê văn phòng", direction: "OUT", plGroup: "ADMIN", active: true, sort: 1 },
    { id: "sal", name: "Trả lương", direction: "OUT", plGroup: "NON_PL", active: true, sort: 2 },
    { id: "int", name: "Lãi tiền gửi", direction: "IN", plGroup: "FINANCE", active: true, sort: 3 },
  ];
  it("lãi gộp − chi công ty − lương + thu khác; chi trả lương (NON_PL) không tính 2 lần; tiền đầu / cuối tháng", () => {
    const a = acc({ id: "a", openingBalance: 1000, openingDate: "2026-10-01" });
    const txns = [
      tx({ kind: "EXPENSE", categoryId: "rent", accountId: "a", amount: 100, date: "2026-11-02" }),
      tx({ kind: "EXPENSE", categoryId: "sal", accountId: "a", amount: 400, date: "2026-11-05" }),
      tx({ kind: "INCOME", categoryId: "int", accountId: "a", amount: 10, date: "2026-11-30" }),
      tx({ kind: "CUSTOMER_IN", bookingId: "b", accountId: "a", amount: 50, date: "2026-10-15" }),
    ];
    const r = monthlyReport({ month: "2026-11", tours: [tourProfit(bk({}), fin)], txns, categories: cats, accounts: [a], usdRate: 25_500, payroll: { status: "FINAL", gross: 120 } });
    expect([r.tours, r.revenue, r.cost, r.gross, r.expenseTotal, r.incomeTotal, r.payroll, r.net]).toEqual([1, 1000, 700, 300, 100, 10, 120, 300 - 100 - 120 + 10]);
    expect(r.cash).toEqual({ opening: 1050, inflow: 10, outflow: 500, closing: 560 });
  });
  it("monthEnd", () => {
    expect([monthEnd("2026-02"), monthEnd("2026-12")]).toEqual(["2026-02-28", "2026-12-31"]);
  });
});
