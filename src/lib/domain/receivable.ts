/**
 * Công nợ khách của một booking — nơi DUY NHẤT tính còn phải thu, từng đợt, quá hạn, trả thừa, số lẻ (booking, danh sách,
 * Dashboard, Tài chính, trang khách, MCP đọc từ `BookingFinance`, không tự tính lại).
 *
 * - Nợ tính theo tiền tệ khách phải trả: hoá đơn 1.000 USD nhận đủ 1.000 USD là hết nợ, tỷ giá lúc nhận cao hay thấp cũng vậy;
 *   phần VND lệch là `fxDiff` (chênh tỷ giá), không phải công nợ. Mọi số ở đây quy VND theo tỷ giá của booking / invoice.
 * - Tổng phải thu = invoice còn hiệu lực + phần giá bán chưa có trong invoice nào. Invoice nháp vượt phần giá bán còn thiếu
 *   (tạo thừa, giá vừa giảm) không làm tăng nợ; invoice đã gửi thì tính đủ (kể cả giảm trừ, phát sinh ngoài giá bán).
 * - Tiền gán invoice nào trả đợt của invoice đó; tiền chưa gán / trả thừa bù cho đợt có hạn sớm nhất.
 */
import { isHolding } from "./booking-state";
import { diffDays } from "./dates";
import { bookingRate, sellingPrice, type BookingMoney } from "./finance/price";
import { paymentInCurrency, priceTolerance, roundInv, type CustomerInvoice, type InstallmentPart, type InvoiceCurrency } from "./invoice";
import { coveredDues, isSmallRest, type DueStatus } from "./schedule";
import type { Booking, ID, ISODate, Payment } from "./types";
import { bookingInvoiceCalcs } from "../invoice-view";

/** Một đợt khách phải trả (VND); đợt không thuộc invoice nào = phần giá bán chưa có invoice */
export interface ArDue extends DueStatus {
  invoiceId?: ID;
  part: InstallmentPart;
  /** Còn phải trả theo tiền tệ ghi cho khách (invoice; chưa có invoice thì của booking) */
  currency: InvoiceCurrency;
  owed: number;
  /** Khách đã báo trả đủ đợt này, chờ Kế toán xác nhận → không tính quá hạn, không giục khách */
  waiting: boolean;
}

export interface CustomerAr {
  dues: ArDue[];
  receivable: number;
  /** Khách trả thừa */
  overpaid: number;
  /** Phần đã quá hạn (không gồm đợt đang chờ xác nhận) và ngày quá hạn đầu tiên */
  overdue: number;
  overdueSince?: ISODate;
  /** Đã thu quy theo tỷ giá booking / invoice (`paid` là số VND thực vào quỹ) */
  credited: number;
  /** Chênh tỷ giá = thực thu − đã thu theo tỷ giá booking / invoice */
  fxDiff: number;
  /** Phí thanh toán khách đã trả (theo tỷ lệ phần invoice đã thu), nằm trong `credited` — thu thêm ngoài giá bán */
  feesIn: number;
  /** Tỷ giá khách trả so với tỷ giá booking / invoice (1 = bằng nhau), bình quân mọi khoản đã thu, chưa kể hoàn */
  inRate: number;
}

type ArBooking = Pick<Booking, "id" | "status" | "holdUntil" | "startDate" | "landTourVN" | "landTourIntl" | "airfare"> & BookingMoney;

/** VND cho 1 đơn vị tiền tệ invoice khi tính công nợ: invoice USD của booking USD dùng tỷ giá booking (giá bán và invoice luôn khớp) */
export const vndPerUnit = (b: BookingMoney, inv: Pick<CustomerInvoice, "currency" | "fxRate">) =>
  inv.currency === "VND" ? 1 : b.currency === "USD" ? bookingRate(b) : inv.fxRate || 1;

const signed = (p: Payment) => (p.kind === "REFUND" ? -p.amount : p.amount);

