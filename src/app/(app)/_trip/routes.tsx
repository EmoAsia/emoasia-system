import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/data/repo";
import { bookingUrl, leadUrl } from "@/lib/trip-nav";
import { LegacyDocsPage, LegacyPaymentsPage, LegacyQuotesPage } from "./legacy-sections";
import { TripView, type TripViewSection } from "./trip-view";

/** /requests/<id>[/quotes|/follow-up|/chat|/docs]: hồ sơ request — đã chốt vẫn mở được (có link sang booking) */
export async function requestRoute(id: string, section: Exclude<TripViewSection, "payments" | "receipts" | "costs">) {
  const r = (await db()).requests.find((x) => x.id === id);
  if (!r) notFound();
  return <TripView id={r.id} section={section} scope="request" />;
}

/**
 * /bookings/<id>/(quotes|payments|receipts|costs|chat|follow-up|docs): booking có request → trang booking; booking cũ → trang riêng (legacy-sections).
 * Follow-up thuộc request (chuyển sang request gốc); tài liệu của booking nằm ở Tổng quan.
 */
export async function bookingSectionRoute(id: string, section: Exclude<TripViewSection, "overview">) {
  const b = (await db()).bookings.find((x) => x.id === id);
  if (!b) notFound();
  if (!b.requestId && (section === "payments" || section === "receipts" || section === "costs")) return <LegacyPaymentsPage id={b.id} section={section} />;
  if (!b.requestId && section === "docs") return <LegacyDocsPage id={b.id} />;
  if (!b.requestId && section === "quotes") return <LegacyQuotesPage id={b.id} />;
  if (!b.requestId) redirect(bookingUrl(b));
  if (section === "follow-up") redirect(leadUrl({ id: b.requestId }, "follow-up"));
  if (section === "docs") redirect(`${bookingUrl(b)}#docs`);
  return <TripView id={b.requestId} section={section} scope="booking" />;
}
