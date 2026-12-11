import { quotesEnabled } from "@/lib/features";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProgramView, programTitle } from "@/components/program/program-view";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { canViewQuotes } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const q = d.quotes.find((x) => x.id === id);
  const r = q && d.requests.find((y) => y.id === q.requestId);
  const b = r?.bookingId ? d.bookings.find((y) => y.id === r.bookingId) : undefined;
  return { title: { absolute: q ? programTitle(q, b?.bookingNo) : "EmoAsia Travel" } };
}

/** Sales xem trước chương trình (cùng mẫu với link khách), không tính lượt xem */
export default async function ProgramPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const q = d.quotes.find((x) => x.id === id);
  const r = q && d.requests.find((x) => x.id === q.requestId);
  if (!q || !r) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canViewQuotes(user, r, b)) notFound();
  return <ProgramView d={d} q={q} today={todayISO()} preview />;
}
