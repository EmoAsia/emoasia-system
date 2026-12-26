import "server-only";
import { todayISO } from "../domain/dates";
import { changedSinceSent, goodsTotal } from "../domain/invoice";
import { firstName } from "../domain/message";
import { vndPerUnit } from "../domain/receivable";
import type { Booking, User } from "../domain/types";
import { invoiceBadge } from "../invoice-labels";
import { bookingInvoiceCalcs } from "../invoice-view";
import { canRecordPayment } from "../rbac";
import { paymentsUrl } from "../trip-nav";
import { rowsOf } from "./core-cache";
import { customerDoc } from "./invoice-doc";
import { computeView, db, usersMap } from "./repo";

/** Dữ liệu trình soạn invoice — dùng chung cho ngăn invoice và trang /bookings/<id>/invoices/<invId> */
export async function invoiceEditorData(user: User, b: Booking, invId: string) {
  const d = await db();
  const today = todayISO();
  const r = customerDoc(d, b, invId, today);
  if (!r) return undefined;
  const { view: { inv, payments }, doc } = r;
  const f = computeView(d, b, today).finance;
  const last = inv.versions.at(-1);
  const { companyName, companyAddress, companyBranch, companyPhone, companyEmail, companyWebsite, invoicePaymentInfo, paymentFees } = d.settings;
  return {
    badge: invoiceBadge(inv, !!last && changedSinceSent(last.data, doc)),
    editor: {
      inv,
      booking: { id: b.id, bookingNo: b.bookingNo, customerName: b.customerName, email: b.email, phone: b.phone, nationality: b.nationality, startDate: b.startDate, currency: b.currency, fxRate: b.fxRate, price: f.price },
      otherInvoicesVnd: bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today).filter((x) => x.inv.id !== inv.id && x.inv.status !== "VOID").reduce((t, x) => t + goodsTotal(x.calc) * vndPerUnit(b, x.inv), 0),
      payments: payments.map((p) => ({ date: p.date, kind: p.kind, amount: p.amount, currency: p.currency, originalAmount: p.originalAmount })),
      waiting: f.dues.filter((x) => x.waiting).map((x) => x.id),
      // Khách đã nhận hoặc đã trả tiền: chỉ huỷ được, không xoá (deleteInvoice kiểm lại)
      deletable: !inv.versions.length && !inv.viewCount && !rowsOf(d.finTxns, "bookingId", b.id).some((t) => t.invoiceId === inv.id && !t.voidedAt),
      settings: { companyName, companyAddress, companyBranch, companyPhone, companyEmail, companyWebsite, invoicePaymentInfo, paymentFees },
      today,
      firstName: firstName(inv.billTo?.name || b.customerName),
      sales: (await usersMap()).get(b.salesId)?.name ?? "EmoAsia Travel",
      canEdit: canRecordPayment(user, b),
      backHref: paymentsUrl(b),
    },
  };
}
