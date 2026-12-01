import { describe, expect, it } from "vitest";
import {
  canSubmitSettlement, cashbook, cashLines, guideBalances, invoiceState, isPeriodLocked, monthlyReport, settlementChecks,
  settlementFigures, supplierReconciliation, vatFromGross, type BookingAdjustment, type GuideLedgerEntry,
} from "@/lib/domain/accounting";
import { bookingFinance } from "@/lib/domain/finance";
import type { Booking, OpsService, Payment, Settings, SupplierPayment } from "@/lib/domain/types";

const bk = (p: Partial<Booking> = {}): Booking => ({
  id: "b", code: "X1", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2026-10-01", startDate: "2026-11-20",
  endDate: "2026-11-25", status: "DONE", landTourVN: 100_000_000, landTourIntl: 0, airfare: 0, opsStatus: "COMPLETED", ...p,
});
const sv = (id: string, amount: number, p: Partial<OpsService> = {}): OpsService => ({
  id, bookingId: "b", category: "HOTEL", description: "KS", status: "BOOKED", unitPrice: amount, quantity: 1, ...p,
});
const pay = (id: string, amount: number, p: Partial<Payment> = {}): Payment => ({ id, bookingId: "b", date: "2026-11-01", amount, currency: "VND", kind: "DEPOSIT", ...p });
const led = (id: string, kind: GuideLedgerEntry["kind"], amount: number, p: Partial<GuideLedgerEntry> = {}): GuideLedgerEntry => ({
  id, bookingId: "b", resourceId: "g1", kind, amount, date: "2026-11-20", ...p,
});
const adj = (kind: BookingAdjustment["kind"], amount: number): BookingAdjustment => ({ id: kind, bookingId: "b", kind, amount, date: "2026-11-25", reason: "x" });

describe("sổ guide", () => {
  it("tạm ứng + thu hộ − chi hộ − nộp lại", () => {
    const [g] = guideBalances(
      [led("1", "ADVANCE", 5_000_000), led("2", "SPEND", 3_200_000), led("3", "RETURN", 21_800_000)],
      [pay("p", 20_000_000, { collectedByResourceId: "g1", kind: "BALANCE" })],
    );
    expect(g).toMatchObject({ advance: 5e6, collected: 20e6, spent: 3.2e6, returned: 21.8e6, balance: 0 });
  });
  it("chi vượt tạm ứng → công ty nợ guide, bù thêm thì về 0", () => {
    expect(guideBalances([led("1", "ADVANCE", 1e6), led("2", "SPEND", 1.5e6)], [])[0].balance).toBe(-500_000);
    expect(guideBalances([led("1", "ADVANCE", 1e6), led("2", "SPEND", 1.5e6), led("3", "TOPUP", 500_000)], [])[0].balance).toBe(0);
  });
});

