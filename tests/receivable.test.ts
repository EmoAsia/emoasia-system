import { describe, expect, it } from "vitest";
import { receivables } from "@/lib/domain/cashflow";
import { bookingFinance } from "@/lib/domain/finance";
import type { CustomerInvoice, Installment } from "@/lib/domain/invoice";
import { customerAr } from "@/lib/domain/receivable";
import type { Booking, Payment, Settings } from "@/lib/domain/types";

const RATE = 25_500, today = "2026-12-20";
const bk = (p: Partial<Booking> = {}): Booking => ({
  id: "b", bookingNo: "EA27-0001", code: "X", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2026-12-01", startDate: "2027-01-10", endDate: "2027-01-15",
  status: "ACTIVE", landTourVN: 1000, landTourIntl: 0, airfare: 0, currency: "USD", fxRate: RATE, opsStatus: "NOT_SENT", ...p,
});
const vndBk = (land: number, p: Partial<Booking> = {}) => bk({ currency: "VND", fxRate: 1, landTourVN: land, ...p });
const INST: Installment[] = [
  { id: "dep", part: "DEPOSIT", label: "Deposit", dueDate: "2026-12-05", amount: null },
  { id: "bal", part: "BALANCE", label: "Balance", dueDate: "2027-01-05", amount: null },
];
let n = 0;
const inv = (total: number, p: Partial<CustomerInvoice> = {}): CustomerInvoice => ({
  id: `i${++n}`, bookingId: "b", invoiceNo: `INV${n}`, issuedDate: "2026-12-01", currency: "USD", fxRate: RATE, lines: [{ group: "PACKAGE", description: "Tour", pax: 1, unitPrice: total }],
  depositLandPct: 30, depositOtherPct: 100, installments: INST, adjustments: [], docMode: "INVOICE", status: "SENT", token: `T${n}`, versions: [], viewCount: 0, ...p,
});
const usd = (x: number, rate = RATE, p: Partial<Payment> = {}): Payment => ({ id: `p${++n}`, bookingId: "b", date: "2026-12-10", kind: "DEPOSIT", amount: Math.round(x * rate), currency: "USD", originalAmount: x, fxRate: rate, ...p });
const vnd = (x: number, p: Partial<Payment> = {}): Payment => ({ id: `p${++n}`, bookingId: "b", date: "2026-12-10", kind: "DEPOSIT", amount: x, currency: "VND", ...p });
const sum = (xs: { remaining: number }[]) => xs.reduce((t, x) => t + x.remaining, 0);

describe("công nợ khách theo tiền tệ phải trả", () => {
  it("trả đủ 1.000 USD ở tỷ giá nào cũng hết nợ; phần VND lệch là chênh tỷ giá", () => {
    for (const invoices of [[], [inv(1000)]]) {
      for (const [rate, diff] of [[24_900, -600_000], [26_300, 800_000]]) {
        const ar = customerAr(bk(), invoices, [usd(1000, rate)], today);
        expect([ar.receivable, ar.overdue, ar.overpaid, ar.fxDiff]).toEqual([0, 0, 0, diff]);
      }
      // Trả 980 USD ở tỷ giá cao vẫn thiếu 20 USD, không phải trả thừa
      expect(customerAr(bk(), invoices, [usd(980, 26_200)], today).receivable).toBe(20 * RATE);
    }
  });
  it("booking USD, khách chuyển VND: quy theo tỷ giá booking", () => {
    expect(customerAr(bk(), [inv(1000)], [vnd(300 * RATE)], today)).toMatchObject({ receivable: 700 * RATE, overdue: 0, fxDiff: 0 });
  });
  it("tỷ giá booking đổi sau khi lập invoice USD: không sinh nợ ảo", () => {
    expect(customerAr(bk({ fxRate: 26_000 }), [inv(1000)], [usd(1000, 26_000)], today)).toMatchObject({ receivable: 0, overpaid: 0, fxDiff: 0 });
  });
  it("booking VND, invoice USD làm tròn theo đầu khách: trả đủ invoice là hết nợ", () => {
    const b = vndBk(20_000_000, { adults: 3 }), i = inv(261, { lines: [{ group: "PACKAGE", description: "Tour", pax: 3, unitPrice: 261 }] });
    expect(customerAr(b, [i], [usd(783, 25_100)], today)).toMatchObject({ receivable: 0, overpaid: 0, fxDiff: -783 * 400 });
  });
  it("giảm trừ trên invoice làm giảm nợ; phát sinh đã gửi cộng thêm nợ", () => {
    expect(customerAr(bk(), [inv(1000, { adjustments: [{ label: "Offered bank fee", amount: -50 }] })], [usd(950)], today).receivable).toBe(0);
    expect(customerAr(bk(), [inv(1000), inv(30)], [], today).receivable).toBe(1030 * RATE);
  });
  it("bookingFinance dùng đúng hàm này (paid = VND thực vào quỹ)", () => {
    const f = bookingFinance(bk(), [], [usd(1000, 25_100)], [], { minMarginB2C: 17, highMarginThreshold: 40 } as Settings, today, undefined, { invoices: [inv(1000)] });
    expect([f.price, f.paid, f.credited, f.receivable]).toEqual([1000 * RATE, 25_100_000, 1000 * RATE, 0]);
  });
});

