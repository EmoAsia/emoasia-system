import { quotesEnabled } from "@/lib/features";
import { tourOptions } from "@/lib/data/tours";
import { notFound } from "next/navigation";
import { leadUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { db, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO, vnDay } from "@/lib/domain/dates";
import { quoteBadge } from "@/lib/domain/quote";
import { canEditRequest } from "@/lib/rbac";
import { noReplyStreak } from "@/lib/domain/follow-up";
import { can, canLinkTrips, canSeeRequest, canViewQuotes, canViewRequests, isSalesTeam } from "@/lib/rbac";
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
import { isOpenRequest as OPEN, REQUEST_BOARD_COLUMNS } from "@/lib/domain/request-list";
import { packRows } from "@/lib/pack-rows";

export const metadata = { title: "Requests" };

const VIEWS = ["list", "board"] as const;

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ view?: string; s?: string }> }) {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
  const sp = await searchParams;
  const view = pickView(sp.view, VIEWS);
  const today = todayISO();
  const users = await usersMap();
  const d = await db();
  const quotesOn = quotesEnabled(d.settings);
  const fuCount = new Map<string, number>();
  const fusOf = new Map<string, typeof d.followUps>();
  for (const f of d.followUps) fusOf.set(f.requestId, [...(fusOf.get(f.requestId) ?? []), f]);
  const fuLast = new Map<string, string>();
  for (const f of d.followUps) {
    fuCount.set(f.requestId, (fuCount.get(f.requestId) ?? 0) + 1);
    if (f.date > (fuLast.get(f.requestId) ?? "")) fuLast.set(f.requestId, f.date);
  }
  const quotesOf = new Map<string, typeof d.quotes>();
  for (const q of d.quotes) if (q.requestId) quotesOf.set(q.requestId, [...(quotesOf.get(q.requestId) ?? []), q]);

  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  const rows: Omit<RequestRow, "href">[] = d.requests
    .filter((r) => canSeeRequest(user, r))
    .map((r) => {
      const b = r.bookingId ? bookingById.get(r.bookingId) : undefined;
      const qs = quotesOn && canViewQuotes(user, r, b) ? quotesOf.get(r.id) ?? [] : [];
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
      pax: r.pax ?? null,
      days: r.days ?? null,
      route: r.customerNotes ?? "",
      source: r.source ?? "",
      adId: r.adId ?? "",
      status: r.status,
      nextFollowUpAt: r.nextFollowUpAt ?? "",
      followUps: fuCount.get(r.id) ?? 0,
      lastFollowUpAt: fuLast.get(r.id) ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      quoteState: qb?.state ?? "NONE",
      quoteId: qb?.quoteId ?? "",
      quoteRev: qMain?.revision ?? 0,
      quoteUsd: qMain && qMain.status !== "DRAFT" ? qMain.pricePerPaxUsd || 0 : 0,
      quoteSentAt: qMain?.sentAt ? vnDay(qMain.sentAt) : "",
      quoteViews: qMain?.viewCount ?? 0,
      quoteShared: !!qMain?.shareToken,
      quoteDraftRev: qDraft?.revision ?? 0,
      converted: b && b.status !== "CANCELLED" ? "YES" : "NO",
      bookingId: b?.id ?? "",
      bookingNo: b?.bookingNo ?? "",
      bookingCode: b?.code ?? "",
      bookingCancelled: b?.status === "CANCELLED",
      canFollowUp: !["WON", "LOST"].includes(r.status) && canEditRequest(user, r),
      canAssign: !r.bookingId && can(user, "request.assign") && canEditRequest(user, r),
      noReplyStreak: noReplyStreak(fusOf.get(r.id) ?? []),
    };
    });

  const salesOptions = d.users.filter(isSalesTeam).map((u) => ({ value: u.id, label: u.name }));

  return (
    <>
      <PageHeader
        title="Requests"
        actions={
          <>
          <ViewSwitch path="/requests" views={VIEWS} value={view} />
          {canLinkTrips(user) && (
            <Button asChild size="sm" variant="outline"><Link href="/requests/link"><Link2 /> Nối booking</Link></Button>
          )}
          {can(user, "request.create") ? (
            <NewRequestDialog
              hasChat={await hasChatChannels()}
              canAssign={can(user, "request.assign")}
              sales={d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }))}
              me={{ id: user.id, tag: user.codeTag, salesCode: user.salesCode }}
              sources={d.settings.requestSources}
              today={today}
              tours={await tourOptions()}
            />
          ) : null}
          </>
        }
      />
      <PageBody>
        {view === "board" ? <BoardView user={user} rows={rows} today={today} s={sp.s ?? ""} salesOptions={salesOptions} /> : (
        <RequestsTable packed={packRows(rows)} today={today} meId={user.id} salesOptions={salesOptions} sources={d.settings.requestSources} showSales={can(user, "request.view_all")} showQuotes={quotesOn} assignSales={can(user, "request.assign") ? salesOptions : undefined} />
        )}
      </PageBody>
    </>
  );
}

