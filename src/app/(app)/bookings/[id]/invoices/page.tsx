import { notFound, redirect } from "next/navigation";
import { getBooking } from "@/lib/data/repo";
import { paymentsUrl } from "@/lib/trip-nav";

/** Danh sách invoice nằm trong mục Thanh toán */
export default async function BookingInvoicesPage({ params }: { params: Promise<{ id: string }> }) {
  const b = await getBooking((await params).id);
  if (!b) notFound();
  redirect(paymentsUrl(b));
}
