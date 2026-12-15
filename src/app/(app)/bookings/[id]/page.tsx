import { notFound } from "next/navigation";
import { getBooking } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BookingOverview } from "./booking-overview";

export const dynamic = "force-dynamic";

/** Tổng quan booking (có hay không có request gốc) — đầu trang ở khung chung booking-shell */
export default async function BookingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  return <BookingOverview user={user} b={b} today={todayISO()} />;
}
