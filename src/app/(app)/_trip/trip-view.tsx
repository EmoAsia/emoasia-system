import { partnerOptions } from "@/lib/data/customers";
import { ChannelTag } from "@/components/channel-tag";
import { aiAssistEnabled, aiQuoteEnabled, quotesEnabled } from "@/lib/features";
import { quotesForBooking } from "@/lib/quote-booking";
import { tourOptions, toursData } from "@/lib/data/tours";
import { bookingMoneyVars } from "@/lib/data/trip-message";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight, Calculator, ChevronDown, CircleDollarSign, FileText, PhoneCall, UserRound,
} from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { HEAD_BOX, LINE_BOX, ListBox, Pill, pillCls, Section, type PillTone } from "@/components/lean";
import { TripSubTabs, TripTabs } from "@/components/trip-tabs";
import { agesOf, headCount, partyText } from "@/lib/domain/guests";
import { QUOTE_STATUS_LABEL, priceUnit } from "@/lib/domain/quote";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { AutoRefresh } from "@/components/live";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { messageVars, needsBooking } from "@/lib/domain/message";
import { clientName } from "@/lib/domain/user-name";
import { markTripRead } from "@/lib/data/notifications";
import { PageBody, PageHeader } from "@/components/page-header";
import { CustomerKindBadge, FollowUpAlert, ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Contact } from "@/components/contact";
import { otherTripsOf } from "@/lib/data/customers";
import { computeView, db, withQuotes } from "@/lib/data/repo";
import { CANCEL_REASON_LABEL, holdLate, holdText, isHolding, isReleased } from "@/lib/domain/booking-state";
import { visibleCommission } from "@/lib/domain/commission";
import { addDays, diffDays, fmtDate, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, tripStage } from "@/lib/domain/trip";
import { priceHint } from "@/lib/domain/finance";
import { money, pct } from "@/lib/format";
import {
  canMessageCustomer, canSeeBooking, can, canLinkChat, canViewChat, canEditBookingQuotes, canEditBookingSales, canEditQuotes, canEditRequest, canRecordPayment, canSeeProfit, canSeeTrip, canViewQuotes,
  isSalesTeam,
  canViewCustomers, canViewRequests, canViewTours,
} from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn, FLAT_CARDS } from "@/lib/utils";
import { FollowUpEntryActions, FollowUpForm } from "@/components/follow-up-form";
import { PriorityStar, ReschedulePopover } from "@/components/follow-up-quick";
import { lostText } from "@/lib/domain/lost";
import { paxText } from "@/lib/domain/pax-range";
import { hasQuote } from "@/lib/domain/request-list";
import { FOLLOW_UP_CHANNEL_LABEL, canEditFollowUpEntry, noReplyStreak } from "@/lib/domain/follow-up";
import { AddDocumentForm, AssignSalesSelect, ChangeCustomerDialog, ConvertDialog, EditRequestDialog, StatusDialog } from "../requests/[id]/request-actions";
import { aiQuoteStatus } from "@/app/actions/ai-quote";
import { AiQuoteStart } from "@/components/ai-quote-card";
import { hasClaudeKey } from "@/lib/ai/scan";
import { NewQuoteButton } from "./new-quote-button";
import { docsCard, programDocOf, ProgramDocCard } from "./docs-card";
import { openRevision, bookingQuoteUrl, bookingUrl, leadQuoteUrl, leadUrl, requestNavItems } from "@/lib/trip-nav";
import { quotesOfOwner } from "@/lib/domain/quote-owner";
import { QuotesCard } from "./quotes-card";
import { renderTemplate } from "@/lib/domain/message";
import { customerKind, customerKindOf, returningLabel } from "@/lib/domain/customer";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { hasChatChannels } from "@/lib/integrations/leads";
import { adInfoMap, adLabel } from "@/lib/integrations/ads";
import { ChatSection } from "./chat-section";
import { TripActivity } from "./activity";
import { cookies } from "next/headers";
import { PanelSheetButton, SidePanelFrame, type PanelSection } from "@/components/side-panel";
import { PANEL_COOKIE, parsePanelPref } from "@/lib/side-panel";
import { PaymentsPanel } from "./payments-panel";
import { CostsPanel } from "./costs-panel";


export type TripViewSection = "overview" | "quotes" | "follow-up" | "payments" | "costs" | "chat" | "docs";

/** Trang nào: hồ sơ request (lead, vẫn mở được sau khi chốt) hay booking (chỉ nghiệp vụ sau chốt) */
export type TripScope = "request" | "booking";

/**
 * Trang của 1 chuyến đi, tách theo giai đoạn: `scope = "request"` cho /requests/<id>[/quotes|/follow-up|/chat|/docs],
 * `scope = "booking"` cho /bookings/<id>[/quotes|/payments|/chat]. `id` là id request.
 * Nhật ký tách riêng: request = trước khi chốt (+ báo giá cũ), booking = từ lúc chốt.
 */
