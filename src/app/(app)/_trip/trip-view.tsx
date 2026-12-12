import { quotesEnabled } from "@/lib/features";
import { InfoTip } from "@/components/info-tip";
import { tourOptions, toursData } from "@/lib/data/tours";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight, Calculator, CircleCheck, CircleDollarSign, Eye, FileText, PhoneCall, UserRound,
} from "lucide-react";
import { NotesAutoRefresh } from "@/components/internal-notes-client";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { CopyLinkButton } from "@/components/copy-link-button";
import { messageVars } from "@/lib/domain/message";
import { markTripRead } from "@/lib/data/notifications";
import { PageBody, PageHeader } from "@/components/page-header";
import { CustomerKindBadge, FollowUpAlert, RequestStatusBadge, ServiceStatusBadge, ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { computeView, db } from "@/lib/data/repo";
import { addDays, diffDays, fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { scheduleStatus } from "@/lib/domain/schedule";
import { nextStep, tripStage } from "@/lib/domain/trip";
import { money, pct } from "@/lib/format";
import {
  can, canLinkChat, canViewChat, canEditBookingSales, canEditQuotes, canEditRequest, canRecordPayment, canSeeProfit, canSeeTrip, canViewQuotes,
  isSalesTeam,
} from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { FollowUpEntryActions, FollowUpForm } from "@/components/follow-up-form";
import { FOLLOW_UP_CHANNEL_LABEL, canEditFollowUpEntry, noReplyStreak } from "@/lib/domain/follow-up";
import { AddDocumentForm, AssignSalesSelect, ChangeCustomerDialog, ConvertDialog, EditRequestDialog, StatusDialog } from "../requests/[id]/request-actions";
import { QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { quoteForBooking } from "@/lib/quote-booking";
import { NewQuoteButton } from "./new-quote-button";
import { docsCard } from "./docs-card";
import { TripBar } from "@/components/trip-bar";
import { bookingPhaseQuotes, bookingUrl, leadQuoteUrl, leadUrl, quoteUrl, requestNavItems } from "@/lib/trip-nav";
import { renderTemplate } from "@/lib/domain/message";
import { customerKind, customerKindOf } from "@/lib/domain/customer";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { hasChatChannels } from "@/lib/integrations/leads";
import { adInfoMap, adLabel } from "@/lib/integrations/ads";
import { ChatSection } from "./chat-section";
import { TripActivity } from "./activity";
import { PaymentsPanel } from "./payments-panel";
import { CostsPanel } from "./costs-panel";
import { bookingAttention, itineraryDays } from "@/lib/domain/booking-attention";
import { guideAdvances } from "@/lib/domain/finance/txn";

const dayFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "2-digit", month: "2-digit" });
const shortFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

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
  const dues = b ? scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), view!.finance.paid, today) : [];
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
  // Tổng quan booking: việc cần xử lý + lịch trình
  const bkServices = b ? d.services.filter((x) => x.bookingId === b.id) : [];
  const programQuote = b ? ([...quotes].reverse().find((x) => x.status !== "DRAFT") ?? acceptedQuote) : undefined;
  const attention = b && view && activeTab === "overview" ? bookingAttention({
    booking: b,
    services: bkServices,
    travellers: d.travellers.filter((x) => x.bookingId === b.id),
    flights: d.flights.filter((x) => x.bookingId === b.id),
    dues,
    paid: view.finance.paid,
    receivable: view.finance.receivable,
    paidBySvc: d.supplierPayments.reduce((m, p) => m.set(p.opsServiceId, (m.get(p.opsServiceId) ?? 0) + p.amount), new Map<string, number>()),
    guideHeld: guideAdvances(d.finTxns).filter((g) => g.bookingId === b.id).reduce((t, g) => t + Math.max(0, g.outstanding), 0),
    today,
  }) : undefined;
  const itinerary = b && activeTab === "overview" ? itineraryDays({
    startDate: b.startDate,
    endDate: b.endDate,
    days: programQuote ? d.quoteDays.filter((x) => x.quoteId === programQuote.id) : [],
    services: bkServices,
  }) : undefined;
  const bkFlights = b ? d.flights.filter((x) => x.bookingId === b.id) : [];
  const flightText = (dir: "ARRIVAL" | "DEPARTURE") => {
    const f = bkFlights.filter((x) => x.direction === dir).sort((a, c) => (a.depDate < c.depDate ? -1 : 1))[dir === "ARRIVAL" ? 0 : bkFlights.filter((x) => x.direction === dir).length - 1];
    return f ? `${f.flightNo} · ${f.depAirport}→${f.arrAirport} · ${fmtDate(dir === "ARRIVAL" ? f.arrDate : f.depDate)} ${dir === "ARRIVAL" ? f.arrTime : f.depTime}` : undefined;
  };
  const closedLead = r.status === "LOST" || !!bk;
  const code = b?.code ?? r.code ?? undefined;

  // Mục đang mở do địa chỉ quyết định (thanh chuyến đi)
  const tabs = (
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
              {b && attention && (
              <Card className="gap-3">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    Cần xử lý
                    {attention.length > 0 && <ToneBadge t={attention.some((x) => x.tone === "red") ? "red" : "amber"}>{attention.length}</ToneBadge>}
                    <InfoTip>Việc còn tồn của mọi người trong booking: tiền khách, trả NCC, dịch vụ chưa xác nhận, danh sách khách, giấy tờ, phòng. Bấm từng dòng để mở nơi xử lý. Trước khi gửi điều hành, các mục bàn giao nằm ở dải “Tiếp theo”.</InfoTip>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {attention.length === 0 ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="size-4 text-emerald-600" /> Không có việc tồn.</p>
                  ) : (
                    <ul className="-mx-2 grid gap-x-4 gap-y-0.5 lg:grid-cols-2">
                      {attention.map((x) => (
                        <li key={x.key}>
                          <Link href={x.section === "ops" && b.opsStatus === "NOT_SENT" ? bookingUrl(b, "services") : bookingUrl(b, x.section)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", x.tone === "red" ? "bg-rose-500" : "bg-amber-500")} />
                            <span className={cn("min-w-0 flex-1", x.tone === "red" && "text-rose-700 dark:text-rose-300")}>{x.text}</span>
                            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
              )}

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
                      ["Chuyến bay đến", flightText("ARRIVAL") ?? <span className="text-muted-foreground">Chưa có</span>],
                      ["Chuyến bay về", flightText("DEPARTURE") ?? <span className="text-muted-foreground">Chưa có</span>],
                      ...(b.dietary ? [["Ăn uống", b.dietary] as [string, React.ReactNode]] : []),
                      ...(b.otherNotes ? [["Lưu ý", b.otherNotes] as [string, React.ReactNode]] : []),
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

              {b && itinerary && (
                <Card className="gap-3">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      Lịch trình
                      {programQuote && <Link href={quoteUrl(r, programQuote.revision)} className="font-mono text-xs font-normal text-muted-foreground hover:underline">RV{programQuote.revision}</Link>}
                      <InfoTip>Tiêu đề từng ngày lấy từ chương trình mới nhất; khách sạn nghỉ đêm lấy từ dịch vụ đã đặt.</InfoTip>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-0">
                    <ol className="divide-y text-sm">
                      {itinerary.map((x) => (
                        <li key={x.dayNo} className={cn("grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-6 py-2 sm:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,18rem)]", x.date === today && "bg-primary/5")}>
                          <span className="whitespace-nowrap tabular-nums">
                            <b className={cn(x.date === today && "text-primary")}>N{x.dayNo}</b> <span className="text-xs text-muted-foreground">{x.date === today ? "Hôm nay" : dayFmt.format(new Date(`${x.date}T00:00:00+07:00`))}</span>
                          </span>
                          {x.title && <span>{x.title}</span>}
                          <span className="text-muted-foreground max-sm:col-start-2 sm:col-start-3">
                            {x.hotels.length ? x.hotels.map((h) => (
                              <span key={h.id} className="mr-2 inline-flex items-center gap-1">
                                <span className="text-foreground">{h.supplierName ?? h.description}</span>
                                {h.status !== "BOOKED" && <ServiceStatusBadge s={h.status} />}
                              </span>
                            )) : x.overnight ?? (x.dayNo < itinerary.length ? "—" : "")}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </CardContent>
                </Card>
              )}

              {b && docsCard({ docs, title: "Tài liệu", description: "Link file trên Drive (invoice, chương trình đã chốt…)", form: editBk ? <AddDocumentForm bookingId={b.id} /> : null, id: "docs" })}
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
  );

  // Trang booking: đầu trang (header, thanh chuyến đi, bước tiếp theo) nằm ở khung chung bookings/[id]/layout.tsx.
  // Cột Hoạt động chỉ ở Tổng quan; các mục khác mở ngăn Hoạt động từ đầu trang.
  if (b) {
    if (activeTab !== "overview") return tabs;
    return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        {tabs}
        <TripActivity user={user} r={r} b={b} />
      </div>
    );
  }

  // Hồ sơ request (trước hay sau khi chốt)
  return (
    <>
      <PageHeader
        title={r.customerName}
        crumbs={[{ href: "/requests", label: "Requests" }]}
        actions={
          <>
            {canMessage && templates.length > 0 && (
              <SendMessageDialog templates={templates} vars={msgVars} stage={stage} phone={r.phone} email={r.email} target={{ requestId: r.id }} />
            )}
            {/* Điện thoại: nút phụ gọn (padding nhỏ) nhưng vẫn giữ chữ — icon trơn khó đoán */}
            <span className="contents max-sm:[&_:is(button,a)]:gap-1 max-sm:[&_:is(button,a)]:px-2">
            {!bk && editReq && r.status !== "LOST" && <StatusDialog id={r.id} status={r.status} />}
            {editReq && <EditRequestDialog r={rCus} canAssign={can(user, "request.assign")} sales={owner && !salesList.some((x) => x.id === owner.id) ? [...salesList, { id: owner.id, name: owner.name, ...ownerTag }] : salesList} sources={d.settings.requestSources} tours={await tourOptions()} />}
            </span>
          </>
        }
      />
      <PageBody>
        <NotesAutoRefresh />
        {/* Đầu trang: ai · khi nào · giai đoạn · bước tiếp theo · mục */}
        <TripBar
            bookingNo={bk?.bookingNo}
            code={code}
            customerName={r.customerName}
            startDate={r.travelStart}
            pax={r.pax}
            people={users.get(r.salesId ?? "")?.name ? `Sales: ${users.get(r.salesId ?? "")!.name}` : ""}
            active={activeTab}
            stage={bk ? undefined : stage}
            link={bk ? { href: bookingUrl(bk), label: `Booking ${bk.bookingNo}` } : undefined}
            items={requestNavItems({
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
                <RequestStatusBadge s={r.status} />
                {!closedLead && <FollowUpAlert date={r.nextFollowUpAt} today={today} />}
              </>
            }
          >
            {/* Request đã chốt: hồ sơ lead, việc tiếp theo ở booking */}
            {bk && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/40 px-3 py-2">
                <p className="min-w-0 flex-1 basis-64 text-sm">
                  Đã chốt thành booking <b className="font-mono">{bk.bookingNo}</b> ngày {fmtDate(bk.closedAt)}. Khách, điều hành, thanh toán và sửa chương trình làm ở booking; trang này là hồ sơ lead (vẫn sửa được).
                </p>
                <Button asChild size="sm"><Link href={bookingUrl(bk)}>Mở booking <ArrowRight /></Link></Button>
              </div>
            )}
            {/* Bước tiếp theo: một dải mảnh ngay trên hàng mục */}
            {!bk && step.kind !== "none" && (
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
                </div>
              </div>
            )}
          </TripBar>

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          {tabs}
          <TripActivity user={user} r={r} bk={bk} hideFollowUps={activeTab === "follow-up"} />
        </div>
      </PageBody>
    </>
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
