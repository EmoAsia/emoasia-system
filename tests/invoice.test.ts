import { gapMoney } from "@/lib/booking-money";
import { describe, expect, it } from "vitest";
import {
  changedSinceSent, computeInvoice, defaultInstallments, defaultInvoiceLines, fmtInv, fmtUsd, invoiceInCurrency, invoiceNumber, invoicePayments, invoiceTotals, keepPaidInstallments, lineTotal, nextInvoiceNumber, priceGap, receivedUsd, uninvoiced,
  type Installment, type InvoiceDocData, type InvoiceLine,
} from "@/lib/domain/invoice";

const base = { depositLandPct: 15, depositOtherPct: 100, adjustments: [], currency: "USD" as const, fxRate: 25_500, issuedDate: "2026-11-01" };
const lines: InvoiceLine[] = [
  { group: "PACKAGE", description: "6-day tour Vietnam", pax: 7, unitPrice: 299 },
  { group: "OTHER", description: "International flight: Manila - Hanoi round-trip", pax: 7, unitPrice: 605 },
  { group: "OTHER", description: "20kg Check-in Baggage", pax: 3, unitPrice: 50 },
];
const ctx = (payments: { date: string; amount: number; kind?: "DEPOSIT" | "BALANCE" | "REFUND" }[] = [], today = "2026-11-20") => ({
  payments: payments.map((p) => ({ date: p.date, kind: p.kind ?? "DEPOSIT", currency: "USD" as const, originalAmount: p.amount, amount: p.amount * 25_500 })),
  arrival: "2026-12-22",
  today,
});

describe("invoice khách — tổng", () => {
  it("khớp mẫu: package + other, cọc 15% land + 100% vé, tổng cọc, còn lại", () => {
    const t = invoiceTotals({ ...base, lines });
    expect(t).toMatchObject({ package: 2093, other: 4385, subtotal: 6478, total: 6478, depositLand: 314, depositOther: 4385, totalDeposit: 4699, remaining: 1779, totalRemaining: 1779 });
    expect(fmtUsd(t.total)).toBe("$6,478");
  });
  it("FOC: 14 khách, 1 FOC → tính 13", () => {
    const t = invoiceTotals({ ...base, depositLandPct: 20, lines: [{ group: "PACKAGE", description: "Tour", pax: 14, foc: 1, unitPrice: 1000 }] });
    expect(t.package).toBe(13_000);
    expect(t.depositLand).toBe(2600);
  });
  it("giảm trừ sau Remaining balance → Total remaining balance", () => {
    const t = invoiceTotals({ ...base, lines, adjustments: [{ label: "Offered bank fee", amount: -50 }] });
    expect(t).toMatchObject({ subtotal: 6478, adjustments: -50, total: 6428, remaining: 1779, totalRemaining: 1729 });
  });
});

