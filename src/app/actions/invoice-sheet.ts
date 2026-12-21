"use server";

import { computeView, db, getBooking, usersMap } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { INVOICE_STATUS_LABEL, toVnd } from "@/lib/domain/invoice";
import { firstName } from "@/lib/domain/message";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { paymentsUrl } from "@/lib/trip-nav";

/** Dữ liệu trình soạn invoice mở trong ngăn (docs/UX-PLAN.md 2.4) — như trang /bookings/<id>/invoices/<invId>, bản hiện tại */
export async function invoiceSheetData(bookingId: string, invId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b)) return null;
  const d = await db();
  const today = todayISO();
  const views = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today);
  const view = views.find((x) => x.inv.id === invId);
  if (!view) return null;
  const { inv } = view;
  const users = await usersMap();
  return {
    statusLabel: INVOICE_STATUS_LABEL[inv.status],
    editor: {
      inv,
      booking: { id: b.id, bookingNo: b.bookingNo, customerName: b.customerName, email: b.email, phone: b.phone, nationality: b.nationality, startDate: b.startDate, price: computeView(d, b, today).finance.price },
      otherInvoicesVnd: views.filter((x) => x.inv.id !== inv.id && x.inv.status !== "VOID").reduce((t, x) => t + toVnd(x.inv, x.calc.total), 0),
      payments: view.payments.map((p) => ({ date: p.date, kind: p.kind, amount: p.amount, currency: p.currency, originalAmount: p.originalAmount })),
      settings: d.settings,
      today,
      firstName: firstName(inv.billTo?.name || b.customerName),
      sales: users.get(b.salesId)?.name ?? "EmoAsia Travel",
      canEdit: canRecordPayment(user, b),
      backHref: paymentsUrl(b),
    },
  };
}
