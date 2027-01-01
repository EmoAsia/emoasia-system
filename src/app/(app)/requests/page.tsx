import { partnerOptions } from "@/lib/data/customers";
import { holdLate, holdText, isHolding } from "@/lib/domain/booking-state";
import { quotesEnabled } from "@/lib/features";
import { tourNames, tourOptions } from "@/lib/data/tours";
import { notFound } from "next/navigation";
import { leadUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { db, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO, vnDay } from "@/lib/domain/dates";
import { quoteBadge } from "@/lib/domain/quote";
import { canEditRequest } from "@/lib/rbac";
import { noReplyStreak } from "@/lib/domain/follow-up";
import { can, canLinkTrips, canMessageCustomer, canSeeRequest, canViewQuotes, canViewRequests, canViewTours, isSalesTeam, chatLeadScope } from "@/lib/rbac";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/session";
import { NewRequestDialog } from "./new-request-dialog";
import { hasChatChannels } from "@/lib/integrations/leads";
import { RequestsTable, type RequestRow } from "./requests-table";
import { RequestsBoard, type RequestCardData } from "./requests-board";
import { ParamFilter } from "@/components/param-filter";
import { ViewSwitch } from "@/components/view-switch";
import { boardCols, mapCols, pickView } from "@/lib/list-view";
import type { User } from "@/lib/domain/types";
import { InfoTip } from "@/components/info-tip";
import { DUE_GROUPS, dueGroup, dueOrder, isOpenRequest as OPEN, nextAction, REQUEST_BOARD_COLUMNS } from "@/lib/domain/request-list";
import { channelFilterOptions, channelFilterValues, type Partner } from "@/lib/domain/channel";
import { paxText } from "@/lib/domain/pax-range";
import { rowsOf } from "@/lib/data/core-cache";
import { packRows } from "@/lib/pack-rows";

export const metadata = { title: "Requests" };

const VIEWS = ["list", "board"] as const;

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ view?: string; s?: string; c?: string }> }) {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
  const sp = await searchParams;
  const view = pickView(sp.view, VIEWS);
  const today = todayISO();
  const users = await usersMap();
  const d = await db();
  // Marketing không xem báo giá: ẩn hẳn cột + bộ lọc thay vì để trống / báo "chưa có báo giá"
  const showQuotes = quotesEnabled(d.settings) && user.role !== "MARKETING";

  const partners = partnerOptions(d), partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const tours = d.requests.some((r) => r.tourProductId) ? await tourNames() : new Map<string, string>();
  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  const rows: Omit<RequestRow, "href">[] = d.requests
    .filter((r) => canSeeRequest(user, r))
    .map((r) => {
      const b = r.bookingId ? bookingById.get(r.bookingId) : undefined;
      const seeQuotes = showQuotes && canViewQuotes(user, r, b);
      const qs = seeQuotes ? rowsOf(d.quotes, "requestId", r.id) : [];
      const fus = rowsOf(d.followUps, "requestId", r.id);
      const qb = qs.length ? quoteBadge(qs) : null;
      // Bản đã gửi mới nhất (giá / khách mở link) + bản nháp mới hơn (nếu có)
      const live = qs.filter((q) => q.status !== "DECLINED").sort((a, c) => c.revision - a.revision);
      const qMain = live.find((q) => q.status === "ACCEPTED" || q.customerConfirmedAt) ?? live.find((q) => q.status === "SENT") ?? live[0];
      const qDraft = qMain && qMain.status !== "DRAFT" ? live.find((q) => q.status === "DRAFT" && q.revision > qMain.revision) : undefined;
      return {
      id: r.id,
      code: r.code ?? "",
      customerName: r.customerName,
      salesId: r.salesId ?? "",
      salesName: users.get(r.salesId ?? "")?.name ?? "Chưa chia",
      receivedAt: r.receivedAt,
      travel: r.travelStart ?? r.travelDateText ?? "",
      travelIsDate: !!r.travelStart,
      travelText: r.travelDateText ?? "",
      pax: r.pax ?? null,
      paxMax: r.paxMax ?? null,
      days: r.days ?? null,
      route: r.customerNotes ?? "",
      tourId: r.tourProductId ?? "",
      tour: tours.get(r.tourProductId ?? "") ?? "",
      refPackage: r.refPackage?.trim() ?? "",
      source: r.source ?? "",
      channel: r.channel ?? "B2C",
      partnerId: r.partnerId ?? "",
      partner: partnerName.get(r.partnerId ?? "") ?? "",
      adId: r.adId ?? "",
      status: r.status,
      nextFollowUpAt: r.nextFollowUpAt ?? "",
      followUps: fus.length,
      lastFollowUpAt: fus.at(-1)?.date ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      quoteState: seeQuotes ? qb?.state ?? "NONE" : "HIDDEN",
      quoteId: qb?.quoteId ?? "",
      quoteRev: qMain?.revision ?? 0,
      quoteUsd: qMain && qMain.status !== "DRAFT" ? qMain.pricePerPaxUsd || 0 : 0,
      quoteSentAt: qMain?.sentAt ? vnDay(qMain.sentAt) : r.quoteSentAt ?? "",
      quoteViews: qMain?.viewCount ?? 0,
      quoteShared: !!qMain?.shareToken,
      quoteDraftRev: qDraft?.revision ?? 0,
      priority: !!r.priority,
      lostCode: r.lostCode ?? "",
      lostReason: r.lostReason ?? "",
      lostAt: r.lostAt ?? "",
      bookingId: b?.id ?? "",
      bookingNo: b?.bookingNo ?? "",
      bookingCode: b?.code ?? "",
      bookingCancelled: b?.status === "CANCELLED",
      holdUntil: b && isHolding(b) ? b.holdUntil! : "",
      canFollowUp: !["WON", "LOST"].includes(r.status) && canEditRequest(user, r),
      canAssign: !r.bookingId && can(user, "request.assign") && canEditRequest(user, r),
      noReplyStreak: noReplyStreak(fus),
    };
    });

  const salesOptions = d.users.filter(isSalesTeam).map((u) => ({ value: u.id, label: u.name }));
  const viewSwitch = <ViewSwitch path="/requests" views={VIEWS} value={view} />;
  const unlinked = canLinkTrips(user) ? d.bookings.filter((b) => !b.requestId && b.status !== "CANCELLED").length : 0;

  return (
    <>
      <PageHeader
        title="Requests"
        actions={
          <>
          {unlinked > 0 && (
            <Button asChild size="sm" variant="outline"><Link href="/requests/link"><Link2 /> <span className="max-sm:sr-only">Nối booking</span> <span className="tabular-nums">{unlinked}</span></Link></Button>
          )}
          {can(user, "request.create") ? (
            <NewRequestDialog
              hasChat={!!chatLeadScope(user) && (await hasChatChannels())}
              canAssign={can(user, "request.assign")}
              sales={d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }))}
              me={{ id: user.id, tag: user.codeTag, salesCode: user.salesCode }}
              sources={d.settings.requestSources}
              partners={partners}
              today={today}
              tours={await tourOptions()}
            />
          ) : null}
          </>
        }
      />
      <PageBody>
        {view === "board" ? <BoardView viewSwitch={viewSwitch} user={user} rows={rows} today={today} s={sp.s ?? ""} c={sp.c ?? ""} partners={partners} salesOptions={salesOptions} /> : (
        <RequestsTable viewSwitch={viewSwitch} packed={packRows(rows)} today={today} meId={user.id} salesOptions={salesOptions} sources={d.settings.requestSources} partners={partners} showSales={can(user, "request.view_all")} showAds={user.role === "MARKETING"} showQuotes={showQuotes} linkTours={canViewTours(user)} canMessage={canMessageCustomer(user)} assignSales={can(user, "request.assign") ? salesOptions : undefined} />
        )}
      </PageBody>
    </>
  );
}

