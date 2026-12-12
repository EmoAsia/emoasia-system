import { describe, expect, it } from "vitest";
import { bookingFinance } from "@/lib/domain/finance";
import { monthlyReport, tourProfit, tourRevenue } from "@/lib/domain/finance/reports";
import { balancesByHolder, bookingExtras, fundBalances, plMonthOf } from "@/lib/domain/finance/txn";
import type { FinAccount, FinCategory, FinTxn } from "@/lib/domain/finance/types";
import type { Booking, OpsService, Settings } from "@/lib/domain/types";

const tx = (x: Partial<FinTxn>): FinTxn => ({ id: Math.random().toString(36).slice(2), date: "2026-11-10", kind: "EXPENSE", amount: 100, currency: "VND", ...x });
const acc = (x: Partial<FinAccount>): FinAccount => ({ id: "a1", name: "Q", kind: "CASH", currency: "VND", openingBalance: 0, active: true, sort: 0, ...x });
const settings = { usdRate: 25_000, highMarginThreshold: 40, minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12, requestSources: [], paymentMethods: [] } as Settings;
const booking = (x: Partial<Booking> = {}) =>
  ({ id: "b", code: "T1", status: "CONFIRMED", opsStatus: "IN_PROGRESS", landTourVN: 1000, landTourIntl: 0, airfare: 0, adults: 2, children: 0, startDate: "2026-11-01", endDate: "2026-11-20", ...x }) as Booking;
const svc = (amount: number) => ({ id: "s", bookingId: "b", unitPrice: amount, quantity: 1, status: "BOOKED" }) as OpsService;

describe("Chi / Thu khác gắn booking → lãi tour", () => {
  const txns = [
    tx({ kind: "EXPENSE", bookingId: "b", amount: 50 }),
    tx({ kind: "INCOME", bookingId: "b", amount: 20 }),
    tx({ kind: "EXPENSE", bookingId: "b", amount: 999, voidedAt: "2026-11-11T00:00:00Z" }),
    tx({ kind: "EXPENSE", bookingId: "other", amount: 7 }),
    tx({ kind: "CUSTOMER_IN", bookingId: "b", amount: 500 }),
  ];
  it("bookingExtras chỉ cộng Chi / Thu khác còn hiệu lực của booking", () => {
    expect(bookingExtras(txns, "b")).toEqual({ cost: 50, income: 20 });
  });
  it("chi phí + lãi gồm khoản thêm; còn nợ NCC chỉ tính dịch vụ", () => {
    const f = bookingFinance(booking(), [svc(600)], [], [], settings, "2026-11-30", bookingExtras(txns, "b"));
    expect([f.cost, f.profit, f.supplierDue, f.extraCost, f.extraIncome]).toEqual([650, 1000 + 20 - 650, 600, 50, 20]);
    expect(tourRevenue(booking(), f)).toBe(1020);
    expect(tourProfit(booking(), f).profit).toBe(370);
  });
});

describe("Báo cáo tháng: tháng ghi nhận, bỏ khoản gắn booking", () => {
  const cats: FinCategory[] = [{ id: "rent", name: "Văn phòng", direction: "OUT", plGroup: "ADMIN", active: true, sort: 1 }];
  it("tính theo tháng ghi nhận, không tính lại khoản gắn booking", () => {
    const txns = [
      tx({ categoryId: "rent", amount: 100, date: "2026-12-03", recognizedMonth: "2026-11" }),
      tx({ categoryId: "rent", amount: 30, date: "2026-11-05" }),
      tx({ categoryId: "rent", amount: 40, date: "2026-11-06", recognizedMonth: "2026-10" }),
      tx({ categoryId: "rent", amount: 9, date: "2026-11-07", bookingId: "b" }),
    ];
    const r = monthlyReport({ month: "2026-11", tours: [], txns, categories: cats, accounts: [], usdRate: 25_000 });
    expect(r.expenseTotal).toBe(130);
    expect(plMonthOf({ date: "2026-12-03" })).toBe("2026-12");
  });
});

describe("số dư theo người giữ", () => {
  it("gom người giữ × loại × tiền tệ, tổng quy VND, chưa gán ở cuối", () => {
    const accounts = [
      acc({ id: "1", kind: "CASH", currency: "VND", holder: "A", openingBalance: 100 }),
      acc({ id: "2", kind: "CASH", currency: "USD", holder: "A", openingBalance: 2 }),
      acc({ id: "3", kind: "BANK", currency: "VND", openingBalance: 50 }),
      acc({ id: "4", kind: "BANK", currency: "VND", holder: "B", openingBalance: 10 }),
    ];
    const r = balancesByHolder(fundBalances(accounts, [], 25_000), 25_000);
    expect(r.columns.map((c) => `${c.kind}|${c.currency}`)).toEqual(["CASH|USD", "CASH|VND", "BANK|VND"]);
    expect(r.rows.map((x) => [x.holder, x.totalVnd])).toEqual([["A", 50_100], ["B", 10], [undefined, 50]]);
    expect(r.total.totalVnd).toBe(50_160);
  });
  it("USD ghi với tỉ giá lúc ghi: số dư quỹ USD không đổi theo tỉ giá cài đặt", () => {
    const usd = acc({ id: "u", currency: "USD" });
    const t = tx({ kind: "INCOME", accountId: "u", currency: "USD", originalAmount: 100, fxRate: 25_000, amount: 2_500_000 });
    expect(fundBalances([usd], [t], 30_000)[0].balance).toBe(100);
  });
});
