import { notFound } from "next/navigation";
import { getBooking } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BookingOverview } from "./booking-overview";
import { Suspense } from "react";
import { CreatedBanner } from "@/components/created-banner";
import { db } from "@/lib/data/repo";
import { uxShellEnabled } from "@/lib/features";
import { bookingUrl } from "@/lib/trip-nav";

export const dynamic = "force-dynamic";

/** Tổng quan booking (có hay không có request gốc) — đầu trang ở khung chung booking-shell */
export default async function BookingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const ux = uxShellEnabled((await db()).settings);
  return (
    <>
      {ux && (
        <Suspense>
          <CreatedBanner
            title={`Đã tạo booking ${b.bookingNo ?? ""}`.trim()}
            links={[
              { label: "Invoice & đợt thu", href: bookingUrl(b, "payments") },
              { label: "Danh sách khách", href: bookingUrl(b, "travellers") },
              { label: "Booking form → Gửi điều hành", href: bookingUrl(b, "services") },
            ]}
          />
        </Suspense>
      )}
      <BookingOverview user={user} b={b} today={todayISO()} />
    </>
  );
}
