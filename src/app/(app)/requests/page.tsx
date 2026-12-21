import { quotesEnabled } from "@/lib/features";
import { tourOptions } from "@/lib/data/tours";
import { notFound } from "next/navigation";
import { leadUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { db, usersMap } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { quoteBadge } from "@/lib/domain/quote";
import { sellingPrice } from "@/lib/domain/finance";
import { canEditRequest } from "@/lib/rbac";
import { noReplyStreak } from "@/lib/domain/follow-up";
import { can, canLinkTrips, canSeeProfit, canSeeRequest, canViewQuotes, canViewRequests, isSalesTeam } from "@/lib/rbac";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/session";
import { NewRequestDialog } from "./new-request-dialog";
import { hasChatChannels } from "@/lib/integrations/leads";
import { RequestsTable, type RequestRow } from "./requests-table";
import { packRows } from "@/lib/pack-rows";

export const metadata = { title: "Requests" };

export default async function RequestsPage() {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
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
  const rows: RequestRow[] = d.requests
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
      href: leadUrl(r),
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
      quoteLabel: qb?.label ?? "",
      quoteTone: qb?.tone ?? "gray",
      quoteId: qb?.quoteId ?? "",
      quoteRev: qMain?.revision ?? 0,
      quoteUsd: qMain && qMain.status !== "DRAFT" ? qMain.pricePerPaxUsd || 0 : 0,
      quoteSentAt: qMain?.sentAt?.slice(0, 10) ?? "",
      quoteViews: qMain?.viewCount ?? 0,
      quoteShared: !!qMain?.shareToken,
      quoteDraftRev: qDraft?.revision ?? 0,
      converted: b && b.status !== "CANCELLED" ? "YES" : "NO",
      bookingId: b?.id ?? "",
      bookingNo: b?.bookingNo ?? "",
      bookingCode: b?.code ?? "",
      bookingCancelled: b?.status === "CANCELLED",
      bookingPrice: b && b.status !== "CANCELLED" && canSeeProfit(user, b) ? sellingPrice(b) : null,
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
        <RequestsTable packed={packRows(rows)} today={today} meId={user.id} salesOptions={salesOptions} sources={d.settings.requestSources} showSales={can(user, "request.view_all")} showQuotes={quotesOn} assignSales={can(user, "request.assign") ? salesOptions : undefined} />
      </PageBody>
    </>
  );
}
