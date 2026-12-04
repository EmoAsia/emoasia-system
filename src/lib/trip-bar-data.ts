import "server-only";
import type { ComponentProps } from "react";
import type { TripBar } from "@/components/trip-bar";
import { db, usersMap } from "@/lib/data/repo";
import type { Booking, User } from "@/lib/domain/types";
import { quotesEnabled, settlementEnabled } from "@/lib/features";
import { canPrepareSettlement, canSeeProfit, canViewChat, canViewQuotes } from "@/lib/rbac";
import { chatCountForRequest } from "@/lib/integrations/chat";
import { tripNavItems, type TripNavKey } from "@/lib/trip-nav";
import { bookingStage } from "@/lib/domain/trip";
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
      canSettle: settlementEnabled(d.settings) && (canSeeProfit(user, b) || canPrepareSettlement(user)),
      chatCount: r && canViewChat(user, r, b) ? await chatCountForRequest(r.id) : 0,
    }),
  };
}

/** Href trang tổng quan của chuyến đi chứa booking */
export const tripHomeHref = (b: Pick<Booking, "id">) => `/bookings/${b.id}`;
