import "server-only";
import type { PaymentFormProps } from "@/app/(app)/bookings/[id]/booking-actions";
import type { IncomingRow, PickBooking } from "@/app/(app)/cash/income-client";
import { bookingRate, inBookingCurrency, type BookingFinance } from "../domain/finance";
import { isAwaitingConfirm, waitingPayments } from "../domain/finance/txn";
import { priceTolerance } from "../domain/invoice";
import { PAYMENT_KIND_LABEL } from "../domain/labels";
import type { Booking, ID, User } from "../domain/types";
import { canManageFinance, canRecordPayment } from "../rbac";
import { rowsOf } from "./core-cache";
import { fundOptionsOf } from "./funds";
import { allBookingViews, computeView, type CoreDB } from "./repo";
import type { Query } from "./sql";

/** Dữ liệu form Ghi tiền khách: invoice còn hiệu lực, điền sẵn theo đợt gần nhất chưa trả. Quỹ chỉ hỏi người có quyền tài chính */
export function paymentForm(d: CoreDB, user: User, b: Booking, f: BookingFinance, today: string): PaymentFormProps {
  const invoices = rowsOf(d.customerInvoices, "bookingId", b.id).filter((x) => x.status !== "VOID");
  const due = f.dues.find((x) => x.state !== "PAID" && !x.waiting);
  return {
    id: b.id,
    methods: d.settings.paymentMethods,
    usdRate: b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate,
    today,
    invoices: invoices.map((x) => ({ id: x.id, label: [x.invoiceNo, x.title, x.billTo?.name].filter(Boolean).join(" · ") })),
    funds: canManageFinance(user) ? fundOptionsOf(d) : undefined,
    // Booking đã huỷ: chỉ còn hoàn tiền khách
    preset: b.status === "CANCELLED"
      ? { kind: "REFUND", currency: b.currency ?? "VND", amount: Math.round((f.refundDue / bookingRate(b)) * 100) / 100 || undefined, invoiceId: invoices[0]?.id, note: "Hoàn tiền huỷ tour" }
      : due
      ? { kind: due.part, currency: due.currency, amount: due.owed, invoiceId: due.invoiceId, note: due.invoiceId ? due.label : undefined }
      : { kind: "BALANCE", currency: invoices.length === 1 ? invoices[0].currency : b.currency ?? "VND" },
  };
}

/** Booking chỉ có 1 invoice còn hiệu lực: tiền khách chưa gán thuộc invoice đó. Gán hẳn, để tạo thêm invoice sau này không làm mất khoản đã trả */
export async function claimForOnlyInvoice(q: Query, bookingId: ID) {
  await q(
    `UPDATE app.fin_txn t SET invoice_id = i.id, updated_at = now()
       FROM (SELECT min(id::text)::uuid AS id FROM app.customer_invoice WHERE booking_id = $1 AND status <> 'VOID' HAVING count(*) = 1) i
      WHERE t.booking_id = $1 AND t.kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND t.invoice_id IS NULL AND t.voided_at IS NULL`,
    [bookingId],
  );
}

/** Khoản tiền khách đã báo, chờ Kế toán xác nhận (Thu chi) — cũ nhất lên đầu */
export function incomingRows(d: CoreDB, today: string): IncomingRow[] {
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const invNo = new Map(d.customerInvoices.map((i) => [i.id, i.invoiceNo]));
  // Các khoản đang chờ cộng lại vượt số khách còn phải trả → thường là ghi trùng (Kế toán đã tự ghi, sales báo hai lần)
  const overOf = new Map<ID, number>();
  const over = (b: Booking) => {
    let n = overOf.get(b.id);
    if (n === undefined) {
      const f = computeView(d, b, today).finance;
      const wait = waitingPayments(rowsOf(d.finTxns, "bookingId", b.id)).reduce((t, p) => t + inBookingCurrency(b, p) * bookingRate(b), 0);
      const x = b.status === "CANCELLED" ? 0 : Math.round(wait - f.receivable);
      overOf.set(b.id, (n = x > priceTolerance(f.price) ? x : 0));
    }
    return n;
  };
  return d.finTxns
    .filter((t) => isAwaitingConfirm(t) && t.bookingId && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"))
    .map((t) => {
      const b = bookings.get(t.bookingId!);
      return {
        id: t.id, bookingId: t.bookingId!, bookingNo: b?.bookingNo ?? "—", customer: b?.customerName ?? "", date: t.date, amount: t.amount, currency: t.currency,
        value: t.currency === "USD" ? t.originalAmount ?? 0 : t.amount, fxRate: t.fxRate, refund: t.kind === "CUSTOMER_REFUND",
        kind: t.kind === "CUSTOMER_REFUND" ? PAYMENT_KIND_LABEL.REFUND : t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán",
        invoice: t.invoiceId ? invNo.get(t.invoiceId) : undefined, method: t.method, by: t.createdById ? users.get(t.createdById) : undefined,
        accountId: t.accountId, flag: t.flagNote, note: t.note, over: b && t.kind === "CUSTOMER_IN" && !t.flagNote ? over(b) : 0,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Ghi tiền khách về (Thu chi, thao tác nhanh): booking người dùng ghi được, còn phải thu lên đầu; kèm khoản đang chờ xác nhận để không ghi trùng */
export async function incomeForm(d: CoreDB, user: User, today: string) {
  const waiting = incomingRows(d, today);
  const views = (await allBookingViews(today)).filter((v) => v.booking.status !== "CANCELLED" && canRecordPayment(user, v.booking));
  const bookings: PickBooking[] = views
    .map(({ booking: b, finance: f }) => {
      const { id, invoices, preset, usdRate } = paymentForm(d, user, b, f, today);
      return { id, invoices, preset, usdRate, no: b.bookingNo, code: b.code ?? undefined, customer: b.customerName, start: b.startDate, receivable: f.receivable, waiting: waiting.filter((x) => x.bookingId === b.id) };
    })
    .sort((a, b) => Number(b.receivable > 0) - Number(a.receivable > 0) || a.start.localeCompare(b.start));
  return { bookings, methods: d.settings.paymentMethods, today, funds: canManageFinance(user) ? fundOptionsOf(d) : undefined, canConfirm: canManageFinance(user) };
}
