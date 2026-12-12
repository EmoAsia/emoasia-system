import { BookingOverviewV2 } from "../../../_trip/booking-overview-v2";

export const dynamic = "force-dynamic";

/** Bản thử Tổng quan booking — so sánh với /bookings/<id> */
export default async function BookingOverviewV2Page({ params }: { params: Promise<{ id: string }> }) {
  return <BookingOverviewV2 id={(await params).id} />;
}