/** View Board: chỉ gửi các thẻ đầu mỗi cột + số đếm cả cột (cột Mới có thể vài nghìn thẻ) */
async function BoardView({ user, rows, today, s, salesOptions }: { user: User; rows: Omit<RequestRow, "href">[]; today: string; s: string; salesOptions: { value: string; label: string }[] }) {
  const d = await db();
  const showSales = can(user, "request.view_all");
  const mine = showSales && s ? rows.filter((r) => (s === "none" ? !r.salesId : r.salesId === s)) : rows;
  const due = (r: (typeof rows)[number]) => OPEN(r) && !!r.nextFollowUpAt && r.nextFollowUpAt <= today;
  const rank = (r: (typeof rows)[number]) => `${due(r) ? 0 : 1}${r.nextFollowUpAt || "9"}${r.receivedAt}`;
  const { cols, totals } = boardCols(
    mine,
    REQUEST_BOARD_COLUMNS,
    (r) => (r.status === "LOST" ? null : r.status),
    // Đã chốt: mới nhất trước; còn mở: follow-up đến hạn trước
    (a, b, col) => (col === "WON" ? b.receivedAt.localeCompare(a.receivedAt) : rank(a).localeCompare(rank(b))),
  );
  const lost = mine.filter((r) => r.status === "LOST").length;
  const quotesOf = new Map<string, typeof d.quotes>();
  for (const q of d.quotes) if (q.requestId) quotesOf.set(q.requestId, [...(quotesOf.get(q.requestId) ?? []), q]);
  const card = (r: (typeof rows)[number]): RequestCardData => {
    const quote = r.quoteState !== "NONE" ? quoteBadge(quotesOf.get(r.id) ?? []) : null;
    const open = OPEN(r);
    return {
      id: r.id,
      // Đang báo giá: mở thẳng Itinerary & Pricing
      href: leadUrl(r, open && quote ? "quotes" : undefined),
      name: r.customerName,
      code: r.bookingNo || r.code || undefined,
      when: r.travel ? (r.travelIsDate ? fmtDate(r.travel) : r.travel) : undefined,
      pax: r.pax ?? undefined,
      who: showSales ? r.salesName : undefined,
      whoMissing: !r.salesId,
      quote,
      flags: due(r) ? [{ icon: "fu", text: r.nextFollowUpAt < today ? "FU quá hạn" : "FU hôm nay", tone: r.nextFollowUpAt < today ? "red" : "amber" }] : [],
      // canFollowUp = còn mở + người xem sửa được request
      drag: r.canFollowUp && !r.bookingId && user.role !== "MARKETING" ? { status: r.status, fu: r.nextFollowUpAt || undefined } : undefined,
    };
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {showSales && <ParamFilter param="s" label="Lọc theo sales" all="Tất cả sales" none="Chưa chia" options={salesOptions} value={s} />}
        {lost > 0 && <Link href="/requests?tab=lost" className="hover:underline">{lost} request không chốt</Link>}
        <InfoTip>Kéo thẻ sang cột khác để đổi trạng thái; thả vào Đã chốt để tạo booking.</InfoTip>
      </div>
      <RequestsBoard cols={mapCols(cols, card)} totals={totals} listQuery={!showSales || !s ? "" : s === "none" ? "&quick=unassigned" : `&f.salesId=${encodeURIComponent(s)}`} />
    </>
  );
}
