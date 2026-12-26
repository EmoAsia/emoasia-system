import "server-only";
import type { PaymentFormProps } from "@/app/(app)/bookings/[id]/booking-actions";
import type { RefundFormProps } from "@/app/(app)/_trip/refund-dialog";
import type { IncomingRow, PickBooking } from "@/app/(app)/cash/income-client";
import { bookingRate, inBookingCurrency, type BookingFinance } from "../domain/finance";
import { bookingGuideIds } from "../domain/finance/guide";
import { isAwaitingConfirm, waitingPayments } from "../domain/finance/txn";
import { priceTolerance } from "../domain/invoice";
import { PAYMENT_KIND_LABEL, TXN_KIND_LABEL } from "../domain/labels";
import type { PaymentRequest } from "../domain/payment-request";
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
    guides: bookingGuideIds(b.id, d).map((id) => ({ id, name: d.resources.find((r) => r.id === id)!.name })),
    preset: due
      ? { kind: due.part, currency: due.currency, amount: due.owed, invoiceId: due.invoiceId, note: due.invoiceId ? due.label : undefined }
      : { kind: "BALANCE", currency: invoices.length === 1 ? invoices[0].currency : b.currency ?? "VND" },
  };
}

/**
 * Dữ liệu form Hoàn tiền khách: điền sẵn phần phải hoàn (booking huỷ: đã thu − phí huỷ; đang chạy: khách trả thừa),
 * trừ các đề nghị hoàn đang chạy (`asking`, quy theo tiền tệ booking như phần phải hoàn — so VND ở hai tỷ giá thì đề nghị đủ rồi vẫn còn dư vài đô)
 */
export function refundForm(d: CoreDB, user: User, b: Booking, f: BookingFinance, today: string, asking: Pick<PaymentRequest, "amount" | "currency" | "originalAmount">[] = []): RefundFormProps {
  const { methods, invoices, funds } = paymentForm(d, user, b, f, today);
  const off = b.status === "CANCELLED", usd = b.currency === "USD", rate = bookingRate(b);
  const left = (off ? f.refundDue : f.overpaid) - asking.reduce((t, r) => t + inBookingCurrency(b, r) * rate, 0);
  const spare = left >= (usd ? rate : 1000) ? left : 0;
  return {
    bookingId: b.id, methods, invoices, funds, today, requestOnly: !canManageFinance(user), currency: b.currency ?? "VND",
    usdRate: usd ? rate : d.settings.usdRate, amount: (usd ? Math.round((spare / rate) * 100) / 100 : Math.round(spare)) || undefined, note: off ? "Hoàn tiền huỷ tour" : undefined, cancelled: off,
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

/** Tiền vào do sales / điều hành báo (tiền khách, NCC hoàn, guide hoàn ứng), chờ Kế toán xác nhận (Thu chi) — cũ nhất lên đầu */
export function incomingRows(d: CoreDB, today: string): IncomingRow[] {
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const invNo = new Map(d.customerInvoices.map((i) => [i.id, i.invoiceNo]));
  const guides = new Map(d.resources.map((r) => [r.id, r.name]));
  const services = new Map(d.services.map((s) => [s.id, s]));
  // Tiền NCC hoàn nhưng giữ lại trừ kỳ sau: nằm ở quỹ trả trước của NCC, không vào quỹ công ty
  const keptAt = new Map(d.finAccounts.filter((a) => a.supplierId).map((a) => [a.id, a.name]));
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
    .filter((t) => isAwaitingConfirm(t) && t.bookingId)
    .map((t) => {
      const b = bookings.get(t.bookingId!);
      const fromCustomer = t.kind === "CUSTOMER_IN";
      const guide = t.resourceId ? guides.get(t.resourceId) : undefined, sv = t.opsServiceId ? services.get(t.opsServiceId) : undefined;
      const kept = t.accountId ? keptAt.get(t.accountId) : undefined;
      return {
        id: t.id, href: `/bookings/${t.bookingId}/${fromCustomer ? "payments" : "costs"}`, bookingId: t.bookingId!, bookingNo: b?.bookingNo ?? "—", customer: b?.customerName ?? "", date: t.date, amount: t.amount, currency: t.currency,
        value: t.currency === "USD" ? t.originalAmount ?? 0 : t.amount, fxRate: t.fxRate, fromCustomer,
        kind: !fromCustomer ? TXN_KIND_LABEL[t.kind] : t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán",
        detail: fromCustomer ? guide && `Guide ${guide} thu hộ` : guide ?? (sv && [sv.supplierName, sv.description].filter(Boolean).join(" · ")),
        // Guide thu hộ: tiền còn ở guide, vào quỹ khi quyết toán
        heldBy: kept ?? (fromCustomer && guide ? `Guide ${guide}` : undefined),
        invoice: t.invoiceId ? invNo.get(t.invoiceId) : undefined, method: t.method, by: t.createdById ? users.get(t.createdById) : undefined,
        accountId: t.accountId, flag: t.flagNote, note: t.note, over: b && fromCustomer && !t.flagNote ? over(b) : 0,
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
      const { id, invoices, preset, usdRate, guides } = paymentForm(d, user, b, f, today);
      return { id, invoices, preset, usdRate, guides, no: b.bookingNo, code: b.code ?? undefined, customer: b.customerName, start: b.startDate, receivable: f.receivable, waiting: waiting.filter((x) => x.bookingId === b.id && x.fromCustomer) };
    })
    .sort((a, b) => Number(b.receivable > 0) - Number(a.receivable > 0) || a.start.localeCompare(b.start));
  return { bookings, methods: d.settings.paymentMethods, today, funds: canManageFinance(user) ? fundOptionsOf(d) : undefined, canConfirm: canManageFinance(user) };
}