export async function TripView({ id, section, scope, content, quoteId }: {
  id: string;
  section: TripViewSection;
  scope: TripScope;
  /** Hồ sơ request: nội dung thay phần của mục (trang soạn báo giá RVn) — cụm đầu trang + hàng mục giữ như các mục khác */
  content?: React.ReactNode;
  /** RV đang mở ở `content` — "Tạo booking" chọn sẵn bản này khi khách chưa chốt bản nào */
  quoteId?: string;
}) {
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
  // Mục của booking (tiền, chat…): thấy request gốc chưa đủ — Marketing, sales của request nhưng không ở booking
  if (scope === "booking" && (!bk || !canSeeBooking(user, bk))) notFound();
  // Nút / link sang booking, tour mẫu chỉ hiện khi mở được
  const seesBk = !!bk && canSeeBooking(user, bk), seesTours = canViewTours(user);
  await markTripRead(user.id, scope === "booking" ? { requestId: r.id, bookingId: bk!.id } : { requestId: r.id });

  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const reqTour = r?.tourProductId ? (await toursData()).tours.find((t) => t.id === r.tourProductId) : undefined;
  // Quảng cáo khách bấm để nhắn: "Tên quảng cáo · chiến dịch" + Ads ID
  const adName = r?.adId ? adLabel((await adInfoMap([r.adId])).get(r.adId)) : undefined;
  const adText = r?.adId ? <>{adName && <>{adName} · </>}<span className="font-mono text-xs">{r.adId}</span></> : null;
  const view = b ? computeView(d, b, today) : undefined;
  const stage = tripStage(r, bk, today);
  const customer = d.customers.find((c) => c.id === r.customerId);
  // Quốc tịch là thông tin của khách hàng: form sửa / chốt lấy theo hồ sơ khách
  const rCus = { ...r, nationality: customer?.nationality ?? r.nationality };
  const others = otherTripsOf(d, customer?.id, r.id);
  const returning = returningLabel(others);
  const kind = customer ? customerKindOf(customer.id, d.requests, new Map(d.bookings.map((x) => [x.id, x]))) : customerKind(b ? [b] : []);
  const fus = d.followUps.filter((f) => f.requestId === r.id);
  const docs = b ? d.documents.filter((x) => x.bookingId === b.id) : d.documents.filter((x) => x.requestId === r.id && !x.bookingId);
  const dues = view?.finance.dues ?? [];
  const nextDue = dues.find((x) => x.state !== "PAID" && !x.waiting);
  const overdue = dues.find((x) => x.state === "OVERDUE" && !x.waiting);
  const salesUser = users.get(b?.salesId ?? r.salesId ?? "");
  const msgVars = messageVars({
    customer: b?.customerName ?? r.customerName,
    sales: salesUser && clientName(salesUser),
    bookingNo: b?.bookingNo,
    startDate: b?.startDate ?? r.travelStart,
    endDate: b?.endDate,
    pax: b ? headCount(b) : paxText(r) || undefined,
    days: b ? diffDays(b.startDate, b.endDate) + 1 : r.days,
    ...(b ? await bookingMoneyVars(d, b, today) : {}),
  });
  // Chưa có booking: bỏ mẫu cần thông tin booking (nhắc thanh toán, trước ngày đến…)
  const templates = d.messageTemplates.filter((t) => t.active && (b || !needsBooking(t)));
  const canMessage = canMessageCustomer(user); // điều hành không liên hệ khách
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }));
  const owner = users.get(r.salesId ?? "");
  const ownerTag = owner ? { tag: owner.codeTag, salesCode: owner.salesCode } : undefined;

  const chatCount = canViewChat(user, r, bk) ? await chatCountForRequest(r.id) : 0;
  const chatAlways = canLinkChat(user, r, bk) && (await hasChatChannels());
  const editReq = canEditRequest(user, r);
  // Trang booking: chương trình của booking; trang request: lịch sử chào giá
  const quotes = quotesOfOwner(d.quotes, b ? { bookingId: b.id } : { requestId: r.id });
  const quotesOn = quotesEnabled(d.settings);
  /** RV đã gửi / đã chốt (request chưa có booking) — nguồn giá ở "Tạo booking", bản đầu chọn sẵn */
  const bookable = quotesOn && !r.bookingId ? quotesForBooking(await withQuotes(d, d.quotes.filter((x) => x.requestId === r.id && !x.bookingId && x.status !== "DRAFT").map((x) => x.id)), r.id, today, quoteId) : [];
  const showQuotes = quotesOn && canViewQuotes(user, r, bk);
  // Bản đã gửi mới nhất (ưu tiên bản khách đã xác nhận) để chốt booking
  // Sau khi chốt chỉ tạo / sửa chương trình ở trang booking
  const canQuote = quotesOn && (b ? canEditBookingQuotes(user, b) : canEditQuotes(user, r) && !bk);
  const aiQuoteOn = canQuote && !b && aiAssistEnabled(d.settings) && hasClaudeKey() && canViewTours(user);
  const aiRun = aiQuoteOn && activeTab === "quotes" ? (await aiQuoteStatus(r.id)).run : undefined;
  const qUrl = (rv: number) => (b ? bookingQuoteUrl(b, rv) : leadQuoteUrl(r, rv));
  const editBk = b ? canEditBookingSales(user, b) : false;
  const showProfit = b ? canSeeProfit(user, b) : false;
  const share = view && visibleCommission(view.commission, user.id, can(user, "commission.view_all"));
  const payOk = b ? canRecordPayment(user, b) : false;
  const programDoc = b ? programDocOf(b, docs, quotes) : undefined;
  const bkFlights = b ? d.flights.filter((x) => x.bookingId === b.id) : [];
  const flightText = (dir: "ARRIVAL" | "DEPARTURE") => {
    const f = bkFlights.filter((x) => x.direction === dir).sort((a, c) => (a.depDate < c.depDate ? -1 : 1))[dir === "ARRIVAL" ? 0 : bkFlights.filter((x) => x.direction === dir).length - 1];
    return f ? `${f.flightNo} · ${f.depAirport}→${f.arrAirport} · ${fmtDate(dir === "ARRIVAL" ? f.arrDate : f.depDate)} ${dir === "ARRIVAL" ? f.arrTime : f.depTime}` : undefined;
  };
  // Giữ chỗ / đã nhả chỗ: khách chưa chốt, request vẫn theo như thường
  const holding = !!bk && isHolding(bk), released = !!bk && isReleased(bk);
  const closedLead = r.status === "LOST" || (!!bk && !holding && !released);
  const code = b?.code ?? r.code ?? undefined;

  // ── Hồ sơ request (scope "request"): trạng thái gộp 1 Pill, khối dùng Section (bỏ khối "Việc tiếp" — 12/2026) ──
  const dm = (x: string) => fmtDate(x).slice(0, 5);
  const fuLate = r.nextFollowUpAt ? diffDays(r.nextFollowUpAt, today) : undefined; // > 0: quá hạn
  const recvAgo = diffDays(r.receivedAt, today);
  const bkOff = bk?.status === "CANCELLED";
  const reqTone: PillTone = holding ? (holdLate(bk!.holdUntil!, today) ? "red" : "amber") : bkOff && !released ? "gray" : !closedLead && r.status !== "LOST" && fuLate !== undefined && fuLate > 0 ? "red"
    : ({ NEW: "blue", CONTACTED: "violet", QUOTED: "amber", FOLLOW_UP: "amber", WON: "green", LOST: "gray" } as const)[r.status];
  const reqPillText = [
    holding ? holdText(bk!.holdUntil!, today) : bkOff && !released ? "Booking đã huỷ" : REQUEST_STATUS_LABEL[r.status],
    bk && !released ? bk.bookingNo
      : r.status === "LOST" ? undefined
      : r.status === "NEW" && !r.nextFollowUpAt ? (recvAgo > 0 ? `nhận ${recvAgo} ngày trước` : "nhận hôm nay")
      : fuLate === undefined ? "chưa hẹn follow-up"
      : fuLate > 0 ? `quá hạn ${fuLate} ngày` : fuLate === 0 ? "follow-up hôm nay" : `follow-up ${dm(r.nextFollowUpAt!)}`,
  ].filter(Boolean).join(" · ");
  const requestOverview = (
    <div className="space-y-8">
      <div className="grid gap-x-4 gap-y-6 md:grid-cols-2">
        <Section
          box
          title={<span className="flex items-center gap-2">Khách {returning ? <Pill tone={returning.tone}>{returning.text}</Pill> : <Pill>Khách mới</Pill>}</span>}
          action={
            <>
              {(bk ? canEditBookingSales(user, bk) : editReq) && (
                <ChangeCustomerDialog
                  requestId={r.id}
                  current={customer ? { id: customer.id, name: customer.name, otherTrips: others.requests } : undefined}
                  hasBooking={!!bk}
                />
              )}
              {customer && canViewCustomers(user) && <Button asChild variant="ghost" size="sm"><Link href={`/customers/${customer.id}`}>Hồ sơ <ArrowRight /></Link></Button>}
            </>
          }
        >
          <Dl rows={[
            ["Phone", <Contact key="p" kind="phone" value={r.phone} />],
            ["Email", <Contact key="e" kind="email" value={r.email} />],
            ["Quốc tịch", customer?.nationality ?? r.nationality ?? "—"],
            ...(customer?.note ? [["Ghi chú khách", <span key="cn" className="whitespace-pre-line text-amber-700">{customer.note}</span>] as [string, React.ReactNode]] : []),
          ]} />
        </Section>
        <Section box title="Nhu cầu">
          <Dl rows={[
            ["Thời gian", [r.travelDateText, r.travelStart ? (r.days ? `${fmtDate(r.travelStart)} → ${fmtDate(addDays(r.travelStart, r.days - 1))}` : `đến ${fmtDate(r.travelStart)}`) : undefined, r.days ? `${r.days} ngày` : undefined].filter(Boolean).join(" · ") || "—"],
            ["Khách", r.pax ? `${paxText(r)} khách` : "—"],
            ["Ref package", reqTour ? (seesTours ? <Link href={`/tours/${reqTour.id}`} className="text-primary hover:underline">{reqTour.name}{r.refPackage ? ` · ${r.refPackage}` : ""}</Link> : <>{reqTour.name}{r.refPackage ? ` · ${r.refPackage}` : ""}</>) : r.refPackage ?? "—"],
            ["Nguồn", `${r.source ?? "—"} · nhận ${fmtDate(r.receivedAt)}`],
            ...(r.adId ? [["Quảng cáo", adText] as [string, React.ReactNode]] : []),
            ["Ghi chú", r.customerNotes ?? "—"],
          ]} />
        </Section>
      </div>
      {r.status === "LOST" && <p className={cn(LINE_BOX, "text-sm text-rose-700")}>Không chốt{r.lostAt && ` ${fmtDate(r.lostAt)}`}: {lostText(r) || "chưa ghi lý do"}</p>}
      {showQuotes && (quotes.length > 0 || canQuote) && (
        <Section
          title="Báo giá"
          count={quotes.length ? quotes.length : "chưa có"}
          action={canQuote ? <NewQuoteButton owner={{ requestId: r.id }} variant="outline" label={quotes.length ? `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}` : "Soạn báo giá"} /> : undefined}
        >
          {quotes.length > 0 && (
            <ListBox>
              {[...quotes].sort((a, c) => c.revision - a.revision).slice(0, 3).map((x) => (
                <Link key={x.id} href={qUrl(x.revision)} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-sm first:border-t-0 hover:bg-muted/40">
                  <b className="font-semibold">RV{x.revision}{x.revName && ` · ${x.revName}`}</b>
                  <Pill tone={x.status === "ACCEPTED" || x.customerConfirmedAt ? "green" : x.status === "SENT" ? "blue" : "gray"}>{x.customerConfirmedAt ? "Khách đã xác nhận" : QUOTE_STATUS_LABEL[x.status]}</Pill>
                  {x.sentAt && <span className="text-muted-foreground">gửi {fmtDate(vnDay(x.sentAt))}</span>}
                  {x.status !== "DRAFT" && x.shareToken && (
                    <span className={cn((x.viewCount ?? 0) > 0 ? "text-emerald-700" : "text-muted-foreground")}>{(x.viewCount ?? 0) > 0 ? `khách mở ${x.viewCount} lần` : "khách chưa mở"}</span>
                  )}
                  {x.pricePerPaxUsd > 0 && <span className="ml-auto tabular-nums">USD {x.pricePerPaxUsd.toLocaleString("vi-VN")}/{priceUnit(x)}</span>}
                </Link>
              ))}
            </ListBox>
          )}
        </Section>
      )}
    </div>
  );

  // Mục đang mở do địa chỉ quyết định (thanh chuyến đi)
  const tabs = (
          <Tabs value={activeTab} className="min-w-0">
            <TabsList className="hidden">
              <TabsTrigger value="overview"><UserRound /> Tổng quan</TabsTrigger>
              {showQuotes && <TabsTrigger value="quotes"><Calculator /> Itinerary & Pricing ({quotes.length})</TabsTrigger>}
              <TabsTrigger value="follow-up"><PhoneCall /> Follow-up ({fus.length})</TabsTrigger>
              {b && <TabsTrigger value="payments"><CircleDollarSign /> Thu</TabsTrigger>}
              {b && <TabsTrigger value="costs">Chi</TabsTrigger>}
              <TabsTrigger value="docs"><FileText /> Tài liệu ({docs.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className={cn("space-y-4", b && cn("space-y-0", FLAT_CARDS, "[&_[data-slot=card]]:pb-5"))}>
              {b && view && (
                <div className="grid grid-cols-2 gap-x-6 gap-y-4 pb-5 sm:grid-cols-4">
                  <Stat label="Giá bán" value={money(view.finance.price)} hint={priceHint(b)} />
                  <Stat label="Đã thu" value={money(view.finance.paid)} />
                  <Stat
                    label="Còn phải thu"
                    value={<span className={cn(overdue ? "text-rose-700" : view.finance.receivable > 0 && "text-amber-700")}>{money(view.finance.receivable)}</span>}
                    hint={overdue ? <span className="text-rose-700">Quá hạn {diffDays(overdue.dueDate, today)} ngày</span> : nextDue && view.finance.receivable > 0 ? <>Đợt tới {fmtDate(nextDue.dueDate)}</> : undefined}
                  />
                  {showProfit && view.commission.noCost ? (
                    <Stat label="Lợi nhuận" value={<span className="text-base font-normal text-muted-foreground">Chưa có chi phí</span>} />
                  ) : showProfit ? (
                    <Stat
                      label="Lợi nhuận"
                      value={<>{money(view.finance.profit)} <span className="text-xs font-normal text-muted-foreground">{pct(view.finance.marginPct)}</span></>}
                      hint={share && <>HH T{fmtMonth(view.commission.month)}: {money(share.total)} · {view.commission.state === "FINAL" ? "đã chốt" : "tạm tính"}</>}
                    />
                  ) : (
                    <Stat label="Chi phí" value={money(view.finance.cost)} hint="Phiếu điều tour" />
                  )}
                </div>
              )}


              {!b ? requestOverview : (
              <Card className="gap-0 py-0">
                <CardContent className={cn("grid p-0 md:grid-cols-2", b ? "gap-x-10 gap-y-6" : "md:divide-x max-md:divide-y")}>
                  <section className={cn("space-y-3", !b && "p-4 md:p-5")}>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="flex items-center gap-2 font-semibold">Khách <CustomerKindBadge kind={kind} /></h2>
                      <div className="flex items-center gap-1">
                        {editReq && (
                          <ChangeCustomerDialog
                            requestId={r.id}
                            current={customer ? { id: customer.id, name: customer.name, otherTrips: others.requests } : undefined}
                            hasBooking={!!b}
                          />
                        )}
                        {customer && canViewCustomers(user) && <Button asChild variant="ghost" size="sm" className="-my-1"><Link href={`/customers/${customer.id}`}>Hồ sơ <ArrowRight /></Link></Button>}
                      </div>
                    </div>
                    <Dl rows={[
                      ["Tên", r.customerName],
                      ["Phone", <Contact key="p" kind="phone" value={b?.phone ?? r.phone} />],
                      ["Email", <Contact key="e" kind="email" value={b?.email ?? r.email} />],
                      ["Quốc tịch", b?.nationality ?? customer?.nationality ?? r.nationality ?? "—"],
                      ["Lịch sử", returning ? <ToneBadge t={returning.tone}>{returning.text}</ToneBadge> : "Khách mới"],
                    ]} />
                  </section>
                  <section className={cn("space-y-3", !b && "p-4 md:p-5")}>
                    <h2 className="font-semibold">Chuyến đi</h2>
                    <Dl rows={b ? [
                      ["Ngày", `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)} · ${diffDays(b.startDate, b.endDate) + 1} ngày`],
                      ["Số khách", partyText(b)],
                      ["Sales", <>{users.get(b.salesId)?.name}{b.supportSalesId && <> + {users.get(b.supportSalesId)?.name}</>}</>],
                      ["Ngày chốt", b.holdUntil ? "Chưa chốt" : fmtDate(b.closedAt)],
                      ["Chuyến bay đến", flightText("ARRIVAL") ?? <span className="text-muted-foreground">Chưa có</span>],
                      ["Chuyến bay về", flightText("DEPARTURE") ?? <span className="text-muted-foreground">Chưa có</span>],
                      ...(b.dietary ? [["Ăn uống", b.dietary] as [string, React.ReactNode]] : []),
                      ...(b.otherNotes ? [["Lưu ý", b.otherNotes] as [string, React.ReactNode]] : []),
                      ["Hành trình", b.note ?? r.customerNotes ?? "—"],
                    ] : [
                      ...(r.travelDateText ? [["Khoảng thời gian", r.travelDateText] as [string, React.ReactNode]] : []),
                      ["Ngày", r.travelStart ? (r.days ? `${fmtDate(r.travelStart)} → ${fmtDate(addDays(r.travelStart, r.days - 1))}` : `Đến ${fmtDate(r.travelStart)}`) : "—"],
                      ["Số khách", `${paxText(r) || "?"} khách · ${r.days ?? "?"} ngày`],
                      ["Ref package", reqTour ? (seesTours ? <Link href={`/tours/${reqTour.id}`} className="text-primary hover:underline">{reqTour.name}{r.refPackage ? ` · ${r.refPackage}` : ""}</Link> : <>{reqTour.name}{r.refPackage ? ` · ${r.refPackage}` : ""}</>) : r.refPackage ?? "—"],
                      ["Sales", !bk && editReq && can(user, "request.assign") ? <AssignSalesSelect requestId={r.id} value={r.salesId} options={owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name }] : salesList} /> : users.get(r.salesId ?? "")?.name ?? "Chưa chia"],
                      ["Nguồn", `${r.source ?? "—"} · nhận ${fmtDate(r.receivedAt)}`],
                      ...(r.adId ? [["Quảng cáo", adText] as [string, React.ReactNode]] : []),
                      ["Notes khách", r.customerNotes ?? "—"],
                    ]} />
                  </section>
                </CardContent>
              </Card>
              )}

              {b && docsCard({ docs, title: "Tài liệu", description: "Link file trên Drive (invoice, chương trình đã chốt…)", form: editBk ? <AddDocumentForm bookingId={b.id} /> : null, id: "docs" })}
            </TabsContent>

            <TabsContent value="follow-up" className="space-y-8">
              {!closedLead && editReq && (
                <Section
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      Ghi follow-up
                      <ReschedulePopover requestId={r.id} name={r.customerName} value={r.nextFollowUpAt} today={today}>
                        {r.nextFollowUpAt ? <ToneBadge t="gray">Đang hẹn {fmtDate(r.nextFollowUpAt)}</ToneBadge> : <ToneBadge t="amber">Chưa hẹn</ToneBadge>}
                      </ReschedulePopover>
                      <FollowUpAlert date={r.nextFollowUpAt} today={today} />
                    </span>
                  }
                >
                  <ListBox className="p-4">
                    <FollowUpForm requestId={r.id} today={today} quoted={hasQuote(r)} streak={noReplyStreak(fus)} travelStart={r.travelStart} travelDateText={r.travelDateText} contact={canMessage ? { phone: r.phone, email: r.email, name: r.customerName } : undefined} leadHref={leadUrl(r)} booking={bk && { href: bookingUrl(bk), holding }} />
                  </ListBox>
                </Section>
              )}
              <Section
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    Lịch sử follow-up
                    {r.quoteSentAt && <ToneBadge t="blue">Gửi báo giá {fmtDate(r.quoteSentAt)}</ToneBadge>}
                    {closedLead && (r.status === "LOST" ? <ToneBadge t="gray">Không chốt</ToneBadge> : <ToneBadge t="green">Đã chốt booking</ToneBadge>)}
                  </span>
                }
                count={fus.length || undefined}
              >
                <div>
                  {fus.length === 0 ? (
                    <p className={cn(LINE_BOX, "text-sm text-muted-foreground")}>Chưa có lần follow-up nào.</p>
                  ) : (
                    <ol className="space-y-3">
                      {fus
                        .map((f, i) => ({ f, n: i + 1 }))
                        .reverse()
                        .map(({ f, n }) => (
                          <li key={f.id} className="rounded-xl border bg-card p-3 text-sm">
                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <b className="text-foreground">Lần {n}</b> · {fmtDate(f.date)}
                                {f.channel && <ToneBadge t="gray">{FOLLOW_UP_CHANNEL_LABEL[f.channel]}</ToneBadge>}
                                {(f.noReply || !f.feedback) && <ToneBadge t="amber">Chưa phản hồi</ToneBadge>}
                              </span>
                              <span className="flex items-center gap-1">
                                {f.byId && users.get(f.byId)?.name}
                                {canEditFollowUpEntry(f, user.id) && editReq && <FollowUpEntryActions f={f} />}
                              </span>
                            </div>
                            {f.feedback && <p className="mt-1 whitespace-pre-wrap">{f.feedback}</p>}
                          </li>
                        ))}
                    </ol>
                  )}
                  {!b && r.status === "LOST" && <p className={cn(LINE_BOX, "mt-3 text-sm")}><span className="text-muted-foreground">Không chốt:</span> {lostText(r) || "—"}</p>}
                </div>
              </Section>
            </TabsContent>

            {b && view && (
              <>
                <TabsContent value="payments">
                  <PaymentsPanel d={d} b={b} user={user} finance={view.finance} today={today} canPay={payOk} />
                </TabsContent>
                {activeTab === "costs" && (
                  <TabsContent value="costs">
                    <CostsPanel d={d} b={b} user={user} finance={view.finance} today={today} />
                  </TabsContent>
                )}
              </>
            )}

            {showQuotes && (
              <TabsContent value="quotes" className="space-y-4">
                {programDoc && <ProgramDocCard doc={programDoc} />}
                {aiQuoteOn && activeTab === "quotes" && (quotes.length === 0 || (aiRun && aiRun.status !== "STOPPED" && (aiRun.status !== "DONE" || aiRun.quote?.draft))) && (
                  <AiQuoteStart requestId={r.id} initial={aiRun} canStart={quotes.length === 0 && aiQuoteEnabled(d.settings)} />
                )}
                <QuotesCard
                  quotes={quotes}
                  mainId={b?.acceptedQuoteId}
                  href={qUrl}
                  title={b ? "Itinerary & Pricing" : "Itinerary & Pricing"}
                  info={b ? (
                    <>Chương trình của booking: bản chép từ báo giá đã chốt hoặc soạn ngay trong booking. Revision chính là lịch trình điều hành làm theo; giá bán, dịch vụ, invoice của booking sửa riêng. Lịch sử chào giá xem ở <Link href={leadUrl(r, "quotes")} className="underline">request gốc</Link>.</>
                  ) : bk ? (
                    <>Lịch sử chào giá. Đã có booking — chương trình sửa ở {seesBk ? <Link href={bookingUrl(bk, "quotes")} className="underline">booking {bk.bookingNo}</Link> : <>booking {bk.bookingNo}</>}.</>
                  ) : (
                    "Mỗi lần sửa sau khi đã gửi khách là một bản RV mới; bản đã gửi được khoá để giữ đúng giá đã báo."
                  )}
                  action={canQuote ? (
                    <NewQuoteButton
                      owner={b ? { bookingId: b.id } : { requestId: r.id }}
                      label={b ? (quotes.length === 0 ? "Tạo chương trình" : `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}`) : quotes.length ? `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}` : "Tạo báo giá"}
                    />
                  ) : undefined}
                  empty={b ? (programDoc ? "Itinerary là link ngoài (ở trên)." : "Chưa có revision nào.") : "Chưa có báo giá trong app."}
                />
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
  );

  // Trang booking: đầu trang (header, thanh chuyến đi, bước tiếp theo) nằm ở khung chung bookings/[id]/layout.tsx.
  if (b) return tabs;

  // Hồ sơ request (trước hay sau khi chốt)
  const salesOpts = owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name }] : salesList;
  const canStatus = (!bk || released) && editReq;
  const pillTitle = `Giai đoạn: ${TRIP_STAGE_LABEL[stage]}`;
  const sub = [
    r.pax ? `${paxText(r)} khách` : undefined,
    r.travelDateText ?? (r.travelStart ? fmtDate(r.travelStart) : undefined),
    r.days ? `${r.days} ngày` : undefined,
    r.source,
  ].filter(Boolean) as string[];
  const noteCount = d.internalNotes.filter((n) => n.requestId === r.id && !n.bookingId).length + (activeTab === "follow-up" ? 0 : fus.filter((f) => f.feedback).length);
  // Panel phải (như booking): Internal notes ở mọi tab, Khách & nhu cầu ở các tab ngoài Tổng quan
  const panel: PanelSection[] = [
    { id: "activity", icon: "activity", label: "Internal notes", count: noteCount, tone: "info", node: <TripActivity user={user} r={r} bk={bk} place="panel" hideFollowUps={activeTab === "follow-up"} /> },
    {
      id: "people", icon: "people", label: "Khách & nhu cầu", notOnOverview: true,
      node: (
        <div className="space-y-3 text-sm">
          <h2 className="font-semibold">Khách & nhu cầu</h2>
          <Dl rows={[
            ["Phone", <Contact key="p" kind="phone" value={r.phone} />],
            ["Email", <Contact key="e" kind="email" value={r.email} />],
            ["Quốc tịch", customer?.nationality ?? r.nationality ?? "—"],
            ["Thời gian", [r.travelDateText ?? (r.travelStart ? fmtDate(r.travelStart) : undefined), r.days ? `${r.days} ngày` : undefined].filter(Boolean).join(" · ") || "—"],
            ["Khách", r.pax ? `${paxText(r)} khách` : "—"],
            ["Ref package", reqTour?.name ?? r.refPackage ?? "—"],
            ...(!closedLead ? [["Follow-up tới", (() => {
              const text = r.nextFollowUpAt ? `${fmtDate(r.nextFollowUpAt)}${fuLate! > 0 ? ` · quá hạn ${fuLate} ngày` : ""}` : "Chưa hẹn";
              const cls = !r.nextFollowUpAt ? "text-amber-700" : fuLate! > 0 ? "text-rose-700" : undefined;
              return editReq ? <ReschedulePopover key="f" requestId={r.id} name={r.customerName} value={r.nextFollowUpAt} today={today} className={cls}>{text}</ReschedulePopover> : <span key="f" className={cls}>{text}</span>;
            })()] as [string, React.ReactNode]] : []),
            ["Ghi chú", <span key="n" className="whitespace-pre-line">{r.customerNotes ?? "—"}</span>],
          ]} />
        </div>
      ),
    },
  ];
  return (
    <SidePanelFrame sections={panel} initial={parsePanelPref((await cookies()).get(PANEL_COOKIE)?.value)} requestTab={activeTab}>
      <PageHeader title={r.customerName} crumbs={[canViewRequests(user) ? { href: "/requests", label: "Requests" } : { href: "/bookings", label: "Bookings" }]} bodyTitle />
      <PageBody>
        <AutoRefresh watch={`trip:${r.id}${r.bookingId ? `,${r.bookingId}` : ""}`} />
        <div className="space-y-4 print:hidden">
          {/* Đầu trang: tên · trạng thái (1 Pill, bấm để đổi) · dòng phụ có chọn sales · thao tác */}
          <div className={cn(HEAD_BOX, "flex flex-col gap-x-6 gap-y-3 lg:flex-row lg:items-start lg:justify-between")}>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="text-2xl leading-tight font-semibold tracking-tight">{r.customerName}</h1>
                {!closedLead && editReq && <PriorityStar requestId={r.id} name={r.customerName} on={!!r.priority} className="-ml-2" />}
                {canStatus ? (
                  <StatusDialog
                    r={{ id: r.id, status: r.status, quoteSentAt: r.quoteSentAt, nextFollowUpAt: r.nextFollowUpAt, lostCode: r.lostCode, lostReason: r.lostReason }}
                    today={today}
                    trigger={<button type="button" title={pillTitle} aria-label={`Trạng thái: ${reqPillText} — ${r.status === "LOST" ? "mở lại" : "đổi trạng thái"}`} className={cn(pillCls(reqTone), "cursor-pointer hover:brightness-95")}>{reqPillText} <ChevronDown className="-mr-0.5 size-3 opacity-60" /></button>}
                  />
                ) : (
                  <Pill tone={reqTone} title={pillTitle}>{reqPillText}</Pill>
                )}
                <ChannelTag channel={r.channel} partner={d.customers.find((c) => c.id === r.partnerId)?.name} />
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground tabular-nums">
                {sub.map((x, i) => <span key={i}>{x} ·</span>)}
                {code && <span className="font-mono text-xs" title="Code tour">{code} ·</span>}
                <span>Sales</span>
                {!bk && editReq && can(user, "request.assign") ? (
                  <AssignSalesSelect
                    requestId={r.id}
                    value={r.salesId}
                    options={salesOpts}
                    className={cn("h-7 w-auto max-w-48 rounded-lg px-2 text-sm font-medium shadow-none", r.salesId ? "text-foreground" : "border-dashed border-amber-400 bg-amber-50 text-amber-700")}
                  />
                ) : (
                  <span className={cn("font-medium", r.salesId ? "text-foreground" : "text-amber-700")}>{owner?.name ?? "Chưa chia"}</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 lg:pt-1 max-sm:[&_:is(button,a)]:gap-1 max-sm:[&_:is(button,a)]:px-2">
              <PanelSheetButton count={noteCount} />
              {editReq && <EditRequestDialog r={rCus} canAssign={can(user, "request.assign")} sales={owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name, ...ownerTag }] : salesList} sources={d.settings.requestSources} partners={partnerOptions(d)} tours={await tourOptions()} />}
              {/* Tạo booking: chọn sẵn RV đang xem / khách đồng ý / gửi mới nhất; chưa gửi bản nào → tự nhập giá */}
              {!bk && (stage === "LEAD" || stage === "QUOTE") && editReq && user.role !== "MARKETING" && (
                <ConvertDialog
                  usdRate={d.settings.usdRate}
                  ages={agesOf(d.settings)}
                  // Sửa request / gửi RV mới → hộp thoại điền lại theo số liệu mới
                  key={JSON.stringify([bookable.map((x) => [x.id, x.agreed]), r.customerName, r.travelStart, r.days, r.pax, r.code, r.salesId, rCus.nationality])}
                  r={rCus}
                  partner={partnerOptions(d).find((p) => p.id === r.partnerId)}
                  label="Tạo booking"
                  variant="outline"
                  quotes={bookable}
                  sales={salesList.filter((s) => s.id !== r.salesId)}
                  owner={ownerTag}
                  assignable={r.salesId ? undefined : can(user, "request.assign") ? salesList : [{ id: user.id, name: user.name, tag: user.codeTag, salesCode: user.salesCode }]}
                  today={today}
                />
              )}
              {canMessage && templates.length > 0 && (
                <SendMessageDialog templates={templates} vars={msgVars} stage={stage} phone={r.phone} email={r.email} target={{ requestId: r.id }} />
              )}
            </div>
          </div>

          {/* Request đã có booking: hồ sơ lead, việc tiếp theo ở booking */}
          {bk && (
            <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-l-[3px] bg-card px-4 py-3 ${bkOff ? "border-l-muted-foreground/40" : holding ? "border-l-amber-500" : "border-l-emerald-500"}`}>
              <div className="min-w-0 flex-1 basis-60">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {bkOff ? <>Đã huỷ{bk.cancelledAt && ` · ${fmtDate(bk.cancelledAt)}`}{bk.cancelReason && ` · ${CANCEL_REASON_LABEL[bk.cancelReason]}`}</> : holding ? holdText(bk.holdUntil!, today) : <>Đã chốt · {fmtDate(bk.closedAt)}</>}
                  <InfoTip>Khách, điều hành, thanh toán và sửa chương trình làm ở booking; trang này là hồ sơ lead (vẫn sửa được).</InfoTip>
                </div>
                <div className="font-semibold">Booking <span className="font-mono">{bk.bookingNo}</span></div>
              </div>
              {seesBk && <Button asChild size="sm"><Link href={bookingUrl(bk)}>Mở booking <ArrowRight /></Link></Button>}
            </div>
          )}
          {(() => {
            const items = requestNavItems({
              requestId: r.id,
              showQuotes,
              quotesCount: quotes.length,
              quoteRevision: openRevision(quotes),
              followUpCount: fus.length,
              docsCount: docs.length,
              chatCount,
              chatAlways,
            });
            return (
              <>
                <TripTabs items={items} active={activeTab} />
                <TripSubTabs items={items} active={activeTab} />
              </>
            );
          })()}
        </div>

        <div className={cn("@container min-w-0", !content && "mt-2")}>{content ?? tabs}</div>
        <TripActivity user={user} r={r} bk={bk} place="page" hideFollowUps={activeTab === "follow-up"} />
      </PageBody>
    </SidePanelFrame>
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

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold whitespace-nowrap tabular-nums sm:text-xl 2xl:text-2xl">{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground sm:text-xs">{hint}</div>}
    </div>
  );
}
