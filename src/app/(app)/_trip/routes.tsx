import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/data/repo";
import { bookingUrl, requestUrl } from "@/lib/trip-nav";
import { LegacyDocsPage, LegacyPaymentsPage } from "./legacy-sections";
import { TripView, type TripViewSection } from "./trip-view";

/** /requests/<id>[/quotes|/follow-up|/docs]: request đã chốt → chuyển sang booking */
export async function requestRoute(id: string, section: Exclude<TripViewSection, "payments">) {
  const r = (await db()).requests.find((x) => x.id === id);
  if (!r) notFound();
  if (r.bookingId) redirect(requestUrl(r, section === "overview" ? undefined : section));
  return <TripView id={r.id} section={section} />;
}

/** /bookings/<id>/(quotes|follow-up|payments|docs): booking có request → trang chuyến đi; booking cũ → trang riêng (legacy-sections), không có báo giá / follow-up */
export async function bookingSectionRoute(id: string, section: Exclude<TripViewSection, "overview">) {
  const b = (await db()).bookings.find((x) => x.id === id);
  if (!b) notFound();
  if (!b.requestId && section === "payments") return <LegacyPaymentsPage id={b.id} />;
  if (!b.requestId && section === "docs") return <LegacyDocsPage id={b.id} />;
  if (!b.requestId) redirect(bookingUrl(b));
  return <TripView id={b.requestId} section={section} />;
}
