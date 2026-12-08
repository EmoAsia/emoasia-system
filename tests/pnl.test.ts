import { describe, expect, it } from "vitest";
import type { FinCategory, FinEntry } from "@/lib/domain/accounting";
import { misaExport } from "@/lib/domain/misa";
import { entryAllocations, monthAdd, monthRange, profitAndLoss, type PnlTourMonth } from "@/lib/domain/pnl";

const cat = (id: string, plGroup: FinCategory["plGroup"], direction: FinCategory["direction"] = "OUT", ledgerCode?: string): FinCategory => ({
  id, name: id, plGroup, direction, ledgerCode, active: true, sort: 0,
});
const CATS = [
  cat("rent", "ADMIN", "OUT", "6427"),
  cat("ads", "SELLING", "OUT", "6417"),
  cat("interest", "FINANCE", "IN", "515"),
  cat("fine", "OTHER", "OUT", "811"),
  cat("salary-pay", "NON_PL", "OUT", "334"),
];
const en = (id: string, amount: number, p: Partial<FinEntry> = {}): FinEntry => ({
  id, accountId: "a", date: "2026-11-10", kind: amount > 0 ? "OTHER_IN" : "OTHER_OUT", amount, ...p,
});
const tour = (month: string, revenue: number, cost: number, fees = 0): PnlTourMonth => ({ month, revenue, cost, fees, count: 1, unsettled: 0 });