describe("invoice khách — đợt thanh toán", () => {
  it("mặc định: 1 đợt cọc + phần còn lại vào ngày đến", () => {
    const c = computeInvoice({ ...base, lines, installments: [] }, ctx());
    expect(c.installments.map((x) => [x.part, x.amount, x.dueDate, x.state])).toEqual([
      ["DEPOSIT", 4699, "2026-11-04", "OVERDUE"],
      ["BALANCE", 1779, "2026-12-22", "UPCOMING"],
    ]);
    expect(c.scheduled).toBe(c.total);
  });
  it("nhiều đợt cọc: đợt cuối tự tính phần cọc còn thiếu; trả dần → đã trả ngày …, một phần", () => {
    const inst: Installment[] = [
      { id: "a", part: "DEPOSIT", label: "1st deposit", dueDate: "2026-11-10", amount: 2000 },
      { id: "b", part: "DEPOSIT", label: "The rest deposit", dueDate: "2026-11-25", amount: null },
      { id: "c", part: "BALANCE", label: "Remaining balance", dueDate: null, amount: null },
    ];
    const c = computeInvoice({ ...base, lines, installments: inst }, ctx([{ date: "2026-11-09", amount: 1500 }, { date: "2026-11-12", amount: 1000 }]));
    expect(c.installments.map((x) => [x.amount, x.covered, x.state, x.paidOn])).toEqual([
      [2000, 2000, "PAID", "2026-11-12"],
      [2699, 500, "PARTIAL", undefined],
      [1779, 0, "UPCOMING", undefined],
    ]);
    expect(c).toMatchObject({ received: 2500, balanceDue: 3978, overpaid: 0 });
  });
  it("chốt theo số đã nhận: đợt 1 trả thiếu → phần thiếu dồn vào 'The rest deposit'", () => {
    const inst: Installment[] = [
      { id: "a", part: "DEPOSIT", label: "1st deposit", dueDate: "2026-11-10", amount: 2000, settle: true },
      { id: "b", part: "DEPOSIT", label: "The rest deposit", dueDate: "2026-11-25", amount: null },
      { id: "c", part: "BALANCE", label: "Remaining balance", amount: null },
    ];
    const c = computeInvoice({ ...base, lines, installments: inst }, ctx([{ date: "2026-11-10", amount: 1980 }]));
    expect(c.installments.map((x) => [x.amount, x.state, x.settled])).toEqual([
      [1980, "PAID", true],
      [2719, "DUE_SOON", false],
      [1779, "UPCOMING", false],
    ]);
    expect(c.installments[0].paidOn).toBe("2026-11-10");
  });
  it("hoàn tiền trừ vào đã nhận; trả thừa", () => {
    const c = computeInvoice({ ...base, lines: [{ group: "PACKAGE", description: "x", pax: 1, unitPrice: 1000 }], depositLandPct: 20, installments: [] },
      ctx([{ date: "2026-11-02", amount: 1200 }, { date: "2026-11-03", amount: 100, kind: "REFUND" }]));
    expect(c.received).toBe(1100);
    expect(c.overpaid).toBe(100);
    expect(c.installments.every((x) => x.state === "PAID")).toBe(true);
    expect(c.receipts.map((r) => [r.amount, r.refund])).toEqual([[1200, false], [100, true]]);
  });
  it("invoice VND: khoản USD quy theo tỉ giá đã ghi (amount VND)", () => {
    const c = computeInvoice(
      { ...base, currency: "VND", lines: [{ group: "PACKAGE", description: "Tour", pax: 2, unitPrice: 10_000_000 }], depositLandPct: 30, installments: [] },
      { payments: [{ date: "2026-11-02", kind: "DEPOSIT", currency: "USD", originalAmount: 240, amount: 6_000_000 }], arrival: "2026-12-22", today: "2026-11-05" },
    );
    expect(c.installments[0]).toMatchObject({ amount: 6_000_000, state: "PAID" });
    expect(fmtInv("VND", c.total)).toBe("20,000,000 VND");
  });
});

describe("invoice khách — số lẻ", () => {
  const one = (unitPrice: number, pax = 1): InvoiceLine[] => [{ group: "PACKAGE", description: "x", pax, unitPrice }];
  const f = (n: number) => fmtInv("USD", n);
  it("USD giữ cent của đơn giá, giảm trừ, tiền khách chuyển; cộng dọc khớp tổng", () => {
    const c = computeInvoice({ ...base, lines: one(999.5), depositLandPct: 30, adjustments: [{ label: "Offered bank fee", amount: -12.5 }], installments: [] }, ctx([{ date: "2026-11-02", amount: 100.45 }]));
    expect([c.subtotal, c.totalDeposit, c.remaining, c.totalRemaining, c.total].map(f)).toEqual(["$999.50", "$300", "$699.50", "$687", "$987"]);
    expect([c.received, c.balanceDue, c.receipts[0].amount].map(f)).toEqual(["$100.45", "$886.55", "$100.45"]);
    expect(c.installments.reduce((t, x) => t + x.amount, 0)).toBe(c.total);
    expect(c.scheduled).toBe(c.total);
  });
  it("đơn giá là tổng chẵn chia đầu khách: thành tiền vẫn chẵn; đơn giá có cent thật thì giữ", () => {
    expect([lineTotal(one(333.33, 3)[0], "USD"), lineTotal(one(299.99, 14)[0], "USD"), lineTotal(one(99.99)[0], "USD"), lineTotal(one(7_624_500.4, 7)[0], "VND")]).toEqual([1000, 4199.86, 99.99, 53_371_503]);
  });
  it("cọc 100% giữ đúng số lẻ, không vượt tổng", () => {
    const t = invoiceTotals({ ...base, lines: [{ group: "OTHER", description: "vé", pax: 1, unitPrice: 605.4 }] });
    expect([t.totalDeposit, t.remaining]).toEqual([605.4, 0]);
  });
  it("khách trả thiếu số lẻ (phí chuyển khoản): đợt cọc coi như xong, phần thiếu dồn sang đợt sau; đợt cuối thì là đã trả đủ", () => {
    const inv = { ...base, lines: one(1000), depositLandPct: 50, installments: [] };
    const dep = computeInvoice(inv, ctx([{ date: "2026-11-02", amount: 496 }]));
    expect(dep.installments.map((x) => [x.amount, x.state, x.paidOn])).toEqual([[496, "PAID", "2026-11-02"], [504, "UPCOMING", undefined]]);
    expect(dep.paidInFull).toBe(false);
    const all = computeInvoice(inv, ctx([{ date: "2026-11-02", amount: 500 }, { date: "2026-11-20", amount: 496 }], "2027-01-05"));
    expect([all.paidInFull, ...all.installments.map((x) => x.state), all.installments[1].paidOn]).toEqual([true, "PAID", "PAID", "2026-11-20"]);
    expect(computeInvoice(inv, ctx([{ date: "2026-11-02", amount: 990 }])).paidInFull).toBe(false);
  });
  it("sales tự ghi số tiền cọc khác %: tổng cọc và phần còn lại theo số đó", () => {
    const inst: Installment[] = [{ id: "a", part: "DEPOSIT", label: "Deposit", amount: 500 }, { id: "b", part: "BALANCE", label: "Rest", amount: null }];
    const c = computeInvoice({ ...base, lines: one(1000), depositLandPct: 30, installments: inst }, ctx());
    expect([c.totalDeposit, c.remaining, c.installments.map((x) => x.amount)]).toEqual([500, 500, [500, 500]]);
    expect(computeInvoice({ ...base, lines: one(1000), depositLandPct: 30, installments: [inst[1]] }, ctx())).toMatchObject({ totalDeposit: 0, remaining: 1000 });
  });
});

