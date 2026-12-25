import { PriceDriftBanner } from "./price-drift";
import { priceHint } from "@/lib/domain/finance";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { Banknote, Eye, TriangleAlert } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CoreDB as DB } from "@/lib/data/repo";
import { fundOptionsOf } from "@/lib/data/funds";
import { fmtDate } from "@/lib/domain/dates";
import type { BookingFinance } from "@/lib/domain/finance";
import { coveredDues } from "@/lib/domain/schedule";
import { DOC_MODE_LABEL, INVOICE_STATUS_LABEL, fmtInv, priceGap, toVnd } from "@/lib/domain/invoice";
import { PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking, User } from "@/lib/domain/types";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { cn } from "@/lib/utils";
import { AddPaymentDialog } from "../bookings/[id]/booking-actions";
import { VoidTxnButton } from "../finance/_lib/finance-client";
import { RefundDialog } from "./refund-dialog";
import { WithdrawRequestButton } from "../bookings/[id]/ops/pending-client";
import { payRequestsData } from "@/lib/data/payment-requests";
import { bookingGuideIds } from "@/lib/domain/finance/guide";
import { isOpenRequest, PAY_REQ_STATUS_LABEL } from "@/lib/domain/payment-request";
import { canManageFinance, canVoidTxn } from "@/lib/rbac";
import { NewInvoiceButton } from "../bookings/[id]/invoices/invoice-client";
import { DUE_TONE, installmentBadge } from "@/lib/invoice-labels";

const money = (n?: number) => Math.round(n ?? 0).toLocaleString("vi-VN");

/**
 * Tài chính › Thu của booking: số tổng → tiền khách đã trả (kể cả khoản sales ghi đang chờ Kế toán) → các invoice
 * (đợt thanh toán + trạng thái, ghi tiền từ đợt). Lịch thu (nhắc trên Hôm nay, công nợ) sinh từ các đợt trong invoice.
 */