export function customerAr(b: ArBooking, invoices: CustomerInvoice[], payments: Payment[], today: ISODate, waiting: Payment[] = [], soonDays = 7, /** VND đại lý đã trả thẳng NCC: giảm nợ, không phải tiền vào quỹ */ offset = 0): CustomerAr {
  const cash = payments.reduce((t, p) => t + signed(p), 0);
  const price = sellingPrice(b);
  const cur: InvoiceCurrency = b.currency ?? "VND";
  const usdRate = cur === "USD" ? bookingRate(b) : undefined;
  /** Khoản khách trả tính theo hợp đồng: theo tiền tệ + tỷ giá của invoice được gán, không gán thì của booking */
  const credit = (p: Payment, inv?: CustomerInvoice) => (inv ? paymentInCurrency(p, inv.currency, inv.fxRate) * vndPerUnit(b, inv) : paymentInCurrency(p, cur, bookingRate(b)) * bookingRate(b));

  const credits = new Map<Payment, number>();
  const inRate = () => {
    const [vnd, at] = payments.reduce(([v, c], p) => (p.kind === "REFUND" ? [v, c] : [v + p.amount, c + credits.get(p)!]), [0, 0]);
    return at > 0 ? vnd / at : 1;
  };

  // Booking huỷ: không còn đợt nào phải thu; số đã thu tính theo tiền tệ khách trả như phí huỷ và phần phải hoàn (`cancelMoney`)
  if (b.status === "CANCELLED") {
    for (const p of payments) credits.set(p, credit(p));
    const credited = Math.round([...credits.values()].reduce((t, n) => t + n, 0));
    return { dues: [], receivable: 0, overpaid: 0, overdue: 0, credited, fxDiff: Math.round(cash) - credited, feesIn: 0, inRate: inRate() };
  }

  const views = bookingInvoiceCalcs(b, invoices, payments, today).filter((v) => v.inv.status !== "VOID").sort((x, y) => Number(y.inv.status === "SENT") - Number(x.inv.status === "SENT"));
  const dues: (Omit<ArDue, "state" | "waiting" | "owed"> & { rate: number })[] = [];
  let room = price; // phần giá bán chưa có trong invoice nào
  let spare = offset; // tiền chưa trả cho đợt nào
  for (const { inv, calc, payments: mine } of views) {
    const vnd = (n: number) => Math.round(n * vndPerUnit(b, inv));
    for (const p of mine) credits.set(p, credit(p, inv));
    const got = mine.reduce((t, p) => t + credits.get(p)!, 0);
    spare += got;
    const sub = vnd(calc.subtotal);
    let left = inv.status === "DRAFT" && sub - Math.max(0, room) > priceTolerance(price) ? Math.max(0, room, got) : Infinity;
    room -= sub;
    const add = (id: string, label: string, part: InstallmentPart, dueDate: ISODate, n: number, covered: number) => {
      const amount = Math.min(left, vnd(n));
      if (amount <= 0) return;
      const c = Math.min(amount, vnd(covered));
      left -= amount;
      spare -= c;
      dues.push({ id: `${inv.id}:${id}`, bookingId: b.id, invoiceId: inv.id, part, currency: inv.currency, rate: vndPerUnit(b, inv), label: views.length > 1 ? `${label} · ${inv.invoiceNo}` : label, dueDate, amount, covered: c, remaining: amount - c });
    };
    for (const x of calc.installments) add(x.id, x.label, x.part, x.dueDate, x.amount, x.covered);
    if (calc.total - calc.scheduled > 0.5) add("rest", "Chưa lên lịch", "BALANCE", b.startDate, calc.total - calc.scheduled, 0);
  }
  if (room > (views.length ? priceTolerance(price) : 0)) {
    dues.push({ id: `${b.id}:rest`, bookingId: b.id, part: "BALANCE", currency: cur, rate: bookingRate(b), label: views.length ? "Chưa có invoice" : "Giá tour", dueDate: b.startDate, amount: room, covered: 0, remaining: room });
  }
  for (const p of payments) {
    if (credits.has(p)) continue;
    credits.set(p, credit(p));
    spare += credits.get(p)!;
  }
  const credited = [...credits.values()].reduce((t, n) => t + n, 0);

  dues.sort((x, y) => x.dueDate.localeCompare(y.dueDate));
  const pay = (x: (typeof dues)[number], n: number) => { x.covered += n; x.remaining -= n; };
  for (const x of dues) {
    const n = Math.min(x.remaining, Math.max(0, spare));
    pay(x, n);
    spare -= n;
  }
  // Số lẻ (phí chuyển khoản, làm tròn) không phải một đợt quá hạn: dồn sang đợt sau; đợt cuối chỉ còn số lẻ so với cả booking thì bỏ
  const open = dues.filter((x) => x.remaining > 0.5);
  const total = dues.reduce((t, x) => t + x.amount, 0);
  open.forEach((x, i) => {
    const next = open[i + 1];
    if (next ? isSmallRest(x.amount, x.remaining, usdRate) : isSmallRest(total, x.remaining, usdRate)) {
      if (next) { next.amount += x.remaining; next.remaining += x.remaining; }
      x.amount -= x.remaining;
      x.remaining = 0;
    }
  });

  const owed = dues.filter((x) => x.remaining > 0.5);
  const paidSoon = new Set<string>();
  const cover = (xs: typeof owed, money: number) => {
    for (const id of coveredDues(xs, money)) { paidSoon.add(id); money -= xs.find((x) => x.id === id)!.remaining; }
    return Math.max(0, money);
  };
  let loose = 0;
  for (const { inv } of views) loose += cover(owed.filter((x) => x.invoiceId === inv.id), waiting.filter((p) => p.invoiceId === inv.id).reduce((t, p) => t + credit(p, inv), 0));
  loose += waiting.filter((p) => !views.some((v) => v.inv.id === p.invoiceId)).reduce((t, p) => t + credit(p), 0);
  cover(owed.filter((x) => !paidSoon.has(x.id)), loose);

  // Đang giữ chỗ: khách chưa chốt nên chưa nợ ai, đợt cọc qua ngày không phải nợ quá hạn (hạn giữ chỗ mới là mốc phải xử lý)
  const holding = isHolding(b);
  const feesIn = views.reduce((t, { inv, calc }) => {
    if (!calc.fee) return t;
    const got = dues.reduce((s, x) => s + (x.invoiceId === inv.id ? x.covered : 0), 0);
    return t + calc.fee * vndPerUnit(b, inv) * Math.min(1, got / (calc.total * vndPerUnit(b, inv) || 1));
  }, 0);
  const out = dues.map(({ rate, ...x }): ArDue => {
    const days = diffDays(today, x.dueDate);
    const done = x.remaining <= 0.5;
    return { ...x, owed: roundInv(x.currency, x.remaining / rate), waiting: paidSoon.has(x.id), state: done ? "PAID" : days < 0 && !holding ? "OVERDUE" : x.covered > 0 ? "PARTIAL" : days <= soonDays ? "DUE_SOON" : "UPCOMING" };
  });
  const late = out.filter((x) => x.state === "OVERDUE" && !x.waiting);
  const sum = (xs: ArDue[]) => Math.round(xs.reduce((t, x) => t + x.remaining, 0));
  const small = (n: number) => (isSmallRest(price, n, usdRate) ? 0 : Math.round(n));
  return {
    dues: out, receivable: sum(out), overpaid: small(Math.max(0, spare)), overdue: sum(late), overdueSince: late[0]?.dueDate,
    credited: Math.round(credited), fxDiff: Math.round(cash - credited), feesIn: Math.round(feesIn), inRate: inRate(),
  };
}
