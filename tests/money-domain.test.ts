import { afterEach, describe, expect, it, vi } from "vitest";
import { todayISO } from "@/lib/domain/dates";
import { monthlyReport } from "@/lib/domain/finance/reports";
import { ledgerRows } from "@/lib/domain/finance/txn";
import type { FinAccount, FinTxn } from "@/lib/domain/finance/types";
import { computeInvoice, defaultInvoiceLines, fmtUsd, invoiceTotals, type CustomerInvoice } from "@/lib/domain/invoice";

afterEach(() => vi.useRealTimers());
const txn = (o: Partial<FinTxn>): FinTxn => ({ id: Math.random().toString(), kind: "INCOME", date: "2026-12-10", amount: 1, currency: "VND", ...o }) as FinTxn;
const acc = (o: Partial<FinAccount>): FinAccount => ({ id: "v", name: "V", kind: "BANK", currency: "VND", openingBalance: 0, active: true, ...o }) as FinAccount;
const cash = (accounts: FinAccount[], txns: FinTxn[]) => monthlyReport({ month: "2026-12", tours: [], txns, categories: [], accounts, usdRate: 25_000 });

describe("hôm nay theo giờ Việt Nam", () => {
  it("0h–7h sáng không ra ngày hôm trước, dù server chạy UTC", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T18:30:00Z") });
    expect(todayISO()).toBe("2027-01-01");
    expect(todayISO(new Date("2026-12-31T16:59:00Z"))).toBe("2026-12-31");
  });
});

describe("báo cáo tháng: đầu kỳ + thu − chi = cuối kỳ", () => {
  const ok = (r: ReturnType<typeof cash>) => {
    const c = r.cash;
    expect(c.opening + c.inflow - c.outflow).toBe(c.closing);
    for (const k of ["vnd", "usd"] as const) {
      const m = k === "vnd" ? r.cash : r.cashUsd, sum = (inn: boolean) => r.flows.filter((x) => x.in === inn).reduce((t, x) => t + x[k], 0);
      expect([m.opening + m.inflow - m.outflow, sum(true), sum(false)].map((x) => x.toFixed(2))).toEqual([m.closing, m.inflow, m.outflow].map((x) => x.toFixed(2)));
    }
    return c;
  };
  it("đổi VND ↔ USD là tiền ra / vào quỹ VND; chuyển giữa hai quỹ VND thì không", () => {
    const c = ok(cash([acc({ openingBalance: 100 }), acc({ id: "v2" }), acc({ id: "u", currency: "USD" })], [
      txn({ kind: "TRANSFER", accountId: "v", toAccountId: "u", amount: 51 }), txn({ kind: "TRANSFER", accountId: "u", toAccountId: "v", amount: 20 }),
      txn({ kind: "TRANSFER", accountId: "v", toAccountId: "v2", amount: 5 }),
    ]));
    expect(c).toEqual({ opening: 100, inflow: 20, outflow: 51, closing: 69 });
  });
  it("tiền quỹ USD theo USD; khoản chưa ghi quỹ / guide đang giữ ở cột ngoài quỹ; tổng = tổng loại đó ở Sổ thu chi", () => {
    const txns = [
      txn({ kind: "CUSTOMER_IN", accountId: "u", amount: 26_000_000, currency: "USD", originalAmount: 1000, fxRate: 26_000 }),
      txn({ kind: "CUSTOMER_IN", accountId: "v", amount: 5_000_000 }), txn({ kind: "CUSTOMER_IN", amount: 7_000_000 }), txn({ kind: "CUSTOMER_IN", amount: 9_000_000, needsConfirm: true }),
      txn({ kind: "TRANSFER", accountId: "u", toAccountId: "v", amount: 2_600_000, currency: "USD", originalAmount: 100, fxRate: 26_000 }),
    ];
    const r = cash([acc({ openingBalance: 100 }), acc({ id: "u", currency: "USD", openingBalance: 50 })], txns);
    ok(r);
    expect(r.cashUsd).toEqual({ opening: 50, inflow: 1000, outflow: 100, closing: 950 });
    expect(r.cashTotal).toBe(100 + 7_600_000 + 950 * 25_000);
    expect(r.flows.find((x) => x.kind === "CUSTOMER_IN")).toEqual({ kind: "CUSTOMER_IN", in: true, vnd: 5_000_000, usd: 1000, outside: 7_000_000, total: 38_000_000 });
    expect(r.flows.filter((x) => x.kind === "TRANSFER").map((x) => [x.in, x.vnd, x.usd, x.total])).toEqual(expect.arrayContaining([[true, 2_600_000, 0, 0], [false, 0, 100, 0]]));
  });
  it("quỹ mở giữa tháng: số dư ban đầu ở đầu kỳ, giao dịch trước ngày mở không tính", () => {
    const c = ok(cash([acc({ openingBalance: 100, openingDate: "2026-12-15" })], [txn({ accountId: "v", amount: 30, date: "2026-12-05" }), txn({ accountId: "v", amount: 7, date: "2026-12-20" })]));
    expect(c).toEqual({ opening: 100, inflow: 7, outflow: 0, closing: 107 });
  });
});

describe("invoice", () => {
  const b = (landTourVN: number, adults: number) => ({ adults, children: 0, startDate: "2027-01-01", endDate: "2027-01-05", landTourVN, landTourIntl: 0, airfare: 0, currency: "USD" as const, fxRate: 25_500 });
  it("invoice USD mặc định của booking USD có tổng đúng bằng giá bán", () => {
    for (const [price, pax] of [[1000, 3], [10_010, 25], [15_980, 40], [999, 7]]) {
      const lines = defaultInvoiceLines(b(price, pax), 25_500, "USD");
      expect(invoiceTotals({ lines, depositLandPct: 30, depositOtherPct: 100, adjustments: [] } as unknown as CustomerInvoice).total).toBe(price);
    }
    expect([fmtUsd(333.33), fmtUsd(400.4), fmtUsd(1000)]).toEqual(["$333.33", "$400.40", "$1,000"]);
  });
  it("đợt cọc 100% có giảm giá: trả đủ tổng là hết nợ, không báo quá hạn phần đã giảm", () => {
    const inv = { lines: [{ group: "OTHER", description: "x", pax: 1, unitPrice: 1000 }], depositLandPct: 30, depositOtherPct: 100, adjustments: [{ label: "giảm", amount: -50 }], currency: "USD", fxRate: 25_000, issuedDate: "2026-12-01",
      installments: [{ id: "d", part: "DEPOSIT", label: "D", dueDate: "2026-12-10", amount: null }, { id: "b", part: "BALANCE", label: "B", dueDate: null, amount: null }] } as unknown as CustomerInvoice;
    const c = computeInvoice(inv, { payments: [{ kind: "DEPOSIT", amount: 950 * 25_000, currency: "USD", originalAmount: 950, date: "2026-12-09" }], arrival: "2027-01-10", today: "2026-12-20" });
    expect([c.balanceDue, c.installments[0].state, c.installments[0].amount]).toEqual([0, "PAID", 950]);
  });
});

describe("sổ thu chi", () => {
  it("tiền khách chờ xác nhận không hiện là đã huỷ", () => {
    const [a] = ledgerRows([txn({ kind: "CUSTOMER_IN", needsConfirm: true })]);
    const [v] = ledgerRows([txn({ kind: "CUSTOMER_IN", voidedAt: "2026-12-11" })]);
    expect([a.voided, a.awaiting, v.voided, v.awaiting]).toEqual([false, true, true, false]);
  });
});