describe("quyết toán", () => {
  const base = {
    booking: bk(),
    services: [sv("h", 40e6), sv("t", 13.5e6, { category: "TRANSPORT" }), sv("x", 5e6, { status: "CANCELLED" })],
    payments: [pay("d", 30e6, { fee: 600_000 }), pay("b", 72e6, { kind: "BALANCE", collectedByResourceId: "g1" })],
    supplierPayments: [{ id: "sp", opsServiceId: "h", date: "2026-11-10", amount: 40e6 }] as SupplierPayment[],
    adjustments: [adj("EXTRA", 2e6)],
    ledger: [led("r", "RETURN", 72e6)],
    budget: { id: "bu", bookingId: "b", price: 100e6, cost: 52e6, source: "SEND_TO_OPS" as const, lines: [
      { category: "HOTEL" as const, description: "KS", amount: 40e6 }, { category: "TRANSPORT" as const, description: "Xe", amount: 12e6 },
    ] },
  };
  it("doanh thu, chi phí, phí, lãi, so dự toán", () => {
    const f = settlementFigures(base);
    expect(f.revenue).toBe(102e6);
    expect(f.cost).toBe(53.5e6);
    expect(f.fees).toBe(600_000);
    expect(f.profit).toBe(102e6 - 53.5e6 - 600_000);
    expect(f.receivable).toBe(0);
    expect(f.supplierDue).toBe(13.5e6);
    expect(f.budget).toEqual({ price: 100e6, cost: 52e6, profit: 48e6 });
    expect(f.byCategory.find((c) => c.category === "TRANSPORT")).toMatchObject({ budget: 12e6, actual: 13.5e6, diff: 1.5e6 });
    expect(f.guides[0].balance).toBe(0);
  });
  it("tour huỷ: doanh thu = phí huỷ khách chịu, chi phí = phí huỷ NCC", () => {
    const f = settlementFigures({
      ...base, booking: bk({ status: "CANCELLED" }), adjustments: [adj("CANCEL_FEE", 10e6)],
      services: [sv("c", 4e6, { category: "CANCELLATION", status: "CANCELLED" }), sv("h", 40e6, { status: "CANCELLED" })],
      payments: [pay("d", 30e6), pay("r", 20e6, { kind: "REFUND" })], ledger: [],
    });
    expect(f.revenue).toBe(10e6);
    expect(f.cost).toBe(4e6);
    expect(f.receivable).toBe(0);
  });
  it("điều kiện gửi duyệt", () => {
    const f = settlementFigures(base);
    const checks = settlementChecks(bk(), f, base.services, "2026-12-01", "Chi phí chuẩn (import)");
    expect(canSubmitSettlement(checks)).toBe(true);
    expect(checks.find((c) => c.key === "supplier")?.ok).toBe(false); // cảnh báo, không chặn
    const notEnded = settlementChecks(bk({ endDate: "2026-12-05" }), f, base.services, "2026-12-01", "Chi phí chuẩn (import)");
    expect(canSubmitSettlement(notEnded)).toBe(false);
    const withImport = settlementChecks(bk(), f, [sv("i", 1, { description: "Chi phí chuẩn (import)" })], "2026-12-01", "Chi phí chuẩn (import)");
    expect(canSubmitSettlement(withImport)).toBe(false);
    const guideOpen = settlementFigures({ ...base, ledger: [] });
    expect(canSubmitSettlement(settlementChecks(bk(), guideOpen, base.services, "2026-12-01", "x"))).toBe(false);
  });
  it("giá bán có thu thêm / giảm giá, lợi nhuận trừ phí thu tiền", () => {
    const settings = { usdRate: 25000, highMarginThreshold: 40, minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12, requestSources: [], paymentMethods: [] } as Settings;
    const f = bookingFinance(bk(), [sv("h", 50e6)], [pay("d", 30e6, { fee: 500_000 })], [], settings, "2026-12-01", [adj("EXTRA", 3e6), adj("DISCOUNT", 1e6)]);
    expect(f.price).toBe(102e6);
    expect(f.profit).toBe(102e6 - 50e6 - 500_000);
  });
});