export async function PaymentsPanel({
  d, b, user, finance, today, canPay,
}: {
  d: DB;
  b: Booking;
  user: User;
  finance: BookingFinance;
  today: string;
  canPay: boolean;
}) {
  const views = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today);
  const active = views.filter((x) => x.inv.status !== "VOID");
  const voided = views.filter((x) => x.inv.status === "VOID");
  const payments = d.payments.filter((p) => p.bookingId === b.id);
  // D26: tiền khách sales đã báo, chờ Kế toán xác nhận (chưa tính vào đã thu)
  const txnById = new Map(d.finTxns.filter((t) => t.bookingId === b.id).map((t) => [t.id, t]));
  const awaiting = [...txnById.values()].filter((t) => isAwaitingConfirm(t) && t.kind === "CUSTOMER_IN");
  // Đề nghị hoàn tiền khách: đang chờ kế toán, hoặc bị từ chối 30 ngày gần đây
  const pr = await payRequestsData();
  const recent = new Date(Date.now() - 30 * 86400e3).toISOString();
  const refundIds = new Set(pr.lines.filter((l) => l.bookingId === b.id).map((l) => l.requestId));
  const refunds = pr.requests.filter((r) => r.kind === "REFUND" && refundIds.has(r.id) && (isOpenRequest(r) || (r.status === "REJECTED" && (r.rejectedAt ?? "") >= recent)));
  const resName = new Map(d.resources.map((r) => [r.id, r.name]));
  const guides = bookingGuideIds(b.id, d).map((id) => ({ id, name: resName.get(id)! }));
  const finUser = canManageFinance(user);
  const over = finance.receivable < -0.5 ? -finance.receivable : 0;
  const invNo = new Map(views.map((x) => [x.inv.id, x.inv.invoiceNo]));
  const invOptions = active.map((x) => ({ id: x.inv.id, label: `${x.inv.invoiceNo}${x.inv.title ? ` · ${x.inv.title}` : ""}${x.inv.billTo?.name ? ` · ${x.inv.billTo.name}` : ""}` }));
  const gap = active.length ? priceGap(active.reduce((t, x) => t + toVnd(x.inv, x.calc.total), 0), finance.price) : undefined;
  const unassigned = active.length > 1 ? payments.filter((p) => !p.invoiceId || !active.some((x) => x.inv.id === p.invoiceId)) : [];
  const canAdd = canPay;
  // Đợt chưa thu gần nhất (mọi invoice còn hiệu lực)
  const nextDue = active
    .flatMap(({ inv, calc }) => calc.installments.filter((x) => x.amount > 0 && x.state !== "PAID").map((x) => ({ ...x, invoiceNo: inv.invoiceNo })))
    .sort((a, c) => a.dueDate.localeCompare(c.dueDate))[0];
  const payDialog = (extra: Partial<Parameters<typeof AddPaymentDialog>[0]> = {}) => (
    <AddPaymentDialog id={b.id} methods={d.settings.paymentMethods} usdRate={b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate} today={today} invoices={invOptions} funds={fundOptionsOf(d)} guides={guides} {...extra} />
  );
  // Khách trả thừa: điền sẵn phần thừa, trừ số đang đề nghị hoàn
  const spare = Math.max(0, over - refunds.filter(isOpenRequest).reduce((t, r) => t + r.amount, 0));
  const rate = b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate;
  const refundDialog = (trigger?: React.ReactNode) => (
    <RefundDialog
      bookingId={b.id} requestOnly={!finUser} currency={b.currency === "USD" ? "USD" : "VND"} usdRate={rate} preset={spare ? (b.currency === "USD" ? Math.round((spare / rate) * 100) / 100 : Math.round(spare)) : undefined}
      invoices={invOptions} funds={fundOptionsOf(d)} methods={d.settings.paymentMethods} today={today} trigger={trigger}
    />
  );

  return (
    <div className="@container space-y-4">
      <PriceDriftBanner b={b} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 @3xl:grid-cols-4">
        <StatCard label="Giá bán" value={money(finance.price)} hint={priceHint(b)} />
        <StatCard label="Đã thu" value={money(finance.paid)} />
        {over
          ? <StatCard label="Khách trả thừa" value={money(over)} tone="warn">{canPay && spare > 0.5 && refundDialog(<Button size="sm" variant="outline" className="h-7">Hoàn tiền</Button>)}</StatCard>
          : <StatCard label="Còn phải thu" value={money(finance.receivable)} tone={finance.receivable > 0 ? "warn" : "good"} />}
        <StatCard label="Đợt sắp tới" value={nextDue ? fmtDate(nextDue.dueDate) : "—"} hint={nextDue ? `${nextDue.label} · ${nextDue.invoiceNo}` : undefined} tone={nextDue && nextDue.dueDate < today ? "warn" : undefined} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Tiền khách đã trả</CardTitle>
          {!finance.ended && finance.holding > 0 && <CardDescription>Còn giữ của khách {money(finance.holding)}đ</CardDescription>}
          {canAdd && <CardAction className="flex flex-wrap justify-end gap-2">{finance.paid > 0.5 && refundDialog()}{payDialog({ trigger: <Button variant="outline" size="sm">+ Ghi thanh toán</Button> })}</CardAction>}
        </CardHeader>
        <CardContent>
          {awaiting.length > 0 && (
            <ul className="mb-3 divide-y rounded-lg bg-muted/50 px-3 text-sm">
              {awaiting.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">{t.payKind ? PAYMENT_KIND_LABEL[t.payKind] : "Thanh toán"} · {fmtDate(t.date)}{t.resourceId && <span className="font-normal text-muted-foreground"> · guide {resName.get(t.resourceId)} thu hộ</span>}</div>
                    {t.flagNote
                      ? <div className="text-xs text-rose-700">Kế toán chưa thấy tiền: {t.flagNote}</div>
                      : <div className="text-xs text-amber-700">Đã báo trả, chờ kế toán xác nhận</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="tabular-nums text-muted-foreground">{money(t.amount)}</span>
                    {canVoidTxn(user, t) && <VoidTxnButton id={t.id} label={`Khoản ${money(t.amount)}đ`} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {refunds.length > 0 && (
            <ul className="mb-3 divide-y rounded-lg bg-muted/50 px-3 text-sm">
              {refunds.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">Đề nghị hoàn tiền <span className={cn("text-xs font-normal", r.status === "REJECTED" ? "text-rose-700" : "text-amber-700")}>{PAY_REQ_STATUS_LABEL[r.status]}</span></div>
                    <div className="truncate text-xs text-muted-foreground">{[r.status === "REJECTED" && r.rejectReason, r.note, r.payeeInfo].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-rose-700 tabular-nums">−{money(r.amount)}</span>
                    {r.status === "PENDING" && (r.requestedById === user.id || finUser) && <WithdrawRequestButton id={r.id} label={`hoàn tiền ${money(r.amount)}`} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {payments.length === 0 && awaiting.length === 0 && <p className="text-sm text-muted-foreground">Chưa có thanh toán.</p>}
          {unassigned.length > 0 && (
            <p className="mb-2 flex items-start gap-1.5 text-xs text-amber-700"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> {unassigned.length} khoản chưa gán invoice — không tính vào đợt nào. Huỷ và ghi lại với invoice đúng.</p>
          )}
          <ul className="divide-y text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-medium">
                    {PAYMENT_KIND_LABEL[p.kind]} · {fmtDate(p.date)}
                    {active.length + voided.length > 1 && p.invoiceId && invNo.get(p.invoiceId) && <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">{invNo.get(p.invoiceId)}</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{[p.currency === "USD" && `${p.originalAmount} USD × ${money(p.fxRate)}`, txnById.get(p.id)?.resourceId && `guide ${resName.get(txnById.get(p.id)!.resourceId!)} thu hộ`, p.method, p.note].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className={cn("tabular-nums", p.kind === "REFUND" && "text-rose-700")}>{p.kind === "REFUND" ? "−" : ""}{money(p.amount)}</span>
                  {txnById.has(p.id) && canVoidTxn(user, txnById.get(p.id)!) && <VoidTxnButton id={p.id} label={`${PAYMENT_KIND_LABEL[p.kind]} ${money(p.amount)}đ`} />}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invoice & đợt thanh toán<InfoTip>Mỗi invoice cho 1 người trả hoặc 1 phần dịch vụ; tiền khách trả khớp lần lượt vào các đợt. Hạn các đợt nhắc trên trang Hôm nay.</InfoTip></CardTitle>
          {canPay && <CardAction><NewInvoiceButton bookingId={b.id} /></CardAction>}
        </CardHeader>
        <CardContent className="space-y-4">
          {active.length === 0 && (
            <p className="text-sm text-muted-foreground">Chưa có invoice. {canPay && "Bấm “Tạo invoice”: giá lấy từ booking, lịch mặc định cọc + phần còn lại vào ngày đến."}</p>
          )}
          {active.map(({ inv, calc }) => {
            const f = (n: number) => fmtInv(inv.currency, n);
            const href = `/bookings/${b.id}/invoices/${inv.id}`;
            const last = inv.versions.at(-1);
            // Đợt đã có khoản sales ghi, đang chờ Kế toán xác nhận: không báo quá hạn, không mời ghi lại lần nữa
            const waitingFor = coveredDues(
              calc.installments.filter((x) => x.amount > 0 && x.state !== "PAID").map((x) => ({ id: x.id, remaining: toVnd(inv, x.remaining) })),
              awaiting.filter((t) => !t.flagNote && (t.invoiceId ? t.invoiceId === inv.id : active.length === 1)).reduce((t, x) => t + x.amount, 0),
            );
            return (
              <section key={inv.id} className="rounded-lg border">
                <header className="flex flex-wrap items-start justify-between gap-2 border-b px-3 py-2.5 sm:px-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={href} className="font-mono text-sm font-semibold hover:underline">{inv.invoiceNo}</Link>
                      <ToneBadge t={inv.status === "SENT" ? "green" : "gray"}>
                        {inv.status === "SENT" && last ? `Đã gửi ${DOC_MODE_LABEL[last.mode].toLowerCase()} v${last.n}` : INVOICE_STATUS_LABEL[inv.status]}
                      </ToneBadge>
                      {inv.viewCount > 0 && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Eye className="size-3.5" /> {inv.viewCount}</span>}
                      <span className="text-xs text-muted-foreground">{inv.currency}</span>
                    </div>
                    {(inv.title || inv.billTo?.name) && <p className="truncate text-xs text-muted-foreground">{[inv.title, inv.billTo?.name && `Người trả: ${inv.billTo.name}`].filter(Boolean).join(" · ")}</p>}
                    <p className="text-xs tabular-nums text-muted-foreground">
                      Tổng <b className="text-foreground">{f(calc.total)}</b> · đã nhận {f(calc.received)} · còn <b className={cn(calc.balanceDue > 0.5 ? "text-amber-700" : "text-foreground")}>{f(Math.max(0, calc.balanceDue))}</b>
                      {calc.overpaid > 0.5 && <span className="text-amber-700"> · trả thừa {f(calc.overpaid)}</span>}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="ghost"><Link href={href}>{canPay ? "Sửa / gửi" : "Xem"} →</Link></Button>
                </header>
                <ul className="divide-y text-sm">
                  {calc.installments.filter((x) => x.amount > 0).map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sm:px-4">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{x.label}</div>
                        <div className="text-xs text-muted-foreground">Hạn {fmtDate(x.dueDate)}{x.dueDate === b.startDate ? " (ngày đến)" : ""}</div>
                      </div>
                      <span className="tabular-nums">{f(x.amount)}</span>
                      {waitingFor.has(x.id) ? <ToneBadge t="amber">Chờ kế toán xác nhận</ToneBadge> : <ToneBadge t={DUE_TONE[x.state]}>{installmentBadge(x, f)}</ToneBadge>}
                      {canAdd && x.state !== "PAID" && !waitingFor.has(x.id) && payDialog({
                        preset: { kind: x.part === "DEPOSIT" ? "DEPOSIT" : "BALANCE", currency: inv.currency, amount: x.remaining, invoiceId: inv.id, note: `${x.label} · ${inv.invoiceNo}` },
                        trigger: <Button size="sm" variant="outline" className="h-7"><Banknote /> Ghi tiền</Button>,
                      })}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {gap !== undefined && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              Tổng các invoice ≈ {money(finance.price + gap)}đ, giá bán booking {money(finance.price)}đ (lệch {gap > 0 ? "+" : ""}{money(gap)}đ) — kiểm tra lại giá / tỉ giá.
            </p>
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
