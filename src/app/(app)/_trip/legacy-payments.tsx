import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { BookingStatusBadge, OpsStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { paymentFinanceOptions } from "@/lib/data/finance-view";
import { bookingView, db, getBooking } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { settlementEnabled } from "@/lib/features";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { tripBarProps } from "@/lib/trip-bar-data";
import { PaymentsPanel } from "./payments-panel";

/** /bookings/<id>/payments của booking cũ không có request (trang chuyến đi không dùng được vì thiếu request) */
export async function LegacyPaymentsPage({ id }: { id: string }) {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const today = todayISO();
  const { finance } = await bookingView(b, today);
  const locked = settlementEnabled(d.settings) && (b.settlementStatus === "APPROVED" || b.settlementStatus === "SUBMITTED");
  return (
    <>
      <PageHeader title="Thanh toán" crumbs={[{ href: "/bookings", label: "Bookings" }, { href: `/bookings/${b.id}`, label: b.code }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "payments")} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>} />
        <PaymentsPanel d={d} b={b} finance={finance} today={today} canPay={canRecordPayment(user, b)} locked={locked} payFin={paymentFinanceOptions(d, b.id)} />
      </PageBody>
    </>
  );
}
