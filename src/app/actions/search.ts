"use server";

import { db } from "@/lib/data/repo";
import { bookingUrl, leadUrl } from "@/lib/trip-nav";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, tripStage } from "@/lib/domain/trip";
import { customerOption, visibleCustomerIds } from "@/lib/data/customers";
import { customerHistory } from "@/lib/domain/customer";
import { canSeeBooking, canSeeTrip, canViewCustomers } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export interface SearchItem {
  id: string;
  href: string;
  title: string;
  sub: string;
  /** Chuỗi để tìm (tên, code, SĐT, email) */
  hay: string;
}

/** Chỉ mục tìm nhanh (Ctrl+K): chuyến đi + khách hàng mà người dùng được xem */
export async function searchIndex(): Promise<{ trips: SearchItem[]; customers: SearchItem[] }> {
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  const trips: SearchItem[] = [];
  for (const r of d.requests) {
    const b = r.bookingId ? bookingById.get(r.bookingId) : undefined;
    if (!canSeeTrip(user, r, b)) continue;
    const start = b?.startDate ?? r.travelStart;
    trips.push({
      id: r.id,
      // Thấy request chưa đủ để mở booking (Marketing, sales của request nhưng không ở booking) → về hồ sơ request
      href: b && canSeeBooking(user, b) ? bookingUrl(b) : leadUrl(r),
      title: b?.customerName ?? r.customerName,
      sub: [b?.bookingNo, b?.code ?? r.code, TRIP_STAGE_LABEL[tripStage(r, b, today)], start && fmtDate(start)].filter(Boolean).join(" · "),
      hay: [r.customerName, r.code, b?.bookingNo, b?.code, r.phone, r.email, b?.phone, b?.email].filter(Boolean).join(" "),
    });
  }
  for (const b of d.bookings) {
    if (b.requestId && d.requests.some((r) => r.id === b.requestId)) continue;
    if (!canSeeTrip(user, undefined, b)) continue;
    trips.push({ id: b.id, href: bookingUrl(b), title: b.customerName, sub: `${b.bookingNo} · ${b.code} · ${fmtDate(b.startDate)}`, hay: [b.customerName, b.bookingNo, b.code, b.phone, b.email].filter(Boolean).join(" ") });
  }
  const customers: SearchItem[] = [];
  if (canViewCustomers(user)) {
    const ids = visibleCustomerIds(user, d);
    for (const c of d.customers) {
      if (ids && !ids.has(c.id)) continue;
      customers.push({
        id: c.id,
        href: `/customers/${c.id}`,
        title: c.name,
        sub: [c.phone, c.email, customerHistory(customerOption(c, d))].filter(Boolean).join(" · "),
        hay: [c.name, c.phone, c.email, c.nationality].filter(Boolean).join(" "),
      });
    }
  }
  return { trips, customers };
}
