import { computeInvoice, invoicePayments, resolvedAdjustments, type CustomerInvoice, type InvoiceCalc, type InvoiceDocData, type DocMode } from "./domain/invoice";
import type { ArDue } from "./domain/receivable";
import type { Booking, ISODate, Payment } from "./domain/types";

export interface InvoiceView {
  inv: CustomerInvoice;
  calc: InvoiceCalc;
  /** Các khoản khách trả tính cho invoice này */
  payments: Payment[];
}

/** Tính trạng thái từng invoice của booking (tiền trả phân bổ vào invoice, rồi vào từng đợt) */
export function bookingInvoiceCalcs(
  b: Pick<Booking, "id" | "startDate">,
  invoices: CustomerInvoice[],
  payments: Payment[],
  today: ISODate,
): InvoiceView[] {
  const own = invoices.filter((x) => x.bookingId === b.id);
  const pays = payments.filter((p) => p.bookingId === b.id);
  const active = own.filter((x) => x.status !== "VOID");
  return own.map((inv) => {
    const mine = inv.status === "VOID" ? pays.filter((p) => p.invoiceId === inv.id) : invoicePayments(inv, pays, active.length);
    return { inv, calc: computeInvoice(inv, { payments: mine, arrival: b.startDate, today }), payments: mine };
  });
}

/** Dữ liệu dựng invoice / receipt hiện tại (để xem, gửi, lưu phiên bản) */
export function invoiceDocData(
  v: Pick<InvoiceView, "inv" | "calc">,
  b: Pick<Booking, "bookingNo" | "customerName" | "email" | "phone" | "nationality"> & { status?: Booking["status"] },
  asOf: ISODate,
  mode: DocMode = v.inv.docMode,
  /** Công nợ booking (BookingFinance.dues): đợt nào khách đã trả đang chờ xác nhận */
  dues: Pick<ArDue, "id" | "waiting">[] = [],
): InvoiceDocData {
  const { inv } = v;
  const verifying = new Set(dues.filter((x) => x.waiting).map((x) => x.id));
  return {
    mode,
    invoiceNo: inv.invoiceNo,
    title: inv.title,
    issuedDate: inv.issuedDate,
    currency: inv.currency,
    code: b.bookingNo,
    customer: inv.billTo?.name ? inv.billTo : { name: b.customerName, email: b.email, phone: b.phone, address: b.nationality },
    lines: inv.lines,
    depositLandPct: inv.depositLandPct,
    depositOtherPct: inv.depositOtherPct,
    adjustments: resolvedAdjustments(inv, v.calc),
    notes: inv.notes,
    calc: verifying.size ? { ...v.calc, installments: v.calc.installments.map((x) => (verifying.has(`${inv.id}:${x.id}`) ? { ...x, verifying: true } : x)) } : v.calc,
    status: inv.status,
    bookingCancelled: b.status === "CANCELLED" || undefined,
    asOf,
  };
}
