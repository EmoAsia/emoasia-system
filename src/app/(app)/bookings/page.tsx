import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { allBookingViews, db, usersMap } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { can, canSeeBooking, canSeeProfit } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BookingsTable, type BookingRow } from "./bookings-table";

export const metadata = { title: "Bookings" };

export default async function BookingsPage() {
  const user = await requireUser();
  if (!can(user, "booking.view")) notFound();
  const today = todayISO();
  const users = await usersMap();
  const rows: BookingRow[] = (await allBookingViews(today))
    .filter((v) => canSeeBooking(user, v.booking))
    .map(({ booking: b, finance: f, commission: c }) => {
      const showProfit = canSeeProfit(user, b);
      return {
        id: b.id,
        href: b.requestId ? `/trips/${b.requestId}` : `/bookings/${b.id}`,
        code: b.code,
        customerName: b.customerName,
        salesId: b.salesId,
        salesName: users.get(b.salesId)?.name ?? "",
        supportName: b.supportSalesId ? users.get(b.supportSalesId)?.name ?? "" : "",
        closedAt: b.closedAt,
        startDate: b.startDate,
        endDate: b.endDate,
        pax: b.adults + b.children,
        nationality: b.nationality ?? "",
        status: b.status,
        opsStatus: b.opsStatus,
        price: f.price,
        airfare: b.airfare,
        cost: f.cost,
        profit: showProfit ? f.profit : null,
        margin: showProfit ? f.marginPct : null,
        marginFlag: showProfit ? f.marginFlag : null,
        paid: f.paid,
        receivable: f.receivable,
        commissionMonth: c.month,
        commissionState: c.state,
      };
    });
  const salesOptions = (await db()).users.filter((u) => u.role === "SALES").map((u) => ({ value: u.id, label: u.name }));
  const months = [...new Set(rows.map((r) => r.commissionMonth))].sort().reverse();

  return (
    <>
      <PageHeader title="Bookings" />
      <PageBody>
        <BookingsTable
          rows={rows}
          salesOptions={salesOptions}
          months={months}
          showSales={can(user, "booking.view_all")}
          showFinance={user.role !== "OPERATOR"}
        />
      </PageBody>
    </>
  );
}
