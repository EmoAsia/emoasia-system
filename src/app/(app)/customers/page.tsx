import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { computeView, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { customerKindOf } from "@/lib/domain/customer";
import { canSeeBooking, canSeeRequest, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CustomersTable, type CustomerRow } from "./customers-table";

export const metadata = { title: "Khách hàng" };

export default async function CustomersPage() {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
  const d = await db();
  const today = todayISO();
  const rows: CustomerRow[] = [];
  // Chỉ mục: khách → request, id → booking (tránh lặp lồng nhau khi dữ liệu lớn)
  const tripsOf = new Map<string, typeof d.requests>();
  for (const r of d.requests) if (r.customerId) tripsOf.set(r.customerId, [...(tripsOf.get(r.customerId) ?? []), r]);
  const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
  for (const c of d.customers) {
    const trips = (tripsOf.get(c.id) ?? []).filter((r) => canSeeRequest(user, r));
    if (trips.length === 0) continue; // chỉ thấy khách của các chuyến mình được xem
    const bookings = trips.map((r) => (r.bookingId ? bookingById.get(r.bookingId) : undefined)).filter((b) => b && b.status !== "CANCELLED" && canSeeBooking(user, b));
    const revenue = bookings.reduce((t, b) => t + computeView(d, b!, today).finance.price, 0);
    const last = [...trips].sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1))[0];
    rows.push({
      id: c.id,
      name: c.name,
      phone: c.phone ?? "",
      email: c.email ?? "",
      nationality: c.nationality ?? "",
      trips: trips.length,
      booked: bookings.length,
      kind: customerKindOf(c.id, d.requests, bookingById),
      revenue,
      lastAt: last.receivedAt,
    });
  }
  return (
    <>
      <PageHeader title="Khách hàng" />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Khách được gộp tự động theo số điện thoại (9 số cuối) hoặc email. <b className="text-foreground">Lead</b> = chưa chốt booking nào;{" "}
          <b className="text-foreground">Khách hàng</b> = đã có ít nhất 1 booking (không tính booking huỷ). Hiện có{" "}
          <b className="text-foreground">{rows.filter((r) => r.kind === "CUSTOMER").length}</b> khách hàng,{" "}
          <b className="text-foreground">{rows.filter((r) => r.kind === "LEAD").length}</b> lead; <b className="text-foreground">{rows.filter((r) => r.trips > 1).length}</b> người có từ 2 chuyến trở lên.
        </p>
        <CustomersTable rows={rows} />
      </PageBody>
    </>
  );
}
