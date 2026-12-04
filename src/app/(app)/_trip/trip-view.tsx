import { quotesEnabled, settlementEnabled } from "@/lib/features";
import { paymentFinanceOptions } from "@/lib/data/finance-view";
import { SETTLEMENT_STATUS_LABEL } from "@/lib/domain/labels";
import { Receipt } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight, Calculator, Check, CircleDollarSign, ClipboardList, ExternalLink, FileText, Lock, MessageSquare, PhoneCall, UserRound,
} from "lucide-react";
import { NoteComposer, NotesAutoRefresh } from "@/components/internal-notes-client";
import { NoteBody } from "@/components/note-body";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { messageVars } from "@/lib/domain/message";
import { markTripRead } from "@/lib/data/notifications";
import { PageBody, PageHeader } from "@/components/page-header";
import { CustomerKindBadge, BookingStatusBadge, FollowUpAlert, OpsStatusBadge, RequestStatusBadge, ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { auditFor, computeView, db, type AuditEntry } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { BOOKING_STATUS_LABEL, DOCUMENT_KIND_LABEL, PAYMENT_KIND_LABEL, REQUEST_STATUS_LABEL, ROLE_LABEL } from "@/lib/domain/labels";
import { DUE_STATE_LABEL, scheduleStatus, type DueState } from "@/lib/domain/schedule";
import { TRIP_STAGE_LABEL, TRIP_STAGES, nextStep, tripStage, type TripStage } from "@/lib/domain/trip";
import type { User } from "@/lib/domain/types";
import { money, pct } from "@/lib/format";
import {
  can, canChangeCode, canViewChat, canEditBookingSales, canEditQuotes, canEditRequest, canRecordPayment, canSeeProfit, canSeeTrip, canViewQuotes,
  isOpsTeam,
} from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import {
  AddPaymentDialog, BookingStatusDialog, DeletePaymentButton, EditBookingDialog, SendToOpsButton,
} from "../bookings/[id]/booking-actions";
import { AddDocumentForm, AddFollowUpForm, ConvertDialog, EditRequestDialog, StatusDialog } from "../requests/[id]/request-actions";
import { QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { quoteForBooking } from "@/lib/quote-booking";
import { NewQuoteButton } from "./new-quote-button";
import { TripBar } from "@/components/trip-bar";
import { requestUrl, tripNavItems } from "@/lib/trip-nav";
import { renderTemplate } from "@/lib/domain/message";
import { customerKind, customerKindOf } from "@/lib/domain/customer";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { ChatSection } from "./chat-section";
import { ActivityFilter, AddDueDialog, DeleteDueButton, SuggestScheduleButton, type ActivityKind } from "./trip-client";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const DUE_TONE: Record<DueState, "green" | "amber" | "red" | "blue" | "gray"> = { PAID: "green", PARTIAL: "amber", OVERDUE: "red", DUE_SOON: "amber", UPCOMING: "gray" };

export type TripViewSection = "overview" | "quotes" | "follow-up" | "payments" | "chat" | "docs";

/**
 * Trang của 1 chuyến đi (request + booking nếu đã chốt): dùng cho /requests/<id>[/quotes|/docs]
 * và /bookings/<id>[/quotes|/payments|/docs]. `id` là id request.
 */
export async function TripView({ id, section }: { id: string; section: TripViewSection }) {
  const user = await requireUser();
  const activeTab = section;
  const d = await db();
  const r = d.requests.find((x) => x.id === id);
  if (!r) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canSeeTrip(user, r, b)) notFound();
  await markTripRead(user.id, { requestId: r.id, bookingId: b?.id });

  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const view = b ? computeView(d, b, today) : undefined;
  const stage = tripStage(r, b, today);
  const step = nextStep(stage, { receivable: view?.finance.receivable, quoteSent: !!r.quoteSentAt });
  const customer = d.customers.find((c) => c.id === r.customerId);
  const otherTrips = customer ? d.requests.filter((x) => x.customerId === customer.id && x.id !== r.id) : [];
  const kind = customer ? customerKindOf(customer.id, d.requests, new Map(d.bookings.map((x) => [x.id, x]))) : customerKind(b ? [b] : []);
  const fus = d.followUps.filter((f) => f.requestId === r.id);
  const docs = d.documents.filter((x) => x.requestId === r.id || (b && x.bookingId === b.id));
  const payments = b ? d.payments.filter((p) => p.bookingId === b.id) : [];
  const dues = b ? scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), view!.finance.paid, today) : [];
  const notes = d.internalNotes.filter((n) => n.requestId === r.id || (b && n.bookingId === b.id));
  const audit = await auditFor([r.id, b?.id ?? ""]);
  const nextDue = dues.find((x) => x.state !== "PAID");
  const msgVars = messageVars({
    customer: b?.customerName ?? r.customerName,
    sales: users.get(b?.salesId ?? r.salesId ?? "")?.name,
    code: b?.code ?? r.code,
    startDate: b?.startDate ?? r.travelStart,
    endDate: b?.endDate,
    pax: b ? b.adults + b.children : r.pax,
    days: b ? diffDays(b.startDate, b.endDate) + 1 : r.days,
    total: view?.finance.price,
    paid: view?.finance.paid,
    nextDue: nextDue ? { amount: nextDue.remaining, dueDate: nextDue.dueDate } : undefined,
  });
  const templates = d.messageTemplates.filter((t) => t.active);
  const canMessage = user.role !== "OPERATOR" && user.role !== "MARKETING";
  const people = d.users.map((u) => ({ id: u.id, name: u.name }));
  const mentionables = d.users
    .filter((u) => u.id !== user.id && canSeeTrip(u, r, b))
    .map((u) => ({ id: u.id, name: u.name, role: ROLE_LABEL[u.role] }));
  const salesList = d.users.filter((u) => u.role === "SALES" && u.active).map((u) => ({ id: u.id, name: u.name }));

  const chatCount = canViewChat(user, r, b) ? await chatCountForRequest(r.id) : 0;
  const editReq = canEditRequest(user, r);
  const quotes = d.quotes.filter((x) => x.requestId === r.id);
  const quotesOn = quotesEnabled(d.settings);
  const settleOn = settlementEnabled(d.settings);
  const payFin = b ? paymentFinanceOptions(d, b.id) : undefined;
  const payLocked = !!b && settleOn && (b.settlementStatus === "APPROVED" || b.settlementStatus === "SUBMITTED");
  const showQuotes = quotesOn && canViewQuotes(user, r, b);
  // Bản đã gửi mới nhất (ưu tiên bản khách đã xác nhận) để chốt booking
  const sentQuotes = quotes.filter((x) => x.status === "SENT").sort((a, c) => c.revision - a.revision);
  const latestSent = sentQuotes.find((x) => x.customerConfirmedAt) ?? sentQuotes[0];
  const canQuote = quotesOn && canEditQuotes(user, r);
  const editBk = b ? canEditBookingSales(user, b) : false;
  const showProfit = b ? canSeeProfit(user, b) : false;
  const payOk = b ? canRecordPayment(user, b) : false;
  const closedLead = r.status === "LOST" || !!b;
  const issues = b ? checkTourCode(b.code, { start: b.startDate, days: diffDays(b.startDate, b.endDate) + 1, pax: b.adults + b.children }) : [];
  const code = b?.code ?? r.code ?? "Chưa có code";

  // ---------- Dòng thời gian Hoạt động ----------
  type Ev = { at: string; kind: ActivityKind; who?: string; title: React.ReactNode; body?: React.ReactNode; mine?: boolean; note?: boolean };
  const evs: Ev[] = [];
  const day = (s: string) => `${s}T00:00:00.000Z`;
  evs.push({ at: day(r.receivedAt), kind: "system", title: <>Nhận request{r.source && <> từ <b>{r.source}</b></>}</> });
  if (r.quoteSentAt) evs.push({ at: day(r.quoteSentAt), kind: "followup", title: "Gửi báo giá cho khách" });
  fus.forEach((f, i) => evs.push({ at: day(f.date), kind: "followup", who: f.byId, title: <>Follow-up lần {i + 1}</>, body: f.feedback }));
  docs.forEach((x) => evs.push({ at: day(x.createdAt), kind: "system", title: <>Thêm {DOCUMENT_KIND_LABEL[x.kind]} {x.label}</> }));
  payments.forEach((p) =>
    evs.push({ at: day(p.date), kind: "payment", title: <>{PAYMENT_KIND_LABEL[p.kind]}: <b>{money(p.amount)}đ</b>{p.currency === "USD" && <> ({p.originalAmount} USD)</>}{p.method && <> · {p.method}</>}</> }),
  );
  if (b) d.opsLogs.filter((l) => l.bookingId === b.id).forEach((l) => evs.push({ at: day(l.date), kind: "ops", who: l.byId, title: l.content }));
  const CH = { WHATSAPP: "WhatsApp", EMAIL: "email", COPY: "tin (sao chép)" } as const;
  d.messageLogs
    .filter((m) => m.requestId === r.id || (b && m.bookingId === b.id))
    .forEach((m) => {
      const t = d.messageTemplates.find((x) => x.id === m.templateId);
      evs.push({
        at: m.createdAt, kind: "followup", who: m.userId,
        title: <>Gửi {CH[m.channel]} cho khách{t && <>: <b>{t.name}</b></>}</>,
        body: (
          <details className="text-xs">
            <summary className="cursor-pointer truncate">{m.body.split("\n").find((l) => l.trim()) ?? ""}</summary>
            <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
          </details>
        ),
      });
    });
  notes.forEach((n) => evs.push({ at: n.createdAt, kind: "note", who: n.authorId, title: "", body: n.body, mine: n.authorId === user.id, note: true }));
  audit.forEach((a) => {
    const t = auditText(a);
    if (t) evs.push({ at: a.createdAt, kind: a.entity === "payment" || a.entity === "payment_due" ? "payment" : a.entity === "ops_service" ? "ops" : "system", who: a.userId, title: t });
  });
  evs.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  const counts = evs.reduce<Record<string, number>>((m, e) => ((m[e.kind] = (m[e.kind] ?? 0) + 1), m), {});

  return (
    <>
      <PageHeader
        title={r.customerName}
        crumbs={[{ href: b ? "/bookings" : "/requests", label: b ? "Bookings" : "Requests" }]}
        actions={
          <>
            {canMessage && templates.length > 0 && (
              <SendMessageDialog templates={templates} vars={msgVars} stage={stage} phone={b?.phone ?? r.phone} email={b?.email ?? r.email} target={b ? { bookingId: b.id } : { requestId: r.id }} />
            )}
            {!b && editReq && r.status !== "LOST" && <StatusDialog id={r.id} status={r.status} nextFollowUpAt={r.nextFollowUpAt} />}
            {!b && editReq && <EditRequestDialog r={r} canAssign={can(user, "request.assign")} sales={salesList} sources={d.settings.requestSources} />}
            {b && (editBk || payOk) && <BookingStatusDialog b={b} />}
            {b && editBk && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} />}
            {b && settleOn && b.opsStatus !== "NOT_SENT" && (showProfit || can(user, "ops.edit")) && (
              <Button asChild variant="outline" size="sm"><Link href={`/bookings/${b.id}/settlement`}><Receipt /> Quyết toán</Link></Button>
            )}
          </>
        }
      />
      <PageBody>
        <NotesAutoRefresh />
        {/* Tiêu đề + giai đoạn */}
        <div className="space-y-3">
          <TripBar
            code={code}
            customerName={r.customerName}
            startDate={b?.startDate ?? r.travelStart}
            endDate={b?.endDate}
            pax={b ? b.adults + b.children : r.pax}
            people={[users.get(b?.salesId ?? r.salesId ?? "")?.name && `Sales: ${users.get(b?.salesId ?? r.salesId ?? "")!.name}`, b?.opsOwnerId && users.get(b.opsOwnerId) && `Điều hành: ${users.get(b.opsOwnerId)!.name}`].filter(Boolean).join(" · ")}
            active={activeTab}
            items={tripNavItems({
              requestId: r.id,
              bookingId: b?.id,
              sentToOps: !!b && b.opsStatus !== "NOT_SENT",
              showQuotes,
              quotesCount: quotes.length,
              followUpCount: fus.length,
              docsCount: docs.length,
              canSettle: !!b && settleOn && (showProfit || can(user, "ops.edit")),
              chatCount,
            })}
            badges={
              <>
                {b ? <BookingStatusBadge s={b.status} /> : <RequestStatusBadge s={r.status} />}
            {b && <OpsStatusBadge s={b.opsStatus} />}
            {b && settleOn && b.settlementStatus && b.settlementStatus !== "OPEN" && (
              <ToneBadge t={b.settlementStatus === "APPROVED" ? "green" : "amber"}>{SETTLEMENT_STATUS_LABEL[b.settlementStatus]}</ToneBadge>
            )}
            {!closedLead && <FollowUpAlert date={r.nextFollowUpAt} today={today} />}
            {b && b.opsStatus !== "NOT_SENT" && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> code & giá đã khoá</span>}
            {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
              </>
            }
          />
          <StageBar stage={stage} />
        </div>

        {/* Bước tiếp theo */}
        {step.kind !== "none" && (
          <Card className="border-primary/30 bg-primary/5 py-4">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4">
              <div>
                <div className="text-xs font-medium tracking-wide text-primary uppercase">Bước tiếp theo · {TRIP_STAGE_LABEL[stage]}</div>
                <div className="text-sm">{step.hint}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {(stage === "LEAD" || stage === "QUOTE") && canQuote && !quotes.some((x) => x.status !== "DECLINED") && <NewQuoteButton requestId={r.id} label="Soạn báo giá" variant="outline" />}
                {(stage === "LEAD" || stage === "QUOTE") && quotesOn && quotes.some((x) => x.status === "DRAFT") && <Button asChild size="sm" variant="outline"><Link href={`/quotes/${quotes.filter((x) => x.status === "DRAFT").at(-1)!.id}`}><Calculator /> Mở báo giá nháp</Link></Button>}
                {step.kind === "follow_up" && editReq && <Button asChild size="sm"><Link href={requestUrl(r, "follow-up")}><PhoneCall /> {step.label}</Link></Button>}
                {/* Chốt được ngay từ giai đoạn Lead: báo giá trong app hoặc nhập tay số từ Sheet */}
                {(stage === "LEAD" || stage === "QUOTE") && editReq && user.role !== "MARKETING" && (
                  <ConvertDialog
                    r={r}
                    label="Chốt booking"
                    variant={step.kind === "convert" ? "default" : "outline"}
                    sales={salesList.filter((s) => s.id !== r.salesId)}
                    today={today}
                    fromQuote={quotesOn && latestSent ? quoteForBooking(latestSent, d.quoteDays.filter((x) => x.quoteId === latestSent.id), d.quoteLines.filter((x) => x.quoteId === latestSent.id)) : undefined}
                  />
                )}
                {step.kind === "send_to_ops" && b && editBk && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} />}
                {step.kind === "open_ops" && b && <Button asChild size="sm"><Link href={`/bookings/${b.id}/ops`}><ClipboardList /> {step.label}</Link></Button>}
                {step.kind === "payment" && b && payOk && !payLocked && <AddPaymentDialog id={b.id} methods={d.settings.paymentMethods} usdRate={d.settings.usdRate} today={today} finance={payFin} />}
                {step.kind === "review" && <Button asChild size="sm" variant="outline"><a href="#activity"><MessageSquare /> Ghi lại feedback</a></Button>}
              </div>
            </CardContent>
          </Card>
        )}

        {b && showProfit && view!.finance.marginFlag && (
          <Alert className={cn(view!.finance.marginFlag === "HIGH" ? "border-amber-300 text-amber-800" : "border-rose-300 text-rose-800")}>
            <AlertTitle>{view!.finance.marginFlag === "HIGH" ? `Margin ${pct(view!.finance.marginPct)} cao bất thường` : `Margin ${pct(view!.finance.marginPct)} thấp hơn mức tối thiểu ${view!.finance.minMargin}%`}</AlertTitle>
            <AlertDescription>{view!.finance.marginFlag === "HIGH" ? "Điều hành chưa Điều xong — chi phí có thể chưa nhập đủ." : "Cần Sales Manager / Quản lý xem lại giá bán hoặc chi phí."}</AlertDescription>
          </Alert>
        )}

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          {/* Cột chính */}
          {/* Mục đang mở do địa chỉ quyết định (thanh chuyến đi) */}
          <Tabs value={activeTab} className="min-w-0">
            <TabsList className="hidden">
              <TabsTrigger value="overview"><UserRound /> Tổng quan</TabsTrigger>
              {showQuotes && <TabsTrigger value="quotes"><Calculator /> Chương trình & báo giá ({quotes.length})</TabsTrigger>}
              <TabsTrigger value="follow-up"><PhoneCall /> Follow-up ({fus.length})</TabsTrigger>
              {b && <TabsTrigger value="payments"><CircleDollarSign /> Thanh toán</TabsTrigger>}
              <TabsTrigger value="docs"><FileText /> Tài liệu ({docs.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">Thông tin khách <CustomerKindBadge kind={kind} /></CardTitle>
                    {customer && <CardAction><Button asChild variant="ghost" size="sm"><Link href={`/customers/${customer.id}`}>Hồ sơ <ArrowRight /></Link></Button></CardAction>}
                  </CardHeader>
                  <CardContent>
                    <Dl rows={[
                      ["Tên", r.customerName],
                      ["Phone", r.phone ?? b?.phone ?? "—"],
                      ["Email", r.email ?? b?.email ?? "—"],
                      ["Quốc tịch", b?.nationality ?? r.nationality ?? "—"],
                      ["Lịch sử", otherTrips.length ? <ToneBadge t="violet">Khách quay lại · {otherTrips.length} chuyến khác</ToneBadge> : "Khách mới"],
                    ]} />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Chuyến đi</CardTitle></CardHeader>
                  <CardContent>
                    <Dl rows={b ? [
                      ["Ngày đến → đi", `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)} (${diffDays(b.startDate, b.endDate) + 1} ngày)`],
                      ["Số khách", `${b.adults} người lớn${b.children ? ` + ${b.children} trẻ em` : ""}`],
                      ["Sales", <>{users.get(b.salesId)?.name}{b.supportSalesId && <> + {users.get(b.supportSalesId)?.name}</>}</>],
                      ["Ngày chốt", fmtDate(b.closedAt)],
                      ["Hành trình", b.note ?? r.customerNotes ?? "—"],
                    ] : [
                      ["Ngày đi", r.travelStart ? fmtDate(r.travelStart) : r.travelDateText ?? "—"],
                      ["Số khách · ngày", `${r.pax ?? "?"} khách · ${r.days ?? "?"} ngày`],
                      ["Sales", users.get(r.salesId ?? "")?.name ?? "Chưa chia"],
                      ["Nguồn · nhận", `${r.source ?? "—"} · ${fmtDate(r.receivedAt)}`],
                      ["Notes khách", r.customerNotes ?? "—"],
                    ]} />
                    {r.leadNotes && <p className="mt-3 border-t pt-3 text-sm"><span className="text-muted-foreground">Notes lead: </span>{r.leadNotes}</p>}
                    {r.lostReason && <p className="mt-3 text-sm text-rose-600">Lý do không chốt: {r.lostReason}</p>}
                  </CardContent>
                </Card>
              </div>

              {b && view && (
                <div className="grid gap-4 md:grid-cols-3">
                  <Mini label="Giá bán" value={money(view.finance.price)} hint={`Land ${money(b.landTourVN + b.landTourIntl)} · Vé MB ${money(b.airfare)}`} />
                  <Mini label="Đã thu / còn phải thu" value={`${money(view.finance.paid)}`} hint={<span className={cn(view.finance.receivable > 0 && "text-amber-700")}>còn {money(view.finance.receivable)}</span>} />
                  {showProfit ? (
                    <Mini
                      label={`Lợi nhuận · HH tháng ${fmtMonth(view.commission.month)}`}
                      value={<>{money(view.finance.profit)} <span className="text-sm font-normal text-muted-foreground">({pct(view.finance.marginPct)})</span></>}
                      hint={<>HH {money(view.commission.main.amount + (view.commission.support?.amount ?? 0))} · {view.commission.state === "FINAL" ? "Đã chốt" : "Tạm tính"}</>}
                    />
                  ) : (
                    <Mini label="Chi phí (phiếu điều tour)" value={money(view.finance.cost)} />
                  )}
                </div>
              )}

            </TabsContent>

            <TabsContent value="follow-up" className="space-y-4">
              {!closedLead && editReq && (
                <Card>
                  <CardHeader>
                    <CardTitle>Ghi follow-up</CardTitle>
                    <CardDescription className="flex flex-wrap items-center gap-2">
                      {r.nextFollowUpAt ? `Hẹn lần tiếp theo: ${fmtDate(r.nextFollowUpAt)}` : "Chưa đặt lịch follow-up"}
                      <FollowUpAlert date={r.nextFollowUpAt} today={today} />
                    </CardDescription>
                  </CardHeader>
                  <CardContent><AddFollowUpForm requestId={r.id} today={today} /></CardContent>
                </Card>
              )}
              <Card>
                <CardHeader>
                  <CardTitle>Lịch sử follow-up</CardTitle>
                  <CardDescription>
                    {r.quoteSentAt ? `Gửi báo giá ngày ${fmtDate(r.quoteSentAt)}` : "Chưa ghi ngày gửi báo giá"}
                    {closedLead && (b ? " · đã chốt booking" : " · không chốt")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {fus.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Chưa có lần follow-up nào.</p>
                  ) : (
                    <ol className="space-y-3">
                      {fus
                        .map((f, i) => ({ f, n: i + 1 }))
                        .reverse()
                        .map(({ f, n }) => (
                          <li key={f.id} className="rounded-lg border p-3 text-sm">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                              <span><b className="text-foreground">Lần {n}</b> · {fmtDate(f.date)}</span>
                              {f.byId && <span>{users.get(f.byId)?.name}</span>}
                            </div>
                            <p className="mt-1 whitespace-pre-wrap">{f.feedback}</p>
                          </li>
                        ))}
                    </ol>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {b && view && (
              <TabsContent value="payments" className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Lịch thanh toán</CardTitle>
                    <CardDescription>Dự kiến so với thực thu (tiền thu được phân bổ lần lượt theo hạn)</CardDescription>
                    {payOk && <CardAction className="flex gap-1"><SuggestScheduleButton bookingId={b.id} hasDues={dues.length > 0} /><AddDueDialog bookingId={b.id} defaultDate={b.startDate} /></CardAction>}
                  </CardHeader>
                  <CardContent className="px-0">
                    <Table>
                      <TableHeader>
                        <TableRow><TableHead className="px-6">Đợt</TableHead><TableHead>Hạn</TableHead><TableHead className="text-right">Dự kiến</TableHead><TableHead className="text-right">Đã thu</TableHead><TableHead>Trạng thái</TableHead><TableHead /></TableRow>
                      </TableHeader>
                      <TableBody>
                        {dues.length === 0 && <TableRow><TableCell colSpan={6} className="px-6 text-muted-foreground">Chưa có lịch thanh toán. Bấm “Lịch gợi ý” để tạo nhanh.</TableCell></TableRow>}
                        {dues.map((x) => (
                          <TableRow key={x.id}>
                            <TableCell className="px-6 font-medium">{x.label}</TableCell>
                            <TableCell>{fmtDate(x.dueDate)}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(x.amount)}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(x.covered)}</TableCell>
                            <TableCell><ToneBadge t={DUE_TONE[x.state]}>{DUE_STATE_LABEL[x.state]}</ToneBadge></TableCell>
                            <TableCell className="pr-4 text-right">{payOk && <DeleteDueButton bookingId={b.id} dueId={x.id} />}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {dues.length > 0 && Math.abs(dues.reduce((t, x) => t + x.amount, 0) - view.finance.price) > 1000 && (
                      <p className="px-6 pt-3 text-xs text-amber-600">Tổng lịch ({money(dues.reduce((t, x) => t + x.amount, 0))}) khác giá bán ({money(view.finance.price)}).</p>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Tiền khách đã trả</CardTitle>
                    <CardDescription>Đã thu {money(view.finance.paid)} · còn phải thu {money(view.finance.receivable)}{!view.finance.ended && <> · còn giữ của khách {money(view.finance.holding)}</>}</CardDescription>
                    <CardAction className="flex gap-2">
                      <Button asChild variant="outline" size="sm"><Link href={`/bookings/${b.id}/invoices`}><FileText /> Invoice{d.customerInvoices.some((x) => x.bookingId === b.id) ? ` (${d.customerInvoices.filter((x) => x.bookingId === b.id).length})` : ""}</Link></Button>
                      {payOk && !payLocked && <AddPaymentDialog id={b.id} methods={d.settings.paymentMethods} usdRate={d.settings.usdRate} today={today} finance={payFin} />}
                    </CardAction>
                  </CardHeader>
                  <CardContent>
                    {payments.length === 0 && <p className="text-sm text-muted-foreground">Chưa có thanh toán.</p>}
                    <ul className="divide-y text-sm">
                      {payments.map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                          <div>
                            <div className="font-medium">{PAYMENT_KIND_LABEL[p.kind]} · {fmtDate(p.date)}</div>
                            <div className="text-xs text-muted-foreground">{p.currency === "USD" && `${p.originalAmount} USD × ${money(p.fxRate)} · `}{p.method}{p.note && ` · ${p.note}`}</div>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className={cn("tabular-nums", p.kind === "REFUND" && "text-rose-600")}>{p.kind === "REFUND" ? "−" : ""}{money(p.amount)}</span>
                            {payOk && <DeletePaymentButton bookingId={b.id} paymentId={p.id} />}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </TabsContent>
            )}

            {showQuotes && (
              <TabsContent value="quotes">
                <Card>
                  <CardHeader>
                    <CardTitle>Chương trình & báo giá</CardTitle>
                    <CardDescription>Mỗi lần sửa sau khi đã gửi khách là một bản RV mới; bản đã gửi được khoá để giữ đúng giá đã báo.</CardDescription>
                    {canQuote && <CardAction><NewQuoteButton requestId={r.id} label={quotes.length ? `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}` : "Tạo báo giá"} /></CardAction>}
                  </CardHeader>
                  <CardContent className="px-0">
                    {quotes.length === 0 ? (
                      <p className="px-6 text-sm text-muted-foreground">Chưa có báo giá trong app. {canQuote && "Bấm “Tạo báo giá” rồi chọn tính giá từ danh mục hoặc giá tay — lịch trình lấy số ngày, số khách và ngày đến từ request."}</p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-6">Bản</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead>Ngày đến · khách</TableHead>
                            <TableHead className="text-right">Giá / khách</TableHead>
                            <TableHead className="pr-6 text-right">Cập nhật</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {[...quotes].reverse().map((x) => (
                            <TableRow key={x.id}>
                              <TableCell className="pl-6">
                                <Link href={`/quotes/${x.id}`} className="font-mono font-semibold hover:underline">RV{x.revision}</Link>
                                {x.pricingMode === "MANUAL" && <ToneBadge t="gray" className="ml-1.5">Giá tay</ToneBadge>}
                                {x.title && <div className="max-w-64 truncate text-xs text-muted-foreground">{x.title}</div>}
                              </TableCell>
                              <TableCell>
                                <ToneBadge t={x.status === "DRAFT" ? "amber" : x.status === "SENT" ? "blue" : x.status === "ACCEPTED" ? "green" : "gray"}>{QUOTE_STATUS_LABEL[x.status]}</ToneBadge>
                                {x.customerConfirmedAt && <ToneBadge t="green" className="ml-1">Khách xác nhận</ToneBadge>}
                                {!!x.viewCount && !x.customerConfirmedAt && <span className="ml-1 text-xs text-muted-foreground">👀 {x.viewCount}</span>}
                              </TableCell>
                              <TableCell className="text-sm">{x.startDate ? fmtDate(x.startDate) : "—"} · {x.adults + x.children} khách</TableCell>
                              <TableCell className="text-right tabular-nums">{x.pricePerPax ? <>{money(x.pricePerPax)}đ<div className="text-xs text-muted-foreground">USD {x.pricePerPaxUsd}</div></> : "—"}</TableCell>
                              <TableCell className="pr-6 text-right text-xs text-muted-foreground">{timeFmt.format(new Date(x.sentAt ?? x.updatedAt))}{x.sentAt && <div>đã gửi</div>}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
            )}

            <TabsContent value="chat">
              {activeTab === "chat" && (
                <ChatSection user={user} r={r} b={b} templates={templates.map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, msgVars) }))} />
              )}
            </TabsContent>

            <TabsContent value="docs">
              <Card>
                <CardHeader><CardTitle>Báo giá, chương trình, invoice</CardTitle><CardDescription>Link file trên Drive theo từng revision</CardDescription></CardHeader>
                <CardContent className="space-y-3">
                  {docs.length === 0 && <p className="text-sm text-muted-foreground">Chưa có link nào.</p>}
                  <ul className="space-y-1.5 text-sm">
                    {docs.map((x) => (
                      <li key={x.id} className="flex items-center justify-between gap-2">
                        <a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline"><ExternalLink className="size-3.5" /> {DOCUMENT_KIND_LABEL[x.kind]} {x.label && <b>{x.label}</b>}</a>
                        <span className="text-xs text-muted-foreground">{fmtDate(x.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                  {(editReq || editBk) && <AddDocumentForm requestId={b ? undefined : r.id} bookingId={b?.id} />}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          {/* Hoạt động */}
          <Card id="activity" className="gap-3 xl:sticky xl:top-18">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><MessageSquare className="size-4" /> Hoạt động</CardTitle>
              <CardDescription className="flex items-center gap-1"><Lock className="size-3" /> Ghi chú nội bộ không sửa, không xoá được</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <NoteComposer target={b ? { bookingId: b.id } : { requestId: r.id }} mentionables={mentionables} />
              <ActivityFilter counts={counts}>
                <ol className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
                  {evs.map((e, i) => (
                    <Event key={i} e={e} users={users} />
                  ))}
                </ol>
              </ActivityFilter>
            </CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );

  function Event({ e, users }: { e: Ev; users: Map<string, User> }) {
    const u = e.who ? users.get(e.who) : undefined;
    const when = e.at.endsWith("T00:00:00.000Z") ? fmtDate(e.at.slice(0, 10)) : timeFmt.format(new Date(e.at));
    if (e.note) {
      return (
        <li data-kind={e.kind} className={cn("flex gap-2", e.mine && "flex-row-reverse")}>
          <Avatar name={u?.name} mine={e.mine} />
          <div className={cn("max-w-[85%] space-y-0.5", e.mine && "text-right")}>
            <div className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{u?.name}</span> {u && ROLE_LABEL[u.role]} · {when}</div>
            <div className={cn("inline-block rounded-2xl px-3 py-2 text-left text-sm whitespace-pre-wrap break-words", e.mine ? "rounded-tr-sm bg-primary/10" : "rounded-tl-sm border bg-background")}><NoteBody body={typeof e.body === "string" ? e.body : ""} people={people} meId={user.id} /></div>
          </div>
        </li>
      );
    }
    return (
      <li data-kind={e.kind} className="flex gap-2 text-sm">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", { followup: "bg-amber-500", payment: "bg-emerald-500", ops: "bg-sky-500", system: "bg-muted-foreground/50", note: "bg-primary" }[e.kind])} />
        <div className="min-w-0">
          <div>{e.title}</div>
          {e.body && <div className="text-muted-foreground">{e.body}</div>}
          <div className="text-xs text-muted-foreground">{when}{u && <> · {u.name}</>}</div>
        </div>
      </li>
    );
  }
}

function auditText(a: AuditEntry): React.ReactNode | null {
  const dt = a.detail ?? {};
  switch (`${a.entity}.${a.action}`) {
    case "request.status": return <>Trạng thái: {REQUEST_STATUS_LABEL[dt.from as keyof typeof REQUEST_STATUS_LABEL] ?? String(dt.from)} → <b>{REQUEST_STATUS_LABEL[dt.to as keyof typeof REQUEST_STATUS_LABEL] ?? String(dt.to)}</b></>;
    case "request.update": return dt.code ? <>Đổi code: {String((dt.code as string[])[0])} → <b>{String((dt.code as string[])[1])}</b></> : "Cập nhật thông tin request";
    case "request.quote.create": return <>Tạo báo giá RV{String(dt.revision)}{dt.from ? <> (chép từ RV{String(dt.from)})</> : null}</>;
    case "request.quote.send": return <>Gửi báo giá <b>RV{String(dt.revision)}</b>: {money(Number(dt.pricePerPax))}đ / USD {String(dt.pricePerPaxUsd)} mỗi khách</>;
    case "request.quote.decline": return <>Đánh dấu không dùng RV{String(dt.revision)}</>;
    case "request.quote.delete": return <>Xoá bản nháp RV{String(dt.revision)}</>;
    case "request.quote.share": return <>Tạo link chương trình RV{String(dt.revision)} cho khách</>;
    case "request.quote.unshare": return <>Tắt link chương trình RV{String(dt.revision)}</>;
    case "request.quote.confirmed": return <>✅ Khách <b>{String(dt.name ?? "")}</b> xác nhận chương trình RV{String(dt.revision)}{dt.note ? <>: “{String(dt.note)}”</> : null}</>;
    case "request.quote.viewed": return <>👀 Khách mở chương trình <b>RV{String(dt.revision)}</b> lần đầu</>;
    case "booking.create": return <>Chốt booking <b>{String(dt.code ?? "")}</b>{dt.fromQuote ? <> từ báo giá RV{String(dt.fromQuote)} (tự tạo dòng Phiếu điều tour)</> : null}</>;
    case "booking.status": return <>Booking: {BOOKING_STATUS_LABEL[dt.from as keyof typeof BOOKING_STATUS_LABEL]} → <b>{BOOKING_STATUS_LABEL[dt.to as keyof typeof BOOKING_STATUS_LABEL]}</b>{dt.auto ? " (tự động)" : ""}</>;
    case "booking.update": {
      const keys = Object.keys(dt);
      return keys.length ? <>Sửa booking: {keys.join(", ")}</> : null;
    }
    case "booking.send_to_ops": return "Gửi điều hành (khoá code & giá)";
    case "booking.ops_completed": return <>Điều hành xác nhận <b>Điều xong</b></>;
    case "booking.ops_reopened": return <>Mở lại phiếu điều tour: {String(dt.reason ?? "")}</>;
    case "payment_due.create": return <>Thêm đợt thanh toán {String(dt.label)} · {money(Number(dt.amount))}</>;
    case "payment_due.apply_suggested": return "Tạo lịch thanh toán gợi ý";
    case "payment.delete": return "Xoá một khoản thanh toán";
    case "ops_service.create": return <>Thêm dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.update": return <>Sửa dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.delete": return "Xoá một dịch vụ điều hành";
    default: return null;
  }
}

function StageBar({ stage }: { stage: TripStage }) {
  if (stage === "LOST" || stage === "CANCELLED") return <ToneBadge t="gray">{TRIP_STAGE_LABEL[stage]}</ToneBadge>;
  const idx = TRIP_STAGES.indexOf(stage);
  return (
    <ol className="flex flex-wrap items-center gap-1 text-xs">
      {TRIP_STAGES.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          <span className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1",
            i < idx && "border-primary/30 bg-primary/10 text-primary",
            i === idx && "border-primary bg-primary text-primary-foreground font-medium",
            i > idx && "text-muted-foreground",
          )}>
            {i < idx && <Check className="size-3" />}{TRIP_STAGE_LABEL[s]}
          </span>
          {i < TRIP_STAGES.length - 1 && <span className="h-px w-3 bg-border" />}
        </li>
      ))}
    </ol>
  );
}

function Dl({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>
      ))}
    </dl>
  );
}

function Mini({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <Card className="gap-1 py-4">
      <CardHeader className="px-4"><CardDescription>{label}</CardDescription><CardTitle className="text-xl tabular-nums">{value}</CardTitle></CardHeader>
      {hint && <CardContent className="px-4 text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  );
}

function Avatar({ name, mine }: { name?: string; mine?: boolean }) {
  const ini = (name ?? "?").replace(/\(.*\)/, "").trim().split(/\s+/).slice(-2).map((w) => w[0]).join("").toUpperCase();
  return <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", mine ? "bg-primary text-primary-foreground" : "bg-secondary")}>{ini}</span>;
}