describe("bản đã gửi và bản hiện tại", () => {
  const inst: Installment[] = [{ id: "a", part: "DEPOSIT", label: "Deposit", amount: 500 }, { id: "b", part: "BALANCE", label: "Rest", amount: null }];
  const doc = (o: Partial<Parameters<typeof computeInvoice>[0]>, paid: number[] = [], notes?: string) => {
    const inv = { ...base, lines: [{ group: "PACKAGE" as const, description: "x", pax: 2, unitPrice: 500 }], installments: inst, ...o };
    return { ...inv, notes, code: "EA27-0001", invoiceNo: "I", mode: "INVOICE" as const, customer: { name: "A" }, asOf: "2026-11-20", calc: computeInvoice(inv, ctx(paid.map((amount) => ({ date: "2026-11-10", amount })))) } as InvoiceDocData;
  };
  it("khách trả tiền (đủ hay thiếu số lẻ) không phải là sửa invoice; đổi giá, giảm trừ, hạn, notes thì có", () => {
    expect(changedSinceSent(doc({}), doc({}, [500]))).toBe(false);
    expect(changedSinceSent(doc({}), doc({}, [497]))).toBe(false);
    for (const x of [doc({ lines: [{ group: "PACKAGE", description: "x", pax: 2, unitPrice: 510 }] }), doc({ adjustments: [{ label: "fee", amount: -5 }] }), doc({ installments: [{ ...inst[0], dueDate: "2026-12-01" }, inst[1]] }), doc({}, [], "Note")])
      expect(changedSinceSent(doc({}), x)).toBe(true);
  });
  it("đổi giá sau khi khách trả cọc: đợt đã trả chốt theo số đã nhận, đợt cuối không chốt", () => {
    const list = defaultInstallments("2026-11-01", "2026-12-22");
    const c = computeInvoice({ ...base, lines: [{ group: "PACKAGE", description: "x", pax: 1, unitPrice: 1000 }], installments: list }, ctx([{ date: "2026-11-02", amount: 1000 }]));
    expect(keepPaidInstallments(list, c).map((x) => x.settle)).toEqual([true, undefined]);
  });
  it("cọc khách đã báo trả, chờ Kế toán: lấy giá mới vẫn giữ đúng số cọc đã báo khách, phần tăng vào đợt sau", () => {
    const inv = { ...base, depositLandPct: 30, lines: [{ group: "PACKAGE" as const, description: "Tour", pax: 3, unitPrice: 375 }], installments: defaultInstallments("2026-11-01", "2026-12-22") };
    const none = computeInvoice(inv, ctx()), told = computeInvoice(inv, ctx([{ date: "2026-11-03", amount: 338 }]));
    const kept = keepPaidInstallments(inv.installments, none, told);
    expect(kept.map((x) => [x.amount, x.settle])).toEqual([[338, undefined], [null, undefined]]);
    const next = computeInvoice({ ...inv, lines: [{ ...inv.lines[0], pax: 4, unitPrice: 343 }], installments: kept }, ctx());
    expect(next.installments.map((x) => x.amount)).toEqual([338, 1034]);
    // Chưa ai báo trả: cọc tính theo tổng mới
    expect(keepPaidInstallments(inv.installments, none)).toEqual(inv.installments);
  });
});

