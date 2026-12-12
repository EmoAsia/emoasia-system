import { quotesEnabled } from "@/lib/features";
import { InfoTip } from "@/components/info-tip";
import { tourOptions, toursData } from "@/lib/data/tours";
import { handoffChecks } from "@/lib/data/handoff";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight, Calculator, CircleDollarSign, ClipboardList, Eye, FileText, Lock, MessageSquare, PhoneCall, UserRound, Wallet,
} from "lucide-react";
import { NoteComposer, NotesAutoRefresh } from "@/components/internal-notes-client";
import { NoteBody } from "@/components/note-body";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { CopyLinkButton } from "@/components/copy-link-button";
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
import { addDays, diffDays, fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { BOOKING_STATUS_LABEL, DOCUMENT_KIND_LABEL, PAYMENT_KIND_LABEL, REQUEST_STATUS_LABEL, ROLE_LABEL } from "@/lib/domain/labels";
import { scheduleStatus } from "@/lib/domain/schedule";
import { nextStep, tripStage } from "@/lib/domain/trip";
import type { User } from "@/lib/domain/types";
import { money, pct } from "@/lib/format";
import {
  can, canChangeCode, canLinkChat, canViewChat, canEditBookingPrice, canEditBookingSales, canEditQuotes, canEditRequest, canRecordPayment, canSeeProfit, canSeeTrip, canViewQuotes,
  isOpsTeam,
  isSalesTeam,
} from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import {
  BookingStatusDialog, EditBookingDialog, SendToOpsButton,
} from "../bookings/[id]/booking-actions";
import { FollowUpEntryActions, FollowUpForm } from "@/components/follow-up-form";
import { FOLLOW_UP_CHANNEL_LABEL, canEditFollowUpEntry, noReplyStreak } from "@/lib/domain/follow-up";
import { AddDocumentForm, AssignSalesSelect, ChangeCustomerDialog, ConvertDialog, EditRequestDialog, StatusDialog } from "../requests/[id]/request-actions";
import { QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { quoteForBooking } from "@/lib/quote-booking";
import { NewQuoteButton } from "./new-quote-button";
import { docsCard } from "./docs-card";
import { TripBar } from "@/components/trip-bar";
import { bookingNavItems, bookingPhaseQuotes, bookingUrl, leadQuoteUrl, leadUrl, quoteUrl, requestNavItems } from "@/lib/trip-nav";
import { renderTemplate } from "@/lib/domain/message";
import { customerKind, customerKindOf } from "@/lib/domain/customer";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { hasChatChannels } from "@/lib/integrations/leads";
import { adInfoMap, adLabel } from "@/lib/integrations/ads";
import { ChatSection } from "./chat-section";
import { ActivityFilter, type ActivityKind } from "./trip-client";
import { PaymentsPanel } from "./payments-panel";
import { CostsPanel } from "./costs-panel";

const shortFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export type TripViewSection = "overview" | "quotes" | "follow-up" | "payments" | "receipts" | "costs" | "chat" | "docs";

/** Trang nào: hồ sơ request (lead, vẫn mở được sau khi chốt) hay booking (chỉ nghiệp vụ sau chốt) */
export type TripScope = "request" | "booking";

/**
 * Trang của 1 chuyến đi, tách theo giai đoạn: `scope = "request"` cho /requests/<id>[/quotes|/follow-up|/chat|/docs],
 * `scope = "booking"` cho /bookings/<id>[/quotes|/payments|/chat]. `id` là id request.
 * Nhật ký tách riêng: request = trước khi chốt (+ báo giá cũ), booking = từ lúc chốt.
 */
export async function TripView({ id, section, scope }: { id: string; section: TripViewSection; scope: TripScope }) {
  const user = await requireUser();
  const activeTab = section;
  const d = await db();
  const r = d.requests.find((x) => x.id === id);
  if (!r) notFound();
  // bk: booking đã chốt (nếu có); b: chỉ có khi đang ở trang booking — trang request đã chốt hiển thị như hồ sơ lead
  const bk = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (scope === "booking" && !bk) notFound();
  const b = scope === "booking" ? bk : undefined;
  if (!canSeeTrip(user, r, bk)) notFound();
  await markTripRead(user.id, scope === "booking" ? { requestId: r.id, bookingId: bk!.id } : { requestId: r.id });

  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const reqTour = r?.tourProductId ? (await toursData()).tours.find((t) => t.id === r.tourProductId) : undefined;
  // Quảng cáo khách bấm để nhắn: "Tên quảng cáo · chiến dịch" + Ads ID
  const adName = r?.adId ? adLabel((await adInfoMap([r.adId])).get(r.adId)) : undefined;
  const adText = r?.adId ? <>{adName && <>{adName} · </>}<span className="font-mono text-xs">{r.adId}</span></> : null;
  const view = b ? computeView(d, b, today) : undefined;
  const stage = tripStage(r, bk, today);
  const step = nextStep(stage, { receivable: view?.finance.receivable, quoteSent: !!r.quoteSentAt });
  const customer = d.customers.find((c) => c.id === r.customerId);
  // Quốc tịch là thông tin của khách hàng: form sửa / chốt lấy theo hồ sơ khách
  const rCus = { ...r, nationality: customer?.nationality ?? r.nationality };
  const otherTrips = customer ? d.requests.filter((x) => x.customerId === customer.id && x.id !== r.id) : [];
  const kind = customer ? customerKindOf(customer.id, d.requests, new Map(d.bookings.map((x) => [x.id, x]))) : customerKind(b ? [b] : []);
  const fus = d.followUps.filter((f) => f.requestId === r.id);
  const docs = b ? d.documents.filter((x) => x.bookingId === b.id) : d.documents.filter((x) => x.requestId === r.id && !x.bookingId);
  const payments = b ? d.payments.filter((p) => p.bookingId === b.id) : [];
  const dues = b ? scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), view!.finance.paid, today) : [];
  const notes = b ? d.internalNotes.filter((n) => n.bookingId === b.id) : d.internalNotes.filter((n) => n.requestId === r.id && !n.bookingId);
  // Mốc chốt: lúc tạo booking (audit) — báo giá tạo / gửi sau mốc này thuộc nhật ký booking
  const allAudit = await auditFor([r.id, bk?.id ?? ""]);
  const closedMark = bk ? (allAudit.find((a) => a.entityId === bk.id && a.action === "create")?.createdAt ?? `${bk.closedAt}T00:00:00.000Z`) : undefined;
  const afterClose = (a: AuditEntry) => !!closedMark && a.createdAt >= closedMark;
  // Báo giá / chat gắn sau khi chốt → nhật ký booking
  const bookingPhaseAction = (a: AuditEntry) => (a.action.startsWith("quote.") || a.action.startsWith("chat.")) && afterClose(a);
  const audit = allAudit.filter((a) =>
    b ? a.entityId === b.id || (a.entityId === r.id && bookingPhaseAction(a)) : a.entityId === r.id && !bookingPhaseAction(a),
  );
  const nextDue = dues.find((x) => x.state !== "PAID");
  const msgVars = messageVars({
    customer: b?.customerName ?? r.customerName,
    sales: users.get(b?.salesId ?? r.salesId ?? "")?.name,
    bookingNo: b?.bookingNo,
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
  const canMessage = user.role !== "OPERATOR" && user.role !== "OPS_MANAGER" && user.role !== "MARKETING"; // điều hành không liên hệ khách
  const people = d.users.map((u) => ({ id: u.id, name: u.name }));
  const mentionables = d.users
    .filter((u) => u.id !== user.id && canSeeTrip(u, r, b))
    .map((u) => ({ id: u.id, name: u.name, role: ROLE_LABEL[u.role] }));
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }));
  const owner = users.get(r.salesId ?? "");
  const ownerTag = owner ? { tag: owner.codeTag, salesCode: owner.salesCode } : undefined;

  const chatCount = canViewChat(user, r, bk) ? await chatCountForRequest(r.id) : 0;
  const chatAlways = canLinkChat(user, r, bk) && (await hasChatChannels());
  const editReq = canEditRequest(user, r);
  const allQuotes = d.quotes.filter((x) => x.requestId === r.id);
  // Trang booking chỉ có bản đã chốt + bản sửa sau chốt; trang request có toàn bộ lịch sử chào giá
  const quotes = b ? bookingPhaseQuotes(allQuotes, b.closedAt) : allQuotes;
  const quotesOn = quotesEnabled(d.settings);
  const showQuotes = quotesOn && canViewQuotes(user, r, bk);
  // Bản đã gửi mới nhất (ưu tiên bản khách đã xác nhận) để chốt booking
  const sentQuotes = quotes.filter((x) => x.status === "SENT").sort((a, c) => c.revision - a.revision);
  const latestSent = sentQuotes.find((x) => x.customerConfirmedAt) ?? sentQuotes[0];
  // Sau khi chốt chỉ tạo / sửa chương trình ở trang booking
  const canQuote = quotesOn && canEditQuotes(user, r) && (!bk || !!b);
  const acceptedQuote = b?.acceptedQuoteId ? allQuotes.find((x) => x.id === b.acceptedQuoteId) : allQuotes.find((x) => x.status === "ACCEPTED");
  const qUrl = (rv: number) => (b ? quoteUrl(r, rv) : leadQuoteUrl(r, rv));
  const editBk = b ? canEditBookingSales(user, b) : false;
  const showProfit = b ? canSeeProfit(user, b) : false;
  const payOk = b ? canRecordPayment(user, b) : false;
  const closedLead = r.status === "LOST" || !!bk;
  const issues = b ? checkTourCode(b.code, { start: b.startDate, days: diffDays(b.startDate, b.endDate) + 1, pax: b.adults + b.children }) : [];
  const code = b?.code ?? r.code ?? undefined;

  // ---------- Dòng thời gian Hoạt động ----------
  type Ev = { at: string; kind: ActivityKind; who?: string; title: React.ReactNode; body?: React.ReactNode; mine?: boolean; note?: boolean };
  const evs: Ev[] = [];
  const day = (s: string) => `${s}T00:00:00.000Z`;
  if (!b) {
    evs.push({ at: day(r.receivedAt), kind: "system", title: <>Nhận request{r.source && <> từ <b>{r.source}</b></>}</> });
    // Ở tab Follow-up đã có thẻ lịch sử riêng → không lặp lại trong Hoạt động
    if (activeTab !== "follow-up") {
      if (r.quoteSentAt) evs.push({ at: day(r.quoteSentAt), kind: "followup", title: "Gửi báo giá cho khách" });
      fus.forEach((f, i) => evs.push({ at: day(f.date), kind: "followup", who: f.byId, title: <>Follow-up lần {i + 1}{f.noReply && " · không trả lời"}</>, body: f.feedback }));
    }
    if (bk && closedMark) evs.push({ at: closedMark, kind: "system", title: <>Chốt thành booking <Link href={bookingUrl(bk)} className="font-medium text-primary hover:underline">{bk.bookingNo}</Link> — nhật ký tiếp theo ở booking</> });
  }
  docs.forEach((x) => evs.push({ at: day(x.createdAt), kind: "system", title: <>Thêm {DOCUMENT_KIND_LABEL[x.kind]} {x.label}</> }));
  payments.forEach((p) =>
    evs.push({ at: day(p.date), kind: "payment", title: <>{PAYMENT_KIND_LABEL[p.kind]}: <b>{money(p.amount)}đ</b>{p.currency === "USD" && <> ({p.originalAmount} USD)</>}{p.method && <> · {p.method}</>}</> }),
  );
  if (b) d.opsLogs.filter((l) => l.bookingId === b.id).forEach((l) => evs.push({ at: day(l.date), kind: "ops", who: l.byId, title: l.content }));
  const CH = { WHATSAPP: "WhatsApp", EMAIL: "email", COPY: "tin (sao chép)" } as const;
  d.messageLogs
    .filter((m) => (b ? m.bookingId === b.id : m.requestId === r.id && !m.bookingId))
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
    if (t) evs.push({ at: a.createdAt, kind: a.entity === "payment" || a.entity === "payment_due" || a.action.startsWith("invoice.") ? "payment" : a.entity === "ops_service" ? "ops" : "system", who: a.userId, title: t });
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
            {/* Điện thoại: nút phụ gọn (padding nhỏ) nhưng vẫn giữ chữ — icon trơn khó đoán */}
            <span className="contents max-sm:[&_:is(button,a)]:gap-1 max-sm:[&_:is(button,a)]:px-2">
            {!bk && editReq && r.status !== "LOST" && <StatusDialog id={r.id} status={r.status} />}
            {!b && editReq && <EditRequestDialog r={rCus} canAssign={can(user, "request.assign")} sales={owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name, ...ownerTag }] : salesList} sources={d.settings.requestSources} tours={await tourOptions()} />}
            {b && (editBk || payOk) && <BookingStatusDialog b={b} />}
            {b && editBk && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} priceLocked={!canEditBookingPrice(user, b)} />}
            </span>
          </>
        }
      />
      <PageBody>
        <NotesAutoRefresh />
        {/* Đầu trang: ai · khi nào · giai đoạn · bước tiếp theo · mục */}
        <TripBar
            bookingNo={(b ?? bk)?.bookingNo}
            code={code}
            customerName={r.customerName}
            startDate={b?.startDate ?? r.travelStart}
            endDate={b?.endDate}
            pax={b ? b.adults + b.children : r.pax}
            people={[users.get(b?.salesId ?? r.salesId ?? "")?.name && `Sales: ${users.get(b?.salesId ?? r.salesId ?? "")!.name}`, b?.opsOwnerId && users.get(b.opsOwnerId) && `Điều hành: ${users.get(b.opsOwnerId)!.name}`].filter(Boolean).join(" · ")}
            active={activeTab}
            stage={bk && !b ? undefined : stage}
            link={b ? { href: leadUrl(r), label: `Request gốc${r.code ? ` ${r.code}` : ""}` } : bk ? { href: bookingUrl(bk), label: `Booking ${bk.bookingNo}` } : undefined}
            items={b ? bookingNavItems({
              bookingId: b.id,
              requestId: r.id,
              sentToOps: b.opsStatus !== "NOT_SENT",
              showQuotes,
              quotesCount: quotes.length,
              travellersCount: d.travellers.filter((t) => t.bookingId === b.id).length,
              servicesCount: d.services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED").length,
              chatCount,
              chatAlways,
            }) : requestNavItems({
              requestId: r.id,
              showQuotes,
              quotesCount: quotes.length,
              followUpCount: fus.length,
              docsCount: docs.length,
              chatCount,
              chatAlways,
            })}
            badges={
              <>
                {b ? <BookingStatusBadge s={b.status} /> : <RequestStatusBadge s={r.status} />}
            {b && <OpsStatusBadge s={b.opsStatus} />}
            {!closedLead && <FollowUpAlert date={r.nextFollowUpAt} today={today} />}
            {b && b.opsStatus !== "NOT_SENT" && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> code & giá đã khoá</span>}
            {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
              </>
            }
          >
            {/* Request đã chốt: hồ sơ lead, việc tiếp theo ở booking */}
            {bk && !b && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/40 px-3 py-2">
                <p className="min-w-0 flex-1 basis-64 text-sm">
                  Đã chốt thành booking <b className="font-mono">{bk.bookingNo}</b> ngày {fmtDate(bk.closedAt)}. Khách, điều hành, thanh toán và sửa chương trình làm ở booking; trang này là hồ sơ lead (vẫn sửa được).
                </p>
                <Button asChild size="sm"><Link href={bookingUrl(bk)}>Mở booking <ArrowRight /></Link></Button>
              </div>
            )}
            {/* Bước tiếp theo: một dải mảnh ngay trên hàng mục */}
            {!(bk && !b) && step.kind !== "none" && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
                <p className="min-w-0 flex-1 basis-64 text-sm"><span className="font-medium text-primary">Tiếp theo:</span> {step.hint}</p>
                <div className="flex flex-wrap gap-2">
                {(stage === "LEAD" || stage === "QUOTE") && canQuote && !quotes.some((x) => x.status !== "DECLINED") && <NewQuoteButton requestId={r.id} label="Soạn báo giá" variant="outline" />}
                {(stage === "LEAD" || stage === "QUOTE") && quotesOn && quotes.some((x) => x.status === "DRAFT") && <Button asChild size="sm" variant="outline"><Link href={qUrl(quotes.filter((x) => x.status === "DRAFT").at(-1)!.revision)}><Calculator /> Mở báo giá nháp</Link></Button>}
                {step.kind === "follow_up" && editReq && <Button asChild size="sm"><Link href={leadUrl(r, "follow-up")}><PhoneCall /> {step.label}</Link></Button>}
                {/* Chốt được ngay từ giai đoạn Lead: báo giá trong app hoặc nhập tay số từ Sheet */}
                {(stage === "LEAD" || stage === "QUOTE") && editReq && user.role !== "MARKETING" && (
                  <ConvertDialog
                    r={rCus}
                    label="Chốt booking"
                    variant={step.kind === "convert" ? "default" : "outline"}
                    sales={salesList.filter((s) => s.id !== r.salesId)}
                    owner={ownerTag}
                    assignable={r.salesId ? undefined : can(user, "request.assign") ? salesList : [{ id: user.id, name: user.name, tag: user.codeTag, salesCode: user.salesCode }]}
                    today={today}
                    fromQuote={quotesOn && latestSent ? quoteForBooking(latestSent, d.quoteDays.filter((x) => x.quoteId === latestSent.id), d.quoteLines.filter((x) => x.quoteId === latestSent.id)) : undefined}
                  />
                )}
                {step.kind === "send_to_ops" && b && <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "services")}><ClipboardList /> Mở Booking form</Link></Button>}
                {step.kind === "send_to_ops" && b && editBk && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} checks={handoffChecks(d, b, view!.finance.paid)} />}
                {step.kind === "open_ops" && b && <Button asChild size="sm"><Link href={`/bookings/${b.id}/ops`}><ClipboardList /> {step.label}</Link></Button>}
                {/* Ghi tiền theo đợt invoice ở tab Tài chính (gán đúng invoice) — không mở dialog riêng ở đây */}
                {step.kind === "payment" && b && payOk && activeTab !== "payments" && <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "payments")}><Wallet /> Ghi thanh toán</Link></Button>}
                {step.kind === "review" && <Button asChild size="sm" variant="outline"><a href="#activity"><MessageSquare /> Ghi lại feedback</a></Button>}
                </div>
              </div>
            )}
          </TripBar>


        {b && showProfit && view!.finance.marginFlag && (
          <Alert className={cn(view!.finance.marginFlag === "HIGH" ? "border-amber-300 text-amber-800" : "border-rose-300 text-rose-800")}>
            <AlertTitle>{view!.finance.marginFlag === "HIGH" ? `Margin ${pct(view!.finance.marginPct)} cao bất thường` : `Margin ${pct(view!.finance.marginPct)} thấp hơn mức tối thiểu ${view!.finance.minMargin}%`}</AlertTitle>
            <AlertDescription>{view!.finance.marginFlag === "HIGH" ? "Tour chưa chốt — chi phí có thể chưa nhập đủ." : "Cần Sales Manager / Quản lý xem lại giá bán hoặc chi phí."}</AlertDescription>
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
              {b && <TabsTrigger value="payments"><CircleDollarSign /> Invoice</TabsTrigger>}
              {b && <TabsTrigger value="receipts">Thu</TabsTrigger>}
              {b && <TabsTrigger value="costs">Chi</TabsTrigger>}
              <TabsTrigger value="docs"><FileText /> Tài liệu ({docs.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <Card className="gap-0 py-0">
                <CardContent className="grid p-0 md:grid-cols-2 md:divide-x max-md:divide-y">
                  <section className="space-y-3 p-4 md:p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="flex items-center gap-2 font-semibold">Khách <CustomerKindBadge kind={kind} /></h2>
                      <div className="flex items-center gap-1">
                        {editReq && (
                          <ChangeCustomerDialog
                            requestId={r.id}
                            current={customer ? { id: customer.id, name: customer.name, otherTrips: d.requests.filter((x) => x.customerId === customer.id && x.id !== r.id).length } : undefined}
                            hasBooking={!!b}
                          />
                        )}
                        {customer && <Button asChild variant="ghost" size="sm" className="-my-1"><Link href={`/customers/${customer.id}`}>Hồ sơ <ArrowRight /></Link></Button>}
                      </div>
                    </div>
                    <Dl rows={[
                      ["Tên", r.customerName],
                      ["Phone", <Contact key="p" kind="phone" value={r.phone ?? b?.phone} />],
                      ["Email", <Contact key="e" kind="email" value={r.email ?? b?.email} />],
                      ["Quốc tịch", b?.nationality ?? customer?.nationality ?? r.nationality ?? "—"],
                      ["Lịch sử", otherTrips.length ? <ToneBadge t="violet">Khách quay lại · {otherTrips.length} chuyến khác</ToneBadge> : "Khách mới"],
                    ]} />
                  </section>
                  <section className="space-y-3 p-4 md:p-5">
                    <h2 className="font-semibold">Chuyến đi</h2>
                    <Dl rows={b ? [
                      ["Ngày", `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)} · ${diffDays(b.startDate, b.endDate) + 1} ngày`],
                      ["Số khách", `${b.adults} người lớn${b.children ? ` + ${b.children} trẻ em` : ""}`],
                      ["Sales", <>{users.get(b.salesId)?.name}{b.supportSalesId && <> + {users.get(b.supportSalesId)?.name}</>}</>],
                      ["Ngày chốt", fmtDate(b.closedAt)],
                      ["Hành trình", b.note ?? r.customerNotes ?? "—"],
                    ] : [
                      ...(r.travelDateText ? [["Khoảng thời gian", r.travelDateText] as [string, React.ReactNode]] : []),
                      ["Ngày", r.travelStart ? (r.days ? `${fmtDate(r.travelStart)} → ${fmtDate(addDays(r.travelStart, r.days - 1))}` : `Đến ${fmtDate(r.travelStart)}`) : "—"],
                      ["Số khách", `${r.pax ?? "?"} khách · ${r.days ?? "?"} ngày`],
                      ["Ref package", reqTour ? <Link href={`/tours/${reqTour.id}`} className="text-primary hover:underline">{reqTour.name}{r.refPackage ? ` · ${r.refPackage}` : ""}</Link> : r.refPackage ?? "—"],
                      ["Sales", !bk && editReq && can(user, "request.assign") ? <AssignSalesSelect requestId={r.id} value={r.salesId} options={owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name }] : salesList} /> : users.get(r.salesId ?? "")?.name ?? "Chưa chia"],
                      ["Nguồn", `${r.source ?? "—"} · nhận ${fmtDate(r.receivedAt)}`],
                      ...(r.adId ? [["Quảng cáo", adText] as [string, React.ReactNode]] : []),
                      ["Notes khách", r.customerNotes ?? "—"],
                    ]} />
                  </section>
                  {!b && r.lostReason && (
                    <div className="space-y-1 border-t p-4 text-sm md:col-span-2 md:border-r-0 md:px-5">
                      <p className="text-rose-600">Lý do không chốt: {r.lostReason}</p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {b && view && (
                <Card className="py-0">
                  <CardContent className="grid grid-cols-3 divide-x p-0">
                    <Stat label="Giá bán" value={money(view.finance.price)} hint={`Land ${money(b.landTourVN + b.landTourIntl)} · Vé MB ${money(b.airfare)}`} />
                    <Stat label="Đã thu" value={money(view.finance.paid)} hint={<span className={cn(view.finance.receivable > 0 && "text-amber-700")}>còn {money(view.finance.receivable)}</span>} />
                    {showProfit ? (
                      <Stat
                        label="Lợi nhuận"
                        value={<>{money(view.finance.profit)} <span className="text-xs font-normal text-muted-foreground">{pct(view.finance.marginPct)}</span></>}
                        hint={<>HH T{fmtMonth(view.commission.month)}: {money(view.commission.main.amount + (view.commission.support?.amount ?? 0))} · {view.commission.state === "FINAL" ? "đã chốt" : "tạm tính"}</>}
                      />
                    ) : (
                      <Stat label="Chi phí" value={money(view.finance.cost)} hint="Phiếu điều tour" />
                    )}
                  </CardContent>
                </Card>
              )}

              {b && (
                <div className="grid items-start gap-4 md:grid-cols-2">
                  {/* Nguồn gốc: request đã chốt thành booking này */}
                  <Card className="gap-3">
                    <CardHeader>
                      <CardTitle>Nguồn gốc</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Dl rows={[
                        ["Request", <><Link href={leadUrl(r)} className="text-primary hover:underline">{r.code ?? "Mở request"}</Link> · nhận {fmtDate(r.receivedAt)}</>],
                        ["Nguồn", r.source ?? "—"],
                        ...(r.adId ? [["Quảng cáo", adText] as [string, React.ReactNode]] : []),
                        ["Follow-up", fus.length ? `${fus.length} lần` : "—"],
                        ["Bản chốt", acceptedQuote ? <Link key="q" href={quoteUrl(r, acceptedQuote.revision)} className="font-mono hover:underline">RV{acceptedQuote.revision}</Link> : "Nhập tay"],
                      ]} />
                    </CardContent>
                  </Card>
                  {docsCard({ docs, title: "Tài liệu", description: "Link file trên Drive (invoice, chương trình đã chốt…)", form: editBk ? <AddDocumentForm bookingId={b.id} /> : null, id: "docs" })}
                </div>
              )}
            </TabsContent>

            <TabsContent value="follow-up" className="space-y-4">
              {!closedLead && editReq && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      Ghi follow-up
                      {r.nextFollowUpAt ? <ToneBadge t="gray">Đang hẹn {fmtDate(r.nextFollowUpAt)}</ToneBadge> : <ToneBadge t="amber">Chưa đặt lịch</ToneBadge>}
                      <FollowUpAlert date={r.nextFollowUpAt} today={today} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <FollowUpForm requestId={r.id} today={today} streak={noReplyStreak(fus)} leadHref={leadUrl(r)} />
                  </CardContent>
                </Card>
              )}
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    Lịch sử follow-up
                    {r.quoteSentAt && <ToneBadge t="blue">Gửi báo giá {fmtDate(r.quoteSentAt)}</ToneBadge>}
                    {closedLead && (b ? <ToneBadge t="green">Đã chốt booking</ToneBadge> : <ToneBadge t="gray">Không chốt</ToneBadge>)}
                  </CardTitle>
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
                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <b className="text-foreground">Lần {n}</b> · {fmtDate(f.date)}
                                {f.channel && <ToneBadge t="gray">{FOLLOW_UP_CHANNEL_LABEL[f.channel]}</ToneBadge>}
                                {f.noReply && <ToneBadge t="amber">Không trả lời</ToneBadge>}
                              </span>
                              <span className="flex items-center gap-1">
                                {f.byId && users.get(f.byId)?.name}
                                {canEditFollowUpEntry(f, user.id) && editReq && <FollowUpEntryActions f={f} />}
                              </span>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap">{f.feedback}</p>
                          </li>
                        ))}
                    </ol>
                  )}
                  {!b && r.status === "LOST" && r.lostReason && <p className="mt-3 text-sm"><span className="text-muted-foreground">Lý do không chốt:</span> {r.lostReason}</p>}
                </CardContent>
              </Card>
            </TabsContent>

            {b && view && (
              <>
                <TabsContent value="payments">
                  <PaymentsPanel part="invoices" d={d} b={b} finance={view.finance} today={today} canPay={payOk} />
                </TabsContent>
                <TabsContent value="receipts">
                  <PaymentsPanel part="receipts" d={d} b={b} finance={view.finance} today={today} canPay={payOk} />
                </TabsContent>
                {activeTab === "costs" && (
                  <TabsContent value="costs">
                    <CostsPanel d={d} b={b} user={user} finance={view.finance} today={today} />
                  </TabsContent>
                )}
              </>
            )}

            {showQuotes && (
              <TabsContent value="quotes">
                <Card>
                  <CardHeader>
                    <CardTitle>{b ? "Chương trình" : "Chương trình & báo giá"}<InfoTip>{b ? (
                        <>Bản đã chốt và các bản sửa sau khi chốt — gửi khách / khách xác nhận bản mới thì điều hành được báo. Các bản chào giá trước đó xem ở <Link href={leadUrl(r, "quotes")} className="underline">request gốc</Link>.</>
                      ) : bk ? (
                        <>Lịch sử chào giá. Đã chốt — sửa chương trình ở <Link href={bookingUrl(bk, "quotes")} className="underline">booking {bk.bookingNo}</Link>.</>
                      ) : (
                        "Mỗi lần sửa sau khi đã gửi khách là một bản RV mới; bản đã gửi được khoá để giữ đúng giá đã báo."
                      )}</InfoTip></CardTitle>
                    {canQuote && (
                      <CardAction>
                        <NewQuoteButton
                          requestId={r.id}
                          fromId={b ? quotes.at(-1)?.id : undefined}
                          label={b ? (quotes.length === 0 ? "Tạo chương trình" : `Tạo bản sửa RV${Math.max(0, ...allQuotes.map((x) => x.revision)) + 1}`) : quotes.length ? `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}` : "Tạo báo giá"}
                        />
                      </CardAction>
                    )}
                  </CardHeader>
                  <CardContent className="px-0">
                    {quotes.length === 0 ? (
                      <p className="px-6 text-sm text-muted-foreground">{b ? "Booking nhập tay, chưa có chương trình trong app." : "Chưa có báo giá trong app."} {canQuote && "Bấm “Tạo báo giá” rồi chọn tính giá từ danh mục hoặc giá tay — lịch trình lấy số ngày, số khách và ngày đến từ request."}</p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-6">Bản</TableHead>
                            <TableHead>Trạng thái</TableHead>
                            <TableHead className="text-right">Giá / khách</TableHead>
                            <TableHead className="w-20 pr-6"><span className="sr-only">Thao tác</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {[...quotes].reverse().map((x) => (
                            <TableRow key={x.id}>
                              <TableCell className="pl-6">
                                <Link href={qUrl(x.revision)} className="font-mono font-semibold hover:underline">RV{x.revision}</Link>
                                {x.pricingMode === "MANUAL" && <ToneBadge t="gray" className="ml-1.5">Giá tay</ToneBadge>}
                                {x.title && <div className="max-w-64 truncate text-xs text-muted-foreground">{x.title}</div>}
                                <div className="text-xs text-muted-foreground">{x.startDate ? fmtDate(x.startDate) : "—"} · {x.adults + x.children} khách</div>
                              </TableCell>
                              <TableCell>
                                <ToneBadge t={x.status === "DRAFT" ? "amber" : x.status === "SENT" ? "blue" : x.status === "ACCEPTED" ? "green" : "gray"}>{QUOTE_STATUS_LABEL[x.status]}</ToneBadge>
                                {x.customerConfirmedAt && <ToneBadge t="green" className="ml-1">Khách xác nhận</ToneBadge>}
                                {!!x.viewCount && !x.customerConfirmedAt && <span className="ml-1 text-xs text-muted-foreground">👀 {x.viewCount}</span>}
                                <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{x.sentAt ? "gửi" : "sửa"} {shortFmt.format(new Date(x.sentAt ?? x.updatedAt))}</div>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{x.pricePerPax ? <>{money(x.pricePerPax)}đ<div className="text-xs text-muted-foreground">USD {x.pricePerPaxUsd}</div></> : "—"}</TableCell>
                              <TableCell className="pr-6">
                                <div className="flex justify-end gap-0.5">
                                  <Button asChild variant="ghost" size="icon" className="size-8" title="Xem như khách">
                                    <a href={`/program-preview/${x.id}`} target="_blank" rel="noreferrer" aria-label={`Xem chương trình RV${x.revision} như khách`}><Eye /></a>
                                  </Button>
                                  {x.shareToken && <CopyLinkButton path={`/p/${x.shareToken}`} label={`Chép link khách RV${x.revision}`} />}
                                </div>
                              </TableCell>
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
                <ChatSection user={user} r={r} b={bk} templates={templates.map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, msgVars) }))} />
              )}
            </TabsContent>

            <TabsContent value="docs">
              {docsCard({ docs, title: "Báo giá, chương trình", description: "Link file trên Drive theo từng revision", form: editReq ? <AddDocumentForm requestId={r.id} /> : null })}
            </TabsContent>
          </Tabs>

          {/* Hoạt động */}
          <Card id="activity" className="gap-3 xl:sticky xl:top-18">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><MessageSquare className="size-4" /> Hoạt động<InfoTip><Lock className="size-3" /> Ghi chú nội bộ không sửa, không xoá được</InfoTip></CardTitle>
              {b && <CardAction><Button asChild variant="ghost" size="sm" className="-my-1 text-xs"><Link href={leadUrl(r)}>Trước khi chốt <ArrowRight /></Link></Button></CardAction>}
            </CardHeader>
            <CardContent className="space-y-3">
              <NoteComposer target={b ? { bookingId: b.id } : { requestId: r.id }} mentionables={mentionables} />
              <ActivityFilter counts={counts} total={evs.length}>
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
    case "request.create": return dt.direct ? "Tạo request khi tạo booking trực tiếp (không qua request)" : dt.fromChat ? "Tạo request từ hội thoại Pancake" : null;
    case "request.chat.link": return <>Gắn chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.from ? <> — chuyển từ {String(dt.from)}</> : null}{dt.imported != null ? <> — tải {String(dt.imported)} tin từ Pancake</> : null}</>;
    case "request.chat.unlink": return <>Gỡ chat Pancake: <b>{String(dt.name ?? "khách")}</b> ({String(dt.channel ?? "")}){dt.to ? <> — chuyển sang {String(dt.to)}</> : null}</>;
    case "request.create_from_chat": return "Tạo request từ hội thoại Pancake";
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
    case "booking.ops_completed": return <><b>Hoàn tất tour</b></>;
    case "booking.ops_reopened": return <>Mở lại phiếu điều tour: {String(dt.reason ?? "")}</>;
    case "booking.invoice.create": return <>Tạo invoice <b className="font-mono">{String(dt.invoiceNo)}</b></>;
    case "booking.invoice.sent": return <>Gửi khách {dt.mode === "RECEIPT" ? "receipt" : "invoice"} <b className="font-mono">{String(dt.invoiceNo)}</b>{dt.n ? ` (v${String(dt.n)})` : ""}</>;
    case "booking.invoice.void": return <>Huỷ invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.restore": return <>Khôi phục invoice <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "booking.invoice.delete": return <>Xoá invoice nháp <span className="font-mono">{String(dt.invoiceNo)}</span></>;
    case "payment.delete": return "Xoá một khoản thanh toán";
    case "ops_service.create": return <>Thêm dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.update": return <>Sửa dịch vụ: {String(dt.description)} ({money(Number(dt.amount))})</>;
    case "ops_service.delete": return "Xoá một dịch vụ điều hành";
    default: return null;
  }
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

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5 px-3 py-3 sm:px-5 sm:py-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-base font-semibold tabular-nums sm:text-xl">{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground sm:text-xs">{hint}</div>}
    </div>
  );
}

/** Phone / email bấm được: gọi, WhatsApp, gửi email */
function Contact({ kind, value }: { kind: "phone" | "email"; value?: string | null }) {
  if (!value) return <>—</>;
  if (kind === "email") return <a href={`mailto:${value}`} className="break-all hover:underline">{value}</a>;
  const digits = value.replace(/[^\d]/g, "");
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={`tel:${value.replace(/[^\d+]/g, "")}`} className="hover:underline">{value}</a>
      {digits.length >= 8 && <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">WhatsApp</a>}
    </span>
  );
}

function Avatar({ name, mine }: { name?: string; mine?: boolean }) {
  const ini = (name ?? "?").replace(/\(.*\)/, "").trim().split(/\s+/).slice(-2).map((w) => w[0]).join("").toUpperCase();
  return <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", mine ? "bg-primary text-primary-foreground" : "bg-secondary")}>{ini}</span>;
}

