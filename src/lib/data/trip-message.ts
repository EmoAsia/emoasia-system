import "server-only";
import { requestOrigin } from "../auth/origin";
import { fmtInv } from "../domain/invoice";
import type { MessageContext } from "../domain/message";
import type { Booking } from "../domain/types";
import { bookingInvoiceCalcs } from "../invoice-view";
import { rowsOf } from "./core-cache";
import { computeView, type CoreDB } from "./repo";

/**
 * Biến tiền + link invoice, link xác nhận cuối trong mẫu tin của booking. Có đúng 1 invoice thì theo số và tiền tệ trên invoice khách đang giữ,
 * không thì theo giá bán booking. Đợt khách đã báo trả, chờ Kế toán xác nhận: coi như đã trả, không nhắc nữa.
 */
export async function bookingMoneyVars(d: CoreDB, b: Booking, today: string): Promise<Pick<MessageContext, "total" | "paid" | "balance" | "nextDue" | "currency" | "fxRate" | "invoiceLink" | "voucherLink">> {
  const f = computeView(d, b, today).finance;
  const active = bookingInvoiceCalcs(b, rowsOf(d.customerInvoices, "bookingId", b.id), rowsOf(d.payments, "bookingId", b.id), today).filter((x) => x.inv.status !== "VOID");
  const next = f.dues.find((x) => x.state !== "PAID" && !x.waiting);
  const waiting = f.dues.filter((x) => x.waiting);
  const one = active.length === 1 ? active[0] : undefined;
  const linked = active.find((x) => x.inv.id === next?.invoiceId) ?? one;
  const pending = waiting.reduce((t, x) => t + (one ? (x.invoiceId === one.inv.id ? x.owed : 0) : x.remaining), 0);
  const show = (n: number) => fmtInv(one!.inv.currency, Math.max(0, n));
  return {
    currency: b.currency,
    fxRate: b.fxRate,
    ...(one
      ? { total: show(one.calc.total), paid: show(one.calc.received + pending), balance: show(one.calc.paidInFull ? 0 : one.calc.balanceDue - pending) }
      : { total: f.price, paid: f.credited + pending, balance: Math.max(0, f.receivable - pending) }),
    nextDue: next && { amount: fmtInv(next.currency, next.owed), dueDate: next.dueDate },
    invoiceLink: linked && `${await requestOrigin()}/i/${linked.inv.token}`,
    voucherLink: b.voucherToken && `${await requestOrigin()}/v/${b.voucherToken}`,
  };
}