describe("invoice khách — liên kết", () => {
  it("tiền thuộc invoice: gán đúng invoice; 1 invoice thì nhận cả khoản chưa gán", () => {
    const ps = [{ id: "1", invoiceId: "A" }, { id: "2" }, { id: "3", invoiceId: "B" }];
    expect(invoicePayments({ id: "A" }, ps, 1).map((p) => p.id)).toEqual(["1", "2"]);
    expect(invoicePayments({ id: "A" }, ps, 2).map((p) => p.id)).toEqual(["1"]);
  });
  it("đã nhận USD (tương thích)", () => {
    expect(receivedUsd([
      { kind: "DEPOSIT", amount: 119_824_500, currency: "USD", originalAmount: 4699 },
      { kind: "BALANCE", amount: 2_550_000, currency: "VND" },
      { kind: "REFUND", amount: 1_275_000, currency: "VND" },
    ], 25_500)).toBe(4699 + 100 - 50);
  });
  it("dòng mặc định từ booking (VND → USD / VND), số invoice", () => {
    const b = { adults: 6, children: 1, startDate: "2026-12-22", endDate: "2026-12-26", landTourVN: 53_371_500, landTourIntl: 0, airfare: 107_992_500 };
    expect(defaultInvoiceLines(b, 25_500)).toEqual([
      { group: "PACKAGE", description: "5-day tour Vietnam", pax: 7, unitPrice: 299 },
      { group: "OTHER", description: "Flights", pax: 7, unitPrice: 605 },
    ]);
    expect(defaultInvoiceLines(b, 25_500, "VND")[0].unitPrice).toBe(7_624_500);
    expect(invoiceNumber("221226-S7-DENA-5D-7P", 1)).toBe("221226-S7-DENA-5D-7P-INV1");
    expect(nextInvoiceNumber("C", ["C-INV1", "C-INV3"])).toBe("C-INV4");
    expect(nextInvoiceNumber("C", ["C-INV2"])).toBe("C-INV3");
  });
  it("đổi tiền tệ invoice: quy cả đơn giá, giảm trừ, đợt cố định; đợt tự tính giữ nguyên", () => {
    const inv = { currency: "USD" as const, fxRate: 25_500, lines: [{ group: "PACKAGE" as const, description: "x", pax: 2, unitPrice: 349 }, { group: "PACKAGE" as const, description: "y", pax: 3, unitPrice: 333.33 }], adjustments: [{ label: "fee", amount: -50 }], installments: [{ id: "a", part: "DEPOSIT" as const, label: "D", amount: 200 }, { id: "b", part: "BALANCE" as const, label: "B", amount: null }] };
    const v = invoiceInCurrency(inv, "VND");
    expect([v.currency, v.lines.map((l) => l.unitPrice), v.adjustments[0].amount, v.installments.map((x) => x.amount)]).toEqual(["VND", [8_899_500, 8_500_000], -1_275_000, [5_100_000, null]]);
    expect(invoiceInCurrency({ ...v, lines: [v.lines[0]] }, "USD").lines[0].unitPrice).toBe(349);
    expect(invoiceInCurrency(inv, "USD")).toBe(inv);
  });
  it("phần giá bán chưa có invoice: cùng tiền tệ so đúng số, lệch làm tròn thì coi là đủ", () => {
    const b = { adults: 2, children: 0, startDate: "2026-12-22", endDate: "2026-12-26", landTourVN: 1000, landTourIntl: 0, airfare: 0, currency: "USD" as const, fxRate: 25_500 };
    const inv = (total: number, p: object = {}) => ({ ...base, currency: "USD" as const, fxRate: 25_000, lines: [{ group: "PACKAGE" as const, description: "x", pax: 1, unitPrice: total }], ...p });
    expect(uninvoiced(b, [inv(600)], 25_500, "USD")).toBe(400);
    expect(uninvoiced(b, [inv(600)], 25_500, "VND")).toBe(400 * 25_500);
    expect(uninvoiced(b, [inv(600), inv(400)], 25_500, "USD")).toBeUndefined();
    expect(uninvoiced(b, [inv(998)], 25_500, "USD")).toBeUndefined();
  });
  it("cảnh báo lệch giá booking", () => {
    expect(priceGap(100_000_000, 100_000_000)).toBeUndefined();
    expect(priceGap(100_300_000, 100_000_000)).toBeUndefined();
    expect(priceGap(98_000_000, 100_000_000)).toBe(-2_000_000);
    // Booking USD nói bằng USD như giá bán ngay cạnh đó
    expect(gapMoney({ currency: "USD", fxRate: 25_500 }, -6_298_500, 34_986_000)).toEqual({ gap: "−247 USD", text: "Tổng các invoice 1,125 USD, giá bán booking 1,372 USD (lệch −247 USD)" });
    expect(gapMoney({ currency: "VND" }, 2_000_000, 100_000_000).gap).toBe("+2.000.000đ");
  });
});
