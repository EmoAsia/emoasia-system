"use server";

import { rowsOf } from "@/lib/data/core-cache";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { quotesEnabled } from "@/lib/features";
import { RESOURCE_KIND_LABEL } from "@/lib/domain/resources";
import { bookingUrl, tripUrl } from "@/lib/trip-nav";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, tripStage } from "@/lib/domain/trip";
import { customerOption, visibleCustomerIds } from "@/lib/data/customers";
import { customerHistory } from "@/lib/domain/customer";
import { can, canSeeBooking, canSeeTrip, canViewCustomers, canViewSuppliers, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export interface SearchItem {
  id: string;
  href: string;
  title: string;
  sub: string;
  /** Chuỗi để tìm (tên, code, SĐT, email) */
  hay: string;
}

export interface SearchIndex {
  trips: SearchItem[];
  customers: SearchItem[];
  /** Danh mục: nhà cung cấp, tour mẫu, guide & tài xế */
  catalog: SearchItem[];
}

/** Chỉ mục tìm nhanh (Ctrl+K): chuyến đi, khách hàng, danh mục mà người dùng được xem */
export async function searchIndex(): Promise<SearchIndex> {
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  const trips: SearchItem[] = [];
  const invoices = (id: string) => rowsOf(d.customerInvoices, "bookingId", id).map((x) => x.invoiceNo);
  for (const r of d.requests) {
    const b = r.bookingId ? bookingById.get(r.bookingId) : undefined;
    if (!canSeeTrip(user, r, b)) continue;
    const start = b?.startDate ?? r.travelStart;
    trips.push({
      id: r.id,
      // Thấy request chưa đủ để mở booking (Marketing, sales của request nhưng không ở booking) → về hồ sơ request
      href: tripUrl(r, b, !!b && canSeeBooking(user, b)),
      title: b?.customerName ?? r.customerName,
      sub: [b?.bookingNo, b?.code ?? r.code, TRIP_STAGE_LABEL[tripStage(r, b, today)], start && fmtDate(start)].filter(Boolean).join(" · "),
      hay: [r.customerName, r.code, b?.bookingNo, b?.code, r.phone, r.email, b?.phone, b?.email, ...(b && canSeeBooking(user, b) ? invoices(b.id) : [])].filter(Boolean).join(" "),
    });
  }
  for (const b of d.bookings) {
    if (b.requestId && d.requests.some((r) => r.id === b.requestId)) continue;
    if (!canSeeTrip(user, undefined, b)) continue;
    trips.push({ id: b.id, href: bookingUrl(b), title: b.customerName, sub: `${b.bookingNo} · ${b.code} · ${fmtDate(b.startDate)}`, hay: [b.customerName, b.bookingNo, b.code, b.phone, b.email, ...invoices(b.id)].filter(Boolean).join(" ") });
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
  const catalog: SearchItem[] = [];
  if (canViewSuppliers(user)) for (const s of d.suppliers) {
    if (s.active === false) continue;
    catalog.push({ id: s.id, href: `/suppliers/${s.id}`, title: s.name, sub: ["Nhà cung cấp", s.code].filter(Boolean).join(" · "), hay: [s.code, s.legalName, s.phone, s.email].filter(Boolean).join(" ") });
  }
  if (canViewTours(user) && quotesEnabled(d.settings)) {
    const tours = await (await sql()).query<{ id: string; name: string; code: string | null; days: string }>("SELECT id, name, code, duration_days::float8::text AS days FROM app.tour_product WHERE active ORDER BY name");
    for (const t of tours) catalog.push({ id: t.id, href: `/tours/${t.id}`, title: t.name, sub: ["Tour mẫu", t.code, `${t.days.replace(".", ",")} ngày`].filter(Boolean).join(" · "), hay: t.code ?? "" });
  }
  if (can(user, "ops.view") && user.role !== "SALES") for (const r of d.resources) {
    if (r.active) catalog.push({ id: r.id, href: `/operations/resources#r-${r.id}`, title: r.name, sub: [RESOURCE_KIND_LABEL[r.kind], r.phone, r.region].filter(Boolean).join(" · "), hay: [r.phone, r.languages, r.vehicle].filter(Boolean).join(" ") });
  }
  return { trips, customers, catalog };
}
