import { PriceDriftBanner } from "./price-drift";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { Banknote, Eye, TriangleAlert } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CoreDB as DB } from "@/lib/data/repo";
import { paymentForm } from "@/lib/data/customer-pay";
import { bookingMoney, gapMoney } from "@/lib/booking-money";
import { fmtDate } from "@/lib/domain/dates";
import type { BookingFinance } from "@/lib/domain/finance";
import { changedSinceSent, fmtInv, goodsTotal, invoiceRate, invoiceTotals, linesFromBooking, priceGap, sameInvoiceLines } from "@/lib/domain/invoice";
import { vndPerUnit } from "@/lib/domain/receivable";
import { invoiceDefaults } from "@/lib/invoice-create";
import { PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { txnMoney } from "@/lib/domain/pay-check";
import type { Booking, User } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { bookingInvoiceCalcs, invoiceDocData } from "@/lib/invoice-view";
import { canVoidTxn, canWithdrawRequest } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { payRequestsData } from "@/lib/data/payment-requests";
import { isOpenRequest, PAY_REQ_STATUS_LABEL } from "@/lib/domain/payment-request";
import { AddPaymentDialog } from "../bookings/[id]/booking-actions";
import { WithdrawRequestButton } from "../bookings/[id]/ops/pending-client";
import { AssignInvoiceSelect } from "../bookings/[id]/assign-invoice";
import { NewInvoiceButton } from "../bookings/[id]/invoices/invoice-client";
import { VoidTxnButton } from "../finance/_lib/finance-client";
import { RefundAction } from "./refund-action";
import { DropFeeButton } from "./drop-fee";
import { SyncInvoiceButton } from "./sync-invoice";
import { DUE_TONE, installmentBadge, invoiceBadge } from "@/lib/invoice-labels";

/**
 * Tài chính › Thu của booking: số tổng → tiền khách đã trả (kể cả khoản sales ghi đang chờ Kế toán) → các invoice
 * (đợt thanh toán + trạng thái, ghi tiền từ đợt). Lịch thu (nhắc trên Hôm nay, công nợ) sinh từ các đợt trong invoice.
 */
export async function PaymentsPanel({
  d, user, b, finance, today, canPay,
}: {
  d: DB;
  user: User;
  b: Booking;
  finance: BookingFinance;
  today: string;
  canPay: boolean;
}) {
  const views = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today);
  const active = views.filter((x) => x.inv.status !== "VOID");
  const voided = views.filter((x) => x.inv.status === "VOID");
  const off = b.status === "CANCELLED";
  // Mọi khoản khách trả, kể cả khoản đã báo chờ Kế toán xác nhận (D26 — chưa tính vào đã thu)
  const txns = d.finTxns.filter((t) => t.bookingId === b.id && !t.voidedAt && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"));
  // Phí ngân hàng công ty chịu của từng khoản (ghi lúc xác nhận tiền về): quỹ nhận ít hơn số khách trả
  const feeOf = new Map(d.finTxns.filter((t) => t.kind === "EXPENSE" && t.batchId && !t.voidedAt).map((t) => [t.batchId!, t]));
  const gap = active.length && !off && !b.partnerSell ? priceGap(active.reduce((t, x) => t + goodsTotal(x.calc) * vndPerUnit(b, x.inv), 0), finance.price) : undefined;
  // Booking đổi giá / số khách sau khi lập invoice: 1 invoice thì dựng lại theo booking được, nhiều invoice phải tự chia
  const only = gap !== undefined && canPay && active.length === 1 ? active[0] : undefined;
  const synced = only && { ...only.inv, fxRate: invoiceRate(only.inv, b), lines: linesFromBooking(only.inv, b, invoiceDefaults(d.settings, d.quotes.find((q) => q.id === b.acceptedQuoteId)).split) };
  const unassigned = active.length > 1 ? txns.filter((t) => !active.some((x) => x.inv.id === t.invoiceId)).length : 0;
  const m = bookingMoney(b, finance);
  const nextDue = finance.dues.find((x) => x.state !== "PAID" && !x.waiting);
  // Trạng thái từng đợt theo công nợ chung (đợt chờ xác nhận, số lẻ…), không tính lại ở đây
  const dueOf = new Map(finance.dues.map((x) => [x.id, x]));
  const form = paymentForm(d, user, b, finance, today);
  // Đề nghị hoàn tiền khách: đang chờ kế toán, hoặc bị từ chối 30 ngày gần đây
  const pr = await payRequestsData();
  const recent = new Date(Date.now() - 30 * 86400e3).toISOString();
  const refundIds = new Set(pr.lines.filter((l) => l.bookingId === b.id).map((l) => l.requestId));
  const refunds = pr.requests.filter((r) => r.kind === "REFUND" && refundIds.has(r.id) && (isOpenRequest(r) || (r.status === "REJECTED" && (r.rejectedAt ?? "") >= recent)));
  const guideName = (id?: string) => d.resources.find((r) => r.id === id)?.name;

  return (
    <div className="@container space-y-4">
      <PriceDriftBanner b={b} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 @3xl:grid-cols-4">
        <StatCard {...m.price} />
        <StatCard {...m.paid} />
        {off ? <>
          <StatCard {...m.kept} />
          <StatCard {...m.refund} tone={finance.refundDue > 0 ? "bad" : "good"} />
        </> : <>
          <StatCard {...m.due} tone={finance.receivable > 0 || finance.overpaid > 0 ? "warn" : "good"} />
          <StatCard label={nextDue && nextDue.dueDate < today ? "Đợt quá hạn" : "Đợt sắp tới"} value={nextDue ? fmtDate(nextDue.dueDate) : "—"} hint={nextDue && `${nextDue.label} · ${fmtInv(nextDue.currency, nextDue.owed)}`} tone={nextDue && nextDue.dueDate < today ? "bad" : undefined} />
        </>}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Tiền khách đã trả</CardTitle>
          {!finance.ended && finance.holding > 0 && <CardDescription>Còn giữ của khách {money(finance.holding)}đ</CardDescription>}
          {canPay && (
            <CardAction className="flex flex-wrap justify-end gap-2">
              {finance.paid > 0.5 && <RefundAction d={d} user={user} b={b} f={finance} today={today} />}
              {!off && <AddPaymentDialog {...form} trigger={<Button variant="outline" size="sm"><Banknote /> Ghi tiền về</Button>} />}
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {refunds.length > 0 && (
            <ul className="mb-3 divide-y rounded-lg bg-muted/50 px-3 text-sm">
              {refunds.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">Đề nghị hoàn tiền <span className={cn("text-xs font-normal", r.status === "REJECTED" ? "text-rose-700" : "text-amber-700")}>{PAY_REQ_STATUS_LABEL[r.status]}</span></div>
                    <div className="truncate text-xs text-muted-foreground">{[r.status === "REJECTED" && r.rejectReason, r.currency === "USD" && r.originalAmount && fmtInv("USD", r.originalAmount), r.note, r.payeeInfo].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-rose-700 tabular-nums">−{money(r.amount)}</span>
                    {r.status === "PENDING" && canWithdrawRequest(user, r, pr.lines, d.bookings) && <WithdrawRequestButton id={r.id} label={`hoàn tiền ${money(r.amount)}`} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {txns.length === 0 && <p className="text-sm text-muted-foreground">Chưa có thanh toán.</p>}
          {unassigned > 0 && (
            <p className="mb-1 flex items-start gap-1.5 text-xs text-amber-700"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> {unassigned} khoản chưa gán invoice: invoice của khách chưa trừ khoản này.</p>
          )}
          <ul className="divide-y text-sm">
            {txns.map((t) => {
              const refund = t.kind === "CUSTOMER_REFUND";
              const waiting = isAwaitingConfirm(t);
              const kind = refund ? PAYMENT_KIND_LABEL.REFUND : t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán";
              return (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-1.5 font-medium">
                      {kind} · {fmtDate(t.date)}
                      {active.length > 1 && (canPay
                        ? <AssignInvoiceSelect txnId={t.id} value={active.some((x) => x.inv.id === t.invoiceId) ? t.invoiceId : undefined} invoices={form.invoices} label={`${kind} ${money(t.amount)}`} />
                        : <span className="font-mono text-xs font-normal text-muted-foreground">{active.find((x) => x.inv.id === t.invoiceId)?.inv.invoiceNo}</span>)}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{[t.currency === "USD" && t.originalAmount && `${fmtInv("USD", t.originalAmount)} × ${money(t.fxRate)}`, feeOf.has(t.id) && `phí ngân hàng ${txnMoney(feeOf.get(t.id)!)} công ty chịu`, !refund && t.resourceId && `Guide ${guideName(t.resourceId)} thu hộ`, t.method, t.note].filter(Boolean).join(" · ")}</div>
                    {waiting && (t.flagNote
                      ? <div className="text-xs text-rose-700">Kế toán chưa thấy tiền: {t.flagNote}</div>
                      : <div className="text-xs text-amber-700">Đã báo trả, chờ kế toán xác nhận</div>)}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className={cn("tabular-nums", refund ? "text-rose-700" : waiting && "text-muted-foreground")}>{refund ? "−" : ""}{money(t.amount)}</span>
                    {canPay && canVoidTxn(user, t, b) && <VoidTxnButton id={t.id} label={`${kind} ${money(t.amount)}`} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invoice & đợt thanh toán<InfoTip>Mỗi invoice cho 1 người trả hoặc 1 phần dịch vụ; tiền khách trả khớp lần lượt vào các đợt. Đợt sắp đến hạn / quá hạn có ở Dashboard và Công nợ. Tạo thêm invoice: gồm phần giá bán chưa có trong invoice nào, đã đủ thì là phát sinh ngoài giá bán; tách theo người trả thì sửa invoice đang có còn phần của người thứ nhất rồi tạo thêm.</InfoTip></CardTitle>
          {canPay && !off && <CardAction><NewInvoiceButton bookingId={b.id} currency={b.currency ?? "VND"} /></CardAction>}
        </CardHeader>
        <CardContent className="space-y-4">
          {active.length === 0 && (
            <p className="text-sm text-muted-foreground">Chưa có invoice. {canPay && !off && "Bấm “Tạo invoice”: giá lấy từ booking, lịch mặc định cọc + phần còn lại vào ngày đến."}</p>
          )}
          {active.map(({ inv, calc }) => {
            const f = (n: number) => fmtInv(inv.currency, n);
            const href = `/bookings/${b.id}/invoices/${inv.id}`;
            const last = inv.versions.at(-1);
            const badge = invoiceBadge(inv, !!last && changedSinceSent(last.data, invoiceDocData({ inv, calc }, b, today)));
            return (
              <section key={inv.id} className="rounded-lg border">
                <header className="flex flex-wrap items-start justify-between gap-2 border-b px-3 py-2.5 sm:px-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={href} className="font-mono text-sm font-semibold hover:underline">{inv.invoiceNo}</Link>
                      <ToneBadge t={badge.tone}>{badge.text}</ToneBadge>
                      {inv.viewCount > 0 && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Eye className="size-3.5" /> {inv.viewCount}</span>}
                      <span className="text-xs text-muted-foreground">{inv.currency}</span>
                    </div>
                    {(inv.title || inv.billTo?.name) && <p className="truncate text-xs text-muted-foreground">{[inv.title, inv.billTo?.name && `Người trả: ${inv.billTo.name}`].filter(Boolean).join(" · ")}</p>}
                    <p className="text-xs tabular-nums text-muted-foreground">
                      Tổng <b className="text-foreground">{f(calc.total)}</b> · đã nhận {f(calc.received)} {!off && <> · còn <b className={cn(calc.paidInFull ? "text-foreground" : "text-amber-700")}>{f(calc.paidInFull ? 0 : calc.balanceDue)}</b></>}
                      {calc.overpaid > 0.5 && <span className="text-amber-700"> · trả thừa {f(calc.overpaid)}</span>}
                      {calc.fee > 0 && <> · gồm phí thanh toán {f(calc.fee)}</>}
                    </p>
                    {/* Khách chuyển đúng giá tour bằng cách không mất phí: phần thiếu chỉ là phí, để đó thì booking nợ mãi */}
                    {!off && canPay && inv.status !== "VOID" && calc.fee > 0 && !calc.paidInFull && calc.received > 0 && calc.balanceDue <= calc.fee + 0.5 && <DropFeeButton id={inv.id} text={f(calc.balanceDue)} />}
                  </div>
                  <Button asChild size="sm" variant="ghost"><Link href={href}>{canPay ? "Sửa / gửi" : "Xem"} →</Link></Button>
                </header>
                <ul className="divide-y text-sm">
                  {calc.installments.filter((x) => x.amount > 0).map((x) => {
                    const due = dueOf.get(`${inv.id}:${x.id}`);
                    const state = due?.state ?? x.state;
                    return (
                      <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sm:px-4">
                        <div className="min-w-0 basis-full @lg:flex-1 @lg:basis-40">
                          <div className="font-medium @lg:truncate">{x.label}</div>
                          <div className="text-xs text-muted-foreground">Hạn {fmtDate(x.dueDate)}{x.dueDate === b.startDate ? " (ngày đến)" : ""}</div>
                        </div>
                        <span className="tabular-nums">{f(x.amount)}</span>
                        {off && state !== "PAID" ? <ToneBadge t="gray">Không thu nữa</ToneBadge> : due?.waiting ? <ToneBadge t="amber">Chờ kế toán xác nhận</ToneBadge> : <ToneBadge t={DUE_TONE[state]}>{installmentBadge({ ...x, state }, f)}</ToneBadge>}
                        {canPay && !off && due && state !== "PAID" && !due.waiting && (
                          <AddPaymentDialog
                            {...form}
                            preset={{ kind: x.part, currency: inv.currency, amount: due.owed, invoiceId: inv.id, note: due.label }}
                            trigger={<Button size="sm" variant="outline" className="ml-auto h-7"><Banknote /> Ghi tiền</Button>}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {gap !== undefined && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-amber-700">
              <span className="flex min-w-0 basis-full items-start gap-1.5 @lg:flex-1 @lg:basis-0">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{gapMoney(b, gap, finance.price).text}</span>
              </span>
              {only && synced && synced.lines.length > 0 && !sameInvoiceLines(only.inv.lines, synced.lines) && (
                <SyncInvoiceButton
                  bookingId={b.id} id={only.inv.id} invoiceNo={only.inv.invoiceNo} sent={only.inv.status === "SENT"}
                  from={fmtInv(only.inv.currency, only.calc.total)} to={fmtInv(only.inv.currency, invoiceTotals(synced).total)}
                  lines={synced.lines.map((l) => `${l.description}: ${l.pax - (l.foc || 0)} × ${fmtInv(only.inv.currency, l.unitPrice)}`)}
                />
              )}
            </div>
          )}
          {voided.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Đã huỷ: {voided.map((x, i) => <span key={x.inv.id}>{i > 0 && ", "}<Link href={`/bookings/${b.id}/invoices/${x.inv.id}`} className="font-mono hover:underline">{x.inv.invoiceNo}</Link></span>)}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
