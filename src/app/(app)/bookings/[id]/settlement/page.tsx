import Link from "next/link";
import { TripBar } from "@/components/trip-bar";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge as TripBkBadge, OpsStatusBadge as TripOpsBadge } from "@/components/status-badge";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, ClipboardList, ExternalLink, XCircle } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { BookingStatusBadge, ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { paymentFinanceOptions, settlementData } from "@/lib/data/finance-view";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { canSubmitSettlement, invoiceState, isPeriodLocked } from "@/lib/domain/accounting";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { serviceAmount } from "@/lib/domain/finance";
import {
  ADJUSTMENT_KIND_LABEL, GUIDE_LEDGER_KIND_LABEL, INVOICE_STATE_LABEL, PAYMENT_KIND_LABEL, SERVICE_CATEGORY_LABEL, SETTLEMENT_STATUS_LABEL,
} from "@/lib/domain/labels";
import { settlementEnabled } from "@/lib/features";
import { money, pct } from "@/lib/format";
import { canManageFinance, canPrepareSettlement, canRecordPayment, canSeeBooking, canSeeProfit } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AddPaymentDialog } from "../booking-actions";
import { PrintButton } from "../ops/ops-actions";
import {
  AdjustmentDialog, ApproveSettlementButtons, DeleteRowButton, GuideEntryDialog, InvoiceInfoDialog, LockedNote, ReopenSettlementButton,
  SalesInvoiceDialog, SubmitSettlementButton, WithdrawSettlementButton,
} from "./settlement-actions";

