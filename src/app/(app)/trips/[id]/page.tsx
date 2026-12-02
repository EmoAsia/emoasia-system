import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/data/repo";
import { bookingUrl, requestUrl, sectionFromTab } from "@/lib/trip-nav";

/** Địa chỉ cũ /trips/<id>[?tab=…] → /requests/<id> hoặc /bookings/<id>/<mục> */
export default async function TripRedirect({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const section = sectionFromTab((await searchParams).tab);
  const d = await db();
  const r = d.requests.find((x) => x.id === id);
  if (r) redirect(requestUrl(r, section));
  const b = d.bookings.find((x) => x.id === id);
  if (b) redirect(bookingUrl(b, section));
  notFound();
}