describe("sổ quỹ", () => {
  const lines = cashLines({
    payments: [
      pay("d", 30e6, { accountId: "bank", fee: 600_000, date: "2026-10-05" }),
      pay("b", 72e6, { accountId: "cash", collectedByResourceId: "g1", date: "2026-11-21" }),
      pay("r", 1e6, { accountId: "bank", kind: "REFUND", date: "2026-11-28" }),
    ],
    supplierPayments: [
      { id: "sp", opsServiceId: "h", date: "2026-11-10", amount: 40e6, accountId: "bank" },
      { id: "sp2", opsServiceId: "t", date: "2026-11-22", amount: 3e6 },
    ],
    ledger: [led("a", "ADVANCE", 5e6, { accountId: "cash", date: "2026-11-19" }), led("s", "SPEND", 3e6, { supplierPaymentId: "sp2" }), led("r", "RETURN", 74e6, { accountId: "cash", date: "2026-11-26" })],
    entries: [{ id: "o", accountId: "cash", date: "2026-10-01", kind: "OPENING", amount: 10e6, note: "Số dư đầu" }],
    bookingCode: () => "X1",
    serviceBooking: () => ({ bookingId: "b", label: "X1 · KS" }),
    guideName: () => "Thành",
  });
  it("guide thu hộ không vào quỹ tới khi nộp lại; chi hộ của guide không trừ quỹ lần 2", () => {
    const cash = cashbook(lines, "cash", "2026-11-01", "2026-11-30");
    expect(cash.opening).toBe(10e6);
    expect(cash.rows.map((r) => r.kind)).toEqual(["GUIDE_ADVANCE", "GUIDE_RETURN"]);
    expect(cash.closing).toBe(10e6 - 5e6 + 74e6);
    const bank = cashbook(lines, "bank", "2026-10-01", "2026-11-30");
    expect(bank.closing).toBe(30e6 - 600_000 - 40e6 - 1e6);
    expect(bank.inflow).toBe(30e6);
  });
});

