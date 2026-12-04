import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/data/repo";
import { quoteUrl } from "@/lib/trip-nav";

export const dynamic = "force-dynamic";

/** Địa chỉ cũ /quotes/<id> → trang báo giá trong chuyến đi (/requests|/bookings/<id>/quotes/<rv>) */
export default async function QuoteRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await db();
  const q = d.quotes.find((x) => x.id === id);
  const r = q ? d.requests.find((x) => x.id === q.requestId) : undefined;
  if (!q || !r) notFound();
  redirect(quoteUrl(r, q.revision));
}