describe("nhiều invoice, phần chưa có invoice", () => {
  it("bản nháp trùng giá không nhân đôi nợ; bản nháp tách phần còn lại thì theo lịch của nó", () => {
    const a = customerAr(bk(), [inv(1000), inv(1000, { status: "DRAFT" })], [usd(300)], today);
    expect([a.receivable, sum(a.dues)]).toEqual([700 * RATE, 700 * RATE]);
    const c = customerAr(bk(), [inv(500), inv(500, { status: "DRAFT" })], [], today);
    expect([c.receivable, c.dues.length]).toEqual([1000 * RATE, 4]);
    expect(customerAr(bk(), [inv(1000), inv(1000, { status: "VOID" })], [], today).receivable).toBe(1000 * RATE);
  });
  it("giá bán giảm khi invoice còn nháp: nợ theo giá bán mới", () => {
    expect(customerAr(bk({ landTourVN: 800 }), [inv(1000, { status: "DRAFT" })], [], today).receivable).toBe(800 * RATE);
  });
  it("giá bán tăng / chưa có invoice: phần thiếu đến hạn ngày khởi hành", () => {
    const a = customerAr(bk({ landTourVN: 1200 }), [inv(1000)], [usd(1000)], today);
    expect(a.dues.filter((x) => x.state !== "PAID").map((x) => [x.label, x.remaining, x.dueDate])).toEqual([["Chưa có invoice", 200 * RATE, "2027-01-10"]]);
    expect(customerAr(vndBk(5_000_000), [], [], "2027-01-12")).toMatchObject({ receivable: 5_000_000, overdue: 5_000_000, overdueSince: "2027-01-10" });
  });
  it("tiền gán invoice A không che đợt quá hạn của invoice B; tiền chưa gán bù đợt sớm nhất; trả thừa A bù B", () => {
    const a = inv(500), b = inv(500);
    expect(customerAr(bk(), [a, b], [usd(500, RATE, { invoiceId: a.id })], today)).toMatchObject({ receivable: 500 * RATE, overdue: 150 * RATE });
    expect(customerAr(bk(), [a, b], [usd(150)], today)).toMatchObject({ receivable: 850 * RATE, overdue: 150 * RATE });
    expect(customerAr(bk(), [a, b], [usd(1000, RATE, { invoiceId: a.id })], today)).toMatchObject({ receivable: 0, overpaid: 0 });
    expect(customerAr(bk(), [a, b], [usd(1100)], today).overpaid).toBe(100 * RATE);
  });
  it("hoàn tiền làm nợ tăng lại", () => {
    expect(customerAr(bk(), [inv(1000)], [usd(1000), usd(200, RATE, { kind: "REFUND", date: "2026-12-12" })], today).receivable).toBe(200 * RATE);
  });
});

describe("số lẻ và quá hạn", () => {
  it("dưới 5 USD và dưới 1% không phải nợ; đợt trước thiếu số lẻ thì dồn sang đợt sau", () => {
    expect(customerAr(bk(), [inv(1000)], [usd(996)], today)).toMatchObject({ receivable: 0, overdue: 0 });
    expect(customerAr(bk(), [inv(1000)], [usd(995)], today).receivable).toBe(5 * RATE);
    const a = customerAr(bk(), [inv(1000)], [usd(298)], today);
    expect(a.dues.map((x) => [x.state, x.owed])).toEqual([["PAID", 0], ["UPCOMING", 702]]);
    expect(a.overdue).toBe(0);
    // Booking 4 USD chưa trả đồng nào thì vẫn là nợ
    expect(customerAr(bk({ landTourVN: 4 }), [], [], today).receivable).toBe(4 * RATE);
  });
  it("khách đã báo trả, chờ Kế toán: vẫn còn phải thu nhưng không quá hạn", () => {
    const i = inv(1000);
    const a = customerAr(bk(), [i], [], today, [usd(300, RATE, { invoiceId: i.id })]);
    expect(a.dues.map((x) => [x.state, x.waiting])).toEqual([["OVERDUE", true], ["UPCOMING", false]]);
    expect([a.receivable, a.overdue]).toEqual([1000 * RATE, 0]);
    expect(receivables(a.dues, today).map((x) => [x.bucket, x.waiting])).toEqual([["CURRENT", true], ["CURRENT", false]]);
    expect(customerAr(bk(), [i], [], today, [usd(100)]).overdue).toBe(300 * RATE);
  });
  it("tuổi nợ theo hạn từng đợt; booking huỷ không còn nợ", () => {
    const a = customerAr(bk(), [inv(1000)], [usd(100)], today);
    expect(receivables(a.dues, today).map((x) => [x.label, x.amount, x.daysOverdue, x.bucket])).toEqual([["Deposit", 200 * RATE, 15, "D1_30"], ["Balance", 700 * RATE, 0, "CURRENT"]]);
    expect(customerAr(bk({ status: "CANCELLED" }), [inv(1000)], [usd(300)], today)).toMatchObject({ dues: [], receivable: 0, overdue: 0 });
  });
});