/** View Board: chỉ gửi các thẻ đầu mỗi cột + số đếm cả cột (cột Mới có thể vài nghìn thẻ) */
async function BoardView({ user, rows, today, s, c, partners, salesOptions, viewSwitch }: { viewSwitch: React.ReactNode; user: User; rows: Omit<RequestRow, "href">[]; today: string; s: string; c: string; partners: Partner[]; salesOptions: { value: string; label: string }[] }) {
  const d = await db();
  const showSales = can(user, "request.view_all");
  const mine = rows.filter((r) => (!showSales || !s || (s === "none" ? !r.salesId : r.salesId === s)) && (!c || channelFilterValues(r.channel, r.partnerId).includes(c)));
  // Cùng cách xếp + cảnh báo với List: quá hạn → hôm nay → chưa hẹn → sắp tới
  const rank = (r: (typeof rows)[number]) => { const g = dueGroup(r, today); return `${g ? DUE_GROUPS.indexOf(g) : 9}${dueOrder(r)}`; };
  const { cols, totals } = boardCols(
    mine,
    REQUEST_BOARD_COLUMNS,
    (r) => (r.status === "LOST" ? null : r.status),
    // Đã chốt: mới nhất trước; còn mở: follow-up đến hạn trước
    (a, b, col) => (col === "WON" ? b.receivedAt.localeCompare(a.receivedAt) : rank(a).localeCompare(rank(b))),
  );
  const lost = mine.filter((r) => r.status === "LOST").length;
  const card = (r: (typeof rows)[number]): RequestCardData => {
    const quote = r.quoteState !== "NONE" && r.quoteState !== "HIDDEN" ? quoteBadge(rowsOf(d.quotes, "requestId", r.id)) : null;
    const act = nextAction(r, today);
    const open = OPEN(r);
    return {
      id: r.id,
      // Đang báo giá: mở thẳng Itinerary & Pricing
      href: leadUrl(r, open && quote ? "quotes" : undefined),
      name: r.customerName,
      code: r.bookingNo || r.code || undefined,
      when: r.travel ? (r.travelIsDate ? fmtDate(r.travel) : r.travel) : undefined,
      pax: paxText(r) || undefined,
      star: r.priority,
      who: showSales ? r.salesName : undefined,
      whoMissing: !r.salesId,
      quote,
      flags: [
        ...(r.holdUntil ? [{ icon: "warn" as const, text: holdText(r.holdUntil, today), tone: holdLate(r.holdUntil, today) ? "red" as const : "amber" as const }] : []),
        ...(act?.tone && !r.holdUntil ? [{ icon: "fu" as const, text: `${act.label} · ${act.due}`, tone: act.tone }] : []),
      ],
      // canFollowUp = còn mở + người xem sửa được request
      drag: r.canFollowUp && !r.bookingId && user.role !== "MARKETING" ? { status: r.status } : undefined,
    };
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {showSales && <ParamFilter param="s" label="Lọc theo sales" all="Tất cả sales" none="Chưa chia" options={salesOptions} value={s} />}
        <ParamFilter param="c" label="Lọc theo kênh bán" all="Tất cả kênh" options={channelFilterOptions(partners)} value={c} />
      </div>
      {/* Nút kiểu xem cùng chỗ với List: hàng ngay trên nội dung */}
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {viewSwitch}
        {lost > 0 && <Link href="/requests?tab=lost" className="hover:underline">{lost} request không chốt</Link>}
        <InfoTip>Kéo thẻ sang cột khác để đổi trạng thái; thả vào Đã chốt để tạo booking.</InfoTip>
      </div>
      <RequestsBoard cols={mapCols(cols, card)} totals={totals} listQuery={`${!showSales || !s ? "" : s === "none" ? "&quick=unassigned" : `&f.salesId=${encodeURIComponent(s)}`}${c ? `&f.channel=${encodeURIComponent(c)}` : ""}`} />
    </>
  );
}