describe("tháng", () => {
  it("cộng tháng qua năm", () => {
    expect(monthAdd("2026-11", 3)).toBe("2027-02");
    expect(monthAdd("2026-01", -1)).toBe("2025-12");
    expect(monthRange("2026-11", "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("phân bổ chi phí", () => {
  it("1 tháng = tháng của ngày chi", () => {
    expect(entryAllocations({ date: "2026-11-10", amount: -100 })).toEqual([{ month: "2026-11", amount: -100 }]);
  });
  it("chia đều, tháng cuối nhận phần lẻ, giữ tổng", () => {
    const xs = entryAllocations({ date: "2026-11-28", periodMonth: "2026-12", allocateMonths: 3, amount: -100 });
    expect(xs.map((x) => x.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(xs.reduce((t, x) => t + x.amount, 0)).toBe(-100);
  });
});

describe("kết quả kinh doanh", () => {
  it("BH công ty đóng từ bảng lương vào chi phí theo phòng ban", () => {
    const r = profitAndLoss({
      months: ["2026-11"], tours: [], entries: [], categories: CATS,
      payroll: [{ month: "2026-11", status: "FINAL" as const, byDepartment: [{ department: "SALES", gross: 30, employerInsurance: 6 }, { department: "OPERATIONS", gross: 20, employerInsurance: 4 }] }],
    });
    expect(r.sellingTotal).toBe(36);
    expect(r.adminTotal).toBe(24);
    expect(r.selling.find((l) => l.key === "payroll-ins-selling")?.amount).toBe(6);
  });

  const payroll = [{ month: "2026-11", status: "FINAL" as const, byDepartment: [{ department: "SALES", gross: 30 }, { department: "OPERATIONS", gross: 20 }] }];

  it("lãi gộp − chi phí bán hàng / quản lý ± tài chính, khác → LN trước / sau thuế", () => {
    const r = profitAndLoss({
      months: ["2026-11"],
      tours: [tour("2026-11", 1000, 700, 10), tour("2026-10", 999, 0)],
      entries: [en("1", -50, { categoryId: "rent" }), en("2", -40, { categoryId: "ads" }), en("3", 5, { categoryId: "interest" }), en("4", -5, { categoryId: "fine" })],
      categories: CATS,
      payroll,
    });
    expect(r.grossProfit).toBe(290);
    expect(r.sellingTotal).toBe(70); // ads 40 + lương sales 30
    expect(r.adminTotal).toBe(70); // thuê 50 + lương điều hành 20
    expect(r.operatingProfit).toBe(150);
    expect(r.profitBeforeTax).toBe(150);
    expect(r.citEstimate).toBe(30);
    expect(r.profitAfterTax).toBe(120);
    expect(r.payrollMissing).toEqual([]);
  });

  it("trả lương / nộp thuế (NON_PL), chuyển quỹ, số dư đầu kỳ không vào lãi lỗ", () => {
    const r = profitAndLoss({
      months: ["2026-11"],
      tours: [],
      entries: [
        en("1", -50, { categoryId: "salary-pay" }),
        en("2", -100, { kind: "TRANSFER" }),
        en("3", 500, { kind: "OPENING" }),
      ],
      categories: CATS,
      payroll: [],
    });
    expect(r.profitBeforeTax).toBe(0);
    expect(r.nonPl).toEqual([expect.objectContaining({ key: "salary-pay", amount: -50 })]);
    expect(r.payrollMissing).toEqual(["2026-11"]);
    expect(r.citEstimate).toBe(0);
  });

  it("chi phí trả trước phân bổ theo tháng hạch toán, không theo ngày chi", () => {
    const entries = [en("1", -1200, { categoryId: "rent", date: "2026-10-30", periodMonth: "2026-11", allocateMonths: 12 })];
    const oct = profitAndLoss({ months: ["2026-10"], tours: [], entries, categories: CATS, payroll: [] });
    const nov = profitAndLoss({ months: ["2026-11"], tours: [], entries, categories: CATS, payroll: [] });
    expect(oct.adminTotal).toBe(0);
    expect(nov.adminTotal).toBe(100);
    const year = profitAndLoss({ months: monthRange("2026-01", "2026-12"), tours: [], entries, categories: CATS, payroll: [] });
    expect(year.adminTotal).toBe(200);
  });

  it("bút toán cũ chưa phân loại → thu / chi khác; phí ngân hàng cũ → quản lý", () => {
    const r = profitAndLoss({
      months: ["2026-11"],
      tours: [],
      entries: [en("1", -30), en("2", 10), en("3", -7, { kind: "BANK_FEE" })],
      categories: CATS,
      payroll: [],
    });
    expect(r.uncategorized).toBe(2);
    expect(r.otherExpense[0].amount).toBe(30);
    expect(r.otherIncome[0].amount).toBe(10);
    expect(r.adminTotal).toBe(7);
  });

  it("lỗ thì không ước tính thuế", () => {
    const r = profitAndLoss({ months: ["2026-11"], tours: [tour("2026-11", 100, 90)], entries: [en("1", -50, { categoryId: "rent" })], categories: CATS, payroll: [] });
    expect(r.profitBeforeTax).toBe(-40);
    expect(r.citEstimate).toBe(0);
    expect(r.profitAfterTax).toBe(-40);
  });
});

describe("MISA — thu / chi theo danh mục", () => {
  const base = { bookings: [], payments: [], services: [], supplierPayments: [], ledger: [], accounts: [{ id: "a", name: "VCB", kind: "BANK" as const, currency: "VND" as const, ledgerCode: "1121", active: true, sort: 0 }], invoices: [], adjustments: [], guideName: () => "", categories: CATS };

  it("chi thường: Nợ TK danh mục / Có TK quỹ; thu: Nợ quỹ / Có TK danh mục", () => {
    const x = misaExport({ ...base, month: "2026-11", entries: [en("1", -50, { categoryId: "rent", note: "Thuê VP" }), en("2", 5, { categoryId: "interest" })] });
    expect(x.payments[1].slice(6, 9)).toEqual(["6427", "1121", 50]);
    expect(x.receipts[1].slice(6, 9)).toEqual(["1121", "515", 5]);
  });

  it("chi phân bổ: Nợ 242 khi chi, mỗi tháng Nợ TK chi phí / Có 242", () => {
    const entries = [en("1", -300, { categoryId: "rent", date: "2026-11-05", allocateMonths: 3, note: "Thuê VP Q4" })];
    const nov = misaExport({ ...base, month: "2026-11", entries });
    expect(nov.payments[1].slice(6, 9)).toEqual(["242", "1121", 300]);
    expect(nov.journals[1].slice(4, 7)).toEqual(["6427", "242", 100]);
    const jan = misaExport({ ...base, month: "2027-01", entries });
    expect(jan.payments).toHaveLength(1);
    expect(jan.journals[1].slice(3, 7)).toEqual(["Phân bổ 3/3: Thuê VP Q4", "6427", "242", 100]);
  });

  it("trả lương (NON_PL) không qua 242", () => {
    const x = misaExport({ ...base, month: "2026-11", entries: [en("1", -80, { categoryId: "salary-pay", allocateMonths: 3 })] });
    expect(x.payments[1].slice(6, 9)).toEqual(["334", "1121", 80]);
    expect(x.journals).toHaveLength(1);
  });
});

describe("lương ghi tay", () => {
  const CATS2 = [
    ...CATS,
    { ...cat("pay-sell", "SELLING", "OUT", "6411"), isPayroll: true },
    { ...cat("pay-admin", "ADMIN", "OUT", "6421"), isPayroll: true },
  ];
  const entries = [
    en("1", -30, { categoryId: "pay-sell", date: "2026-10-31" }),
    en("2", -20, { categoryId: "pay-admin", date: "2026-10-31" }),
    en("3", -99, { categoryId: "pay-admin", date: "2026-11-30" }),
  ];
  const payroll = [{ month: "2026-11", status: "FINAL" as const, byDepartment: [{ department: "OPERATIONS", gross: 40 }] }];

  it("tháng chưa có bảng lương: dùng số ghi tay, không báo thiếu", () => {
    const r = profitAndLoss({ months: ["2026-10"], tours: [], entries, categories: CATS2, payroll });
    expect(r.sellingTotal).toBe(30);
    expect(r.adminTotal).toBe(20);
    expect(r.payrollMissing).toEqual([]);
    expect(r.payrollManual).toEqual(["2026-10"]);
  });

  it("tháng đã có bảng lương: bỏ số ghi tay, cảnh báo", () => {
    const r = profitAndLoss({ months: ["2026-11"], tours: [], entries, categories: CATS2, payroll });
    expect(r.adminTotal).toBe(40);
    expect(r.payrollIgnored).toEqual(["2026-11"]);
  });

  it("luỹ kế: cộng ghi tay tháng thiếu + bảng lương tháng có", () => {
    const r = profitAndLoss({ months: ["2026-10", "2026-11"], tours: [], entries, categories: CATS2, payroll });
    expect(r.sellingTotal + r.adminTotal).toBe(90);
  });
});
