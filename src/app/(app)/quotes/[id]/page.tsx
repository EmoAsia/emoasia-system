import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/data/repo";
import { requireUser } from "@/lib/session";
import { quoteHref } from "@/lib/trip-nav";

export const dynamic = "force-dynamic";

/** Địa chỉ cũ /quotes/<id> → trang của bản trong request / booking (/requests|/bookings/<id>/quotes/<rv>) */
export default async function QuoteRedirect({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const q = (await db()).quotes.find((x) => x.id === id);
  if (!q) notFound();
  redirect(quoteHref(q));
}