export default async function SettlementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  if (!settlementEnabled(d.settings)) notFound();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b) || !canSeeProfit(user, b) && !canPrepareSettlement(user)) notFound();
  const today = todayISO();
  const users = await usersMap();
  const { services, payments, adjustments, ledger, budget, f, checks } = settlementData(d, b, today);
  const status = b.settlementStatus ?? "OPEN";
  const locked = status === "APPROVED";
  const editable = !locked && status !== "SUBMITTED";
  const prep = canPrepareSettlement(user);
  const fin = canManageFinance(user);
  const showProfit = canSeeProfit(user, b);
  const blocker = canSubmitSettlement(checks) ? undefined : checks.filter((c) => !c.ok && c.blocking).map((c) => c.label).join("; ");
  const accounts = new Map(d.finAccounts.map((a) => [a.id, a]));
  const guides = new Map(d.resources.map((r) => [r.id, r]));
  const payOpts = paymentFinanceOptions(d, b.id);
  const invoices = d.salesInvoices.filter((x) => x.bookingId === b.id);
  const invState = invoiceState(b, invoices);
  const spByService = new Map<string, number>();
  for (const p of d.supplierPayments) spByService.set(p.opsServiceId, (spByService.get(p.opsServiceId) ?? 0) + p.amount);
  const svcOptions = services
    .filter((s) => s.status !== "CANCELLED")
    .map((s) => ({ id: s.id, name: `${s.supplierName ?? ""} ${s.description}`.trim(), due: serviceAmount(s) - (spByService.get(s.id) ?? 0) }))
    .filter((s) => s.due > 0);
  const monthLocked = isPeriodLocked(d.finPeriods, b.endDate);

  return (
    <>
      <PageHeader
        title={`Quyết toán ${b.code}`}
        crumbs={[{ href: "/bookings", label: "Bookings" }, { href: tripHomeHref(b), label: b.customerName }]}
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="print:hidden"><Link href={`/bookings/${b.id}/ops`}><ClipboardList /> Phiếu điều tour</Link></Button>
            <PrintButton />
            {status === "OPEN" && prep && <SubmitSettlementButton bookingId={b.id} blocker={blocker} />}
            {status === "SUBMITTED" && fin && <ApproveSettlementButtons bookingId={b.id} />}
            {status === "SUBMITTED" && !fin && prep && b.settlementSubmittedById === user.id && <WithdrawSettlementButton bookingId={b.id} />}
            {status === "APPROVED" && fin && <ReopenSettlementButton bookingId={b.id} />}
          </>
        }
      />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "settlement")} badges={<><TripBkBadge s={b.status} /><TripOpsBadge s={b.opsStatus} /></>} />
        <div className="hidden print:block">
          <h1 className="text-xl font-bold">PHIẾU QUYẾT TOÁN TOUR</h1>
          <p className="text-sm">EmoAsia Travel · in ngày {fmtDate(today)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold">{b.customerName}</h1>
          <BookingStatusBadge s={b.status} />
          <ToneBadge t={status === "APPROVED" ? "green" : status === "SUBMITTED" ? "amber" : "gray"}>{SETTLEMENT_STATUS_LABEL[status]}</ToneBadge>
          <span className="text-sm text-muted-foreground">
            {fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {b.adults + b.children} khách · Sales {users.get(b.salesId)?.name}
            {b.opsOwnerId && <> · Điều hành {users.get(b.opsOwnerId)?.name}</>}
          </span>
          {locked && <LockedNote text="Đã khoá: giá, thanh toán, chi phí, sổ guide" />}
          {monthLocked && <LockedNote text={`Tháng ${b.endDate.slice(5, 7)}/${b.endDate.slice(0, 4)} đã khoá sổ`} />}
        </div>

        {b.settlementLegacy && locked && (
          <Alert><AlertTitle>Quyết toán trên sổ cũ</AlertTitle><AlertDescription>Tour điều xong trước khi dùng quy trình quyết toán trong app. Số liệu dưới đây là số hiện có.</AlertDescription></Alert>
        )}
        {status === "SUBMITTED" && (
          <Alert className="border-amber-300">
            <AlertTitle>Chờ kế toán duyệt</AlertTitle>
            <AlertDescription>
              {users.get(b.settlementSubmittedById ?? "")?.name} gửi {b.settlementSubmittedAt ? fmtDate(b.settlementSubmittedAt.slice(0, 10)) : ""}
              {b.settlementNote && <> · “{b.settlementNote}”</>}. Đang chờ duyệt nên không sửa được — rút lại / trả lại để sửa.
            </AlertDescription>
          </Alert>
        )}
        {status === "OPEN" && b.settlementNote && (
          <Alert className="border-rose-300"><AlertTriangle /><AlertTitle>Ghi chú</AlertTitle><AlertDescription>{b.settlementNote}</AlertDescription></Alert>
        )}
        {status === "APPROVED" && !b.settlementLegacy && (
          <p className="text-sm text-muted-foreground">Duyệt bởi {users.get(b.settledById ?? "")?.name} lúc {b.settledAt ? fmtDate(b.settledAt.slice(0, 10)) : ""}.</p>
        )}

        {showProfit && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Doanh thu thực tế" value={money(f.revenue)} hint={f.budget ? `Dự toán ${money(f.budget.price)}` : "Chưa có dự toán"} />
            <StatCard label="Chi phí thực tế" value={money(f.cost)} hint={f.budget ? `Dự toán ${money(f.budget.cost)} · ${f.cost - f.budget.cost >= 0 ? "+" : ""}${money(f.cost - f.budget.cost)}` : undefined} tone={f.budget && f.cost > f.budget.cost ? "warn" : undefined} />
            <StatCard label="Phí thu tiền" value={money(f.fees)} hint="Cổng thanh toán / ngân hàng / POS" />
            <StatCard label="Lãi thực tế" value={money(f.profit)} hint={`${pct(f.marginPct)}${f.budget ? ` · dự toán ${money(f.budget.profit)}` : ""}`} tone={f.profit < 0 ? "bad" : f.budget && f.profit < f.budget.profit ? "warn" : "good"} />
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Dự toán ↔ thực tế</CardTitle><CardDescription>Dự toán chụp lúc gửi điều hành{budget?.source === "MIGRATION" ? " (chụp khi bật quy trình)" : ""}</CardDescription></CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Hạng mục</TableHead><TableHead className="text-right">Dự toán</TableHead><TableHead className="text-right">Thực tế</TableHead><TableHead className="pr-6 text-right">Chênh lệch</TableHead></TableRow></TableHeader>
                <TableBody>
                  {f.byCategory.map((c) => (
                    <TableRow key={c.category}>
                      <TableCell className="pl-6">{SERVICE_CATEGORY_LABEL[c.category]}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(c.budget)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(c.actual)}</TableCell>
                      <TableCell className={cn("pr-6 text-right tabular-nums", c.diff > 0 && "text-rose-600", c.diff < 0 && "text-emerald-600")}>{c.diff > 0 ? "+" : ""}{money(c.diff)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="pl-6">Tổng chi phí</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.budget?.cost ?? 0)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.cost)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{money(f.cost - (f.budget?.cost ?? 0))}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>

          <Card className="print:hidden">
            <CardHeader><CardTitle>Điều kiện quyết toán</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">
                {checks.map((c) => (
                  <li key={c.key} className="flex gap-2">
                    {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : c.blocking ? <XCircle className="mt-0.5 size-4 shrink-0 text-rose-600" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />}
                    <span className={cn(!c.ok && c.blocking && "text-rose-700")}>{c.label}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Doanh thu</CardTitle>
              {editable && prep && <CardAction className="print:hidden"><AdjustmentDialog bookingId={b.id} today={today} /></CardAction>}
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <Line k="Giá bán (land tour + vé MB)" v={money(f.basePrice)} />
              {adjustments.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{ADJUSTMENT_KIND_LABEL[a.kind]} · {a.reason} <span className="text-xs">({fmtDate(a.date)})</span></span>
                  <span className="flex items-center gap-1 tabular-nums">{a.kind === "DISCOUNT" ? "−" : "+"}{money(a.amount)}{editable && prep && <DeleteRowButton kind="adjustment" bookingId={b.id} id={a.id} />}</span>
                </div>
              ))}
              {b.status === "CANCELLED" && <p className="text-xs text-amber-700">Booking huỷ: doanh thu chỉ tính phí huỷ khách chịu.</p>}
              <Line k="Doanh thu thực tế" v={money(f.revenue)} strong />
              <Line k="Khách đã trả" v={money(f.paid)} />
              <Line k={f.receivable >= 0 ? "Còn phải thu" : "Phải hoàn khách"} v={<span className={cn(Math.abs(f.receivable) >= 1 && "text-amber-700")}>{money(Math.abs(f.receivable))}</span>} />
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Thanh toán của khách</CardTitle>
              <CardDescription>Quỹ nhận, phí, người thu</CardDescription>
              {editable && canRecordPayment(user, b) && payOpts && (
                <CardAction className="print:hidden"><AddPaymentDialog id={b.id} methods={d.settings.paymentMethods} usdRate={d.settings.usdRate} today={today} finance={payOpts} /></CardAction>
              )}
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Ngày</TableHead><TableHead>Loại</TableHead><TableHead>Quỹ / người thu</TableHead><TableHead className="text-right">Phí</TableHead><TableHead className="pr-6 text-right">Số tiền</TableHead></TableRow></TableHeader>
                <TableBody>
                  {payments.length === 0 && <TableRow><TableCell colSpan={5} className="pl-6 text-muted-foreground">Chưa có thanh toán</TableCell></TableRow>}
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="pl-6">{fmtDate(p.date)}</TableCell>
                      <TableCell>{PAYMENT_KIND_LABEL[p.kind]}</TableCell>
                      <TableCell className="text-xs">
                        {p.collectedByResourceId ? <>Guide {guides.get(p.collectedByResourceId)?.name} thu hộ</> : p.accountId ? accounts.get(p.accountId)?.name : <span className="text-amber-700">{p.method ?? "Chưa rõ quỹ"}</span>}
                        {p.currency === "USD" && <> · {p.originalAmount} USD × {money(p.fxRate)}</>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.fee ? money(p.fee) : "—"}</TableCell>
                      <TableCell className={cn("pr-6 text-right tabular-nums", p.kind === "REFUND" && "text-rose-600")}>{p.kind === "REFUND" ? "−" : ""}{money(p.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Chi phí thực tế theo nhà cung cấp</CardTitle>
              <CardDescription>Sửa chi phí trên Phiếu điều tour (khi chưa khoá)</CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Dịch vụ</TableHead><TableHead>NCC</TableHead><TableHead className="text-right">Thành tiền</TableHead><TableHead className="text-right">Đã trả</TableHead><TableHead className="text-right">Còn nợ</TableHead><TableHead className="pr-6">Hoá đơn</TableHead></TableRow></TableHeader>
                <TableBody>
                  {services.filter((s) => s.status !== "CANCELLED" || s.category === "CANCELLATION").map((s) => {
                    const paid = spByService.get(s.id) ?? 0;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="pl-6"><div>{s.description}</div><div className="text-xs text-muted-foreground">{SERVICE_CATEGORY_LABEL[s.category]}{s.date && ` · ${fmtDate(s.date)}`}</div></TableCell>
                        <TableCell>{s.supplierName ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(serviceAmount(s))}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(paid)}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", serviceAmount(s) - paid >= 1 && "text-amber-700")}>{money(serviceAmount(s) - paid)}</TableCell>
                        <TableCell className="pr-6 text-xs">{s.vat === "VAT" ? (s.invoiceNo ? `HĐ ${s.invoiceNo}` : <span className="text-amber-700">Chờ HĐ</span>) : s.vat === "NO_VAT" ? "Không VAT" : "—"}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="pl-6" colSpan={2}>Tổng</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.supplierPaid)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.supplierDue)}</TableCell>
                    <TableCell className="pr-6" />
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Sổ guide</CardTitle>
              <CardDescription>Tạm ứng + thu hộ − chi hộ − nộp lại = 0 thì mới quyết toán</CardDescription>
              {editable && prep && (
                <CardAction className="print:hidden">
                  <GuideEntryDialog
                    bookingId={b.id}
                    today={today}
                    guides={payOpts?.guides ?? []}
                    accounts={(payOpts?.accounts ?? []).filter((a) => a.kind === "CASH" || a.kind === "BANK")}
                    services={svcOptions}
                    defaultGuideId={(f.guides.find((g) => Math.abs(g.balance) >= 1) ?? f.guides[0])?.resourceId}
                    defaultKind={f.guides.some((g) => g.balance >= 1) ? "RETURN" : f.guides.some((g) => g.balance <= -1) ? "TOPUP" : "ADVANCE"}
                  />
                </CardAction>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {f.guides.length === 0 && <p className="text-sm text-muted-foreground">Không có tạm ứng / thu hộ.</p>}
              {f.guides.map((g) => (
                <div key={g.resourceId} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b>{guides.get(g.resourceId)?.name ?? "?"}</b>
                    <span className={cn("tabular-nums font-medium", Math.abs(g.balance) >= 1 ? "text-rose-600" : "text-emerald-600")}>
                      {Math.abs(g.balance) < 1 ? "Đã về 0" : g.balance > 0 ? `Guide còn giữ ${money(g.balance)}` : `Công ty còn nợ guide ${money(-g.balance)}`}
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-x-4 text-xs text-muted-foreground sm:grid-cols-5">
                    <span>Tạm ứng {money(g.advance)}</span><span>Thu hộ {money(g.collected)}</span><span>Chi hộ {money(g.spent)}</span><span>Nộp lại {money(g.returned)}</span><span>Trả thêm {money(g.topup)}</span>
                  </div>
                  <ul className="mt-2 divide-y">
                    {ledger.filter((e) => e.resourceId === g.resourceId).map((e) => (
                      <li key={e.id} className="flex items-center justify-between gap-2 py-1">
                        <span>
                          {fmtDate(e.date)} · {GUIDE_LEDGER_KIND_LABEL[e.kind]}
                          {e.accountId && <span className="text-muted-foreground"> · {accounts.get(e.accountId)?.name}</span>}
                          {e.opsServiceId && <span className="text-muted-foreground"> · {services.find((s) => s.id === e.opsServiceId)?.description}</span>}
                          {e.note && <span className="text-muted-foreground"> · {e.note}</span>}
                          {e.receiptUrl && <a href={e.receiptUrl} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center text-xs text-sky-700 hover:underline"><ExternalLink className="size-3" /> chứng từ</a>}
                        </span>
                        <span className="flex items-center gap-1 tabular-nums">{money(e.amount)}{editable && prep && <DeleteRowButton kind="guide" bookingId={b.id} id={e.id} />}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">Hoá đơn VAT <ToneBadge t={invState === "ISSUED" ? "green" : invState === "PENDING" ? "amber" : "gray"}>{INVOICE_STATE_LABEL[invState]}</ToneBadge></CardTitle>
              <CardAction className="flex gap-2 print:hidden">
                {(fin || prep || b.salesId === user.id) && <InvoiceInfoDialog b={b} />}
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {(b.invoiceBuyerName || b.invoiceTaxCode) && (
                <p>{b.invoiceBuyerName}{b.invoiceTaxCode && <> · MST {b.invoiceTaxCode}</>}{b.invoiceAddress && <><br /><span className="text-muted-foreground">{b.invoiceAddress}</span></>}</p>
              )}
              {b.vatNote && <p className="text-xs text-muted-foreground">Ghi chú VAT cũ: {b.vatNote}</p>}
              <ul className="divide-y">
                {invoices.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 py-1">
                    <span>HĐ {x.invoiceNo} · {fmtDate(x.invoiceDate)} · VAT {x.vatRate}%</span>
                    <span className="flex items-center gap-1 tabular-nums">{money(x.amount)}{fin && <DeleteRowButton kind="invoice" bookingId={b.id} id={x.id} />}</span>
                  </li>
                ))}
              </ul>
              {fin && b.vatRequired !== false && <div className="print:hidden"><SalesInvoiceDialog bookingId={b.id} today={today} suggested={f.revenue - invoices.reduce((t, x) => t + x.amount, 0)} /></div>}
            </CardContent>
          </Card>
        </div>

        <div className="hidden grid-cols-3 gap-8 pt-10 text-center text-sm print:grid">
          <div><b>Điều hành</b><div className="mt-16">{users.get(b.opsOwnerId ?? "")?.name}</div></div>
          <div><b>Kế toán</b><div className="mt-16">{users.get(b.settledById ?? "")?.name}</div></div>
          <div><b>Giám đốc</b></div>
        </div>
      </PageBody>
    </>
  );
}

function Line({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-2", strong && "border-t pt-1 font-semibold")}>
      <span className={cn(!strong && "text-muted-foreground")}>{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}
