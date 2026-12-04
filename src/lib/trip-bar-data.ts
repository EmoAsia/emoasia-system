import "server-only";
import type { ComponentProps } from "react";
import type { TripBar } from "@/components/trip-bar";
import { db, usersMap } from "@/lib/data/repo";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { quotesEnabled, settlementEnabled } from "@/lib/features";
import { canPrepareSettlement, canSeeProfit, canViewChat, canViewQuotes } from "@/lib/rbac";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { tripNavItems, type TripNavKey } from "@/lib/trip-nav";
import { bookingStage, tripStage } from "@/lib/domain/trip";
import { todayISO } from "@/lib/domain/dates";

/** Dữ liệu cho TripBar trên các trang con của booking */
export async function tripBarProps(user: User, b: Booking, active: TripNavKey): Promise<Omit<ComponentProps<typeof TripBar>, "badges">> {
  const d = await db();
  const users = await usersMap();
  const r = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  const docs = d.documents.filter((x) => x.bookingId === b.id || (r && x.requestId === r.id)).length;
  const sales = users.get(b.salesId)?.name;
  const owner = b.opsOwnerId ? users.get(b.opsOwnerId)?.name : undefined;
  return {
    code: b.code,
    customerName: b.customerName,
    startDate: b.startDate,
    endDate: b.endDate,
    pax: b.adults + b.children,
    people: [sales && `Sales: ${sales}`, owner && `Điều hành: ${owner}`].filter(Boolean).join(" · "),
    active,
    stage: bookingStage(b, todayISO()),
    items: tripNavItems({
      requestId: r?.id,
      bookingId: b.id,
      sentToOps: b.opsStatus !== "NOT_SENT",
      showQuotes: !!r && quotesEnabled(d.settings) && canViewQuotes(user, r, b),
      quotesCount: r ? d.quotes.filter((q) => q.requestId === r.id).length : 0,
      followUpCount: r ? d.followUps.filter((f) => f.requestId === r.id).length : 0,
      docsCount: docs,
      travellersCount: d.travellers.filter((t) => t.bookingId === b.id).length,
      servicesCount: d.services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED").length,
      canSettle: settlementEnabled(d.settings) && (canSeeProfit(user, b) || canPrepareSettlement(user)),
      chatCount: r && canViewChat(user, r, b) ? await chatCountForRequest(r.id) : 0,
    }),
  };
}

/** Dữ liệu cho TripBar của request chưa chốt (vd. trang soạn báo giá); đã chốt → dùng tripBarProps */
export async function requestTripBarProps(user: User, r: Lead, active: TripNavKey): Promise<Omit<ComponentProps<typeof TripBar>, "badges">> {
  const d = await db();
  const users = await usersMap();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (b) return tripBarProps(user, b, active);
  const sales = users.get(r.salesId ?? "")?.name;
  return {
    code: r.code ?? undefined,
    customerName: r.customerName,
    startDate: r.travelStart,
    pax: r.pax ?? undefined,
    people: sales ? `Sales: ${sales}` : "",
    active,
    stage: tripStage(r, undefined, todayISO()),
    items: tripNavItems({
      requestId: r.id,
      showQuotes: quotesEnabled(d.settings) && canViewQuotes(user, r, undefined),
      quotesCount: d.quotes.filter((q) => q.requestId === r.id).length,
      followUpCount: d.followUps.filter((f) => f.requestId === r.id).length,
      docsCount: d.documents.filter((x) => x.requestId === r.id).length,
      chatCount: canViewChat(user, r, undefined) ? await chatCountForRequest(r.id) : 0,
    }),
  };
}

/** Href trang tổng quan của chuyến đi chứa booking */
export const tripHomeHref = (b: Pick<Booking, "id">) => `/bookings/${b.id}`;