describe("kỳ kế toán & báo cáo", () => {
  it("khoá theo tháng", () => {
    expect(isPeriodLocked([{ month: "2026-11" }], "2026-11-30")).toBe(true);
    expect(isPeriodLocked([{ month: "2026-11" }], "2026-12-01")).toBe(false);
  });
  it("báo cáo tháng ghi nhận theo ngày kết thúc tour; đã duyệt dùng số chốt", () => {
    const f = { revenue: 100, cost: 60, fees: 1, profit: 39, paid: 100 };
    const r = monthlyReport("2026-11", [
      { booking: bk({ id: "1", endDate: "2026-11-25", settlementStatus: "APPROVED", settlementSnapshot: { approvedAt: "x", revenue: 110, cost: 60, fees: 1, profit: 49 } }), figures: f },
      { booking: bk({ id: "2", endDate: "2026-11-02" }), figures: f },
      { booking: bk({ id: "3", endDate: "2026-12-10" }), figures: { ...f, paid: 30 } },
    ]);
    expect(r.rows.map((x) => x.bookingId)).toEqual(["2", "1"]);
    expect(r.revenue).toBe(210);
    expect(r.profit).toBe(88);
    expect(r.settledCount).toBe(1);
    expect(r.prepaid).toBe(30);
  });
  it("đối chiếu NCC: gộp biến thể tên, phát sinh / đã trả / còn nợ / thiếu hoá đơn", () => {
    const rows = supplierReconciliation(
      "2026-11",
      [
        { ...sv("1", 10e6, { supplierName: "Xe Minh Phát", date: "2026-11-05", vat: "VAT" }), bookingEndDate: "2026-11-06" },
        { ...sv("2", 5e6, { supplierName: "xe minh phat", date: "2026-11-20", vat: "VAT", invoiceNo: "001" }), bookingEndDate: "2026-11-21" },
        { ...sv("3", 7e6, { supplierName: "KS A", date: "2026-12-02" }), bookingEndDate: "2026-12-03" },
      ],
      [{ id: "p", opsServiceId: "1", date: "2026-11-30", amount: 10e6 }],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Xe Minh Phát", incurred: 15e6, paidInPeriod: 10e6, balance: 5e6, vatServices: 2, missingInvoices: 1 });
  });
});

describe("hoá đơn", () => {
  it("tách VAT từ giá gồm thuế", () => {
    expect(vatFromGross(108_000_000, 8)).toBe(8_000_000);
    expect(vatFromGross(110_000_000, 10)).toBe(10_000_000);
  });
  it("trạng thái hoá đơn đầu ra", () => {
    expect(invoiceState({ vatRequired: true }, [])).toBe("PENDING");
    expect(invoiceState({ vatRequired: true }, [{ id: "i" }])).toBe("ISSUED");
    expect(invoiceState({ vatRequired: false }, [])).toBe("NOT_REQUIRED");
    expect(invoiceState({}, [])).toBe("UNKNOWN");
  });
});

import { misaExport, supplierCode } from "@/lib/domain/misa";
import { buildXlsx, crc32 } from "@/lib/xlsx";

describe("xuất MISA", () => {
  const b = bk({ id: "b", code: "201126-S6-TEST", endDate: "2026-11-25", vatRequired: true, invoiceBuyerName: "ACME Ltd", invoiceTaxCode: "0101" });
  const out = misaExport({
    month: "2026-11",
    bookings: [b],
    payments: [
      pay("d", 30e6, { date: "2026-10-01", accountId: "bank" }), // tháng trước → không xuất
      pay("x", 70e6, { date: "2026-11-21", kind: "BALANCE", collectedByResourceId: "g1" }),
      pay("y", 2e6, { date: "2026-11-22", accountId: "bank", fee: 50_000 }),
    ],
    services: [sv("h", 40e6, { supplierName: "Khách sạn Đức Thành", invoiceNo: "123", invoiceVatAmount: 3_636_364, invoiceReceivedAt: "2026-11-28" })],
    supplierPayments: [{ id: "sp", opsServiceId: "h", date: "2026-11-10", amount: 40e6, accountId: "bank" }, { id: "gsp", opsServiceId: "h", date: "2026-11-20", amount: 1 }],
    ledger: [led("a", "ADVANCE", 5e6, { accountId: "cash", date: "2026-11-19" }), led("r", "RETURN", 75e6, { accountId: "cash", date: "2026-11-26" }), led("s", "SPEND", 1, { opsServiceId: "h", supplierPaymentId: "gsp", date: "2026-11-20" })],
    entries: [],
    accounts: [{ id: "bank", name: "VCB", kind: "BANK", currency: "VND", ledgerCode: "1121", active: true, sort: 0 }, { id: "cash", name: "TM", kind: "CASH", currency: "VND", ledgerCode: "1111", active: true, sort: 0 }],
    invoices: [{ id: "i", bookingId: "b", invoiceNo: "0000045", invoiceDate: "2026-11-25", amount: 108e6, vatRate: 8, vatAmount: 8e6 }],
    adjustments: [adj("EXTRA", 2e6)],
    guideName: () => "Thành",
  });
  it("phiếu thu / chi / nghiệp vụ khác", () => {
    expect(out.receipts.slice(1).map((r) => [r[2], r[6], r[7], r[8]])).toEqual([["PT2611-001", "1121", "131", 2e6], ["PT2611-002", "1111", "141", 75e6]]);
    expect(out.payments.slice(1).map((r) => [r[6], r[7], r[8]])).toEqual([["6427", "1121", 50_000], ["331", "1121", 40e6], ["141", "1111", 5e6]]);
    expect(out.journals.slice(1).map((r) => [r[4], r[5], r[6]])).toEqual([["141", "131", 70e6], ["331", "141", 1]]);
  });
  it("doanh thu theo hoá đơn + phần không xuất HĐ; giá vốn có thuế đầu vào", () => {
    // HĐ 108tr (gồm VAT) ≥ doanh thu 102tr → không có dòng "không xuất HĐ"
    expect(out.sales.slice(1).map((r) => [r[9], r[12], r[13], r[14]])).toEqual([[100e6, 8e6, 108e6, "0000045"]]);
    expect(out.purchases.slice(1)[0]).toEqual(expect.arrayContaining(["KHACHSANDUCTHANH", 40e6 - 3_636_364, "1331", 3_636_364, 40e6, "123"]));
  });
  it("mã NCC, CRC32, file xlsx là zip", () => {
    expect(supplierCode("Xe Minh Phát")).toBe("XEMINHPHAT");
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const f = buildXlsx([{ name: "A", rows: [["x", 1]] }]);
    expect([f[0], f[1], f[2], f[3]]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });
});
