import { quotesEnabled } from "@/lib/features";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProgramView } from "@/components/program/program-view";
import { AutoPrint } from "@/components/program/program-client";
import { programTitle } from "@/lib/data/program-doc";
import { serviceNamesEn } from "@/lib/data/program-views";
import { db } from "@/lib/data/repo";
import { quoteTrip } from "@/lib/domain/quote-owner";
import { todayISO } from "@/lib/domain/dates";
import { canViewBookingQuotes, canViewQuotes } from "@/lib/rbac";
import { currentUser, requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const q = d.quotes.find((x) => x.id === id);
  const { r, b } = q ? quoteTrip(d, q) : {};
  const user = await currentUser();
  const may = !!user && !!q && (q.bookingId ? !!b && canViewBookingQuotes(user, b) : !!r && canViewQuotes(user, r, b));
  return { title: { absolute: may ? programTitle(q, b?.bookingNo) : "EmoAsia Travel" } };
}

/** Sales xem trước chương trình (cùng mẫu với link khách), không tính lượt xem */
export default async function ProgramPreviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const q = d.quotes.find((x) => x.id === id);
  if (!q) notFound();
  const { r, b } = quoteTrip(d, q);
  if (q.bookingId ? !b || !canViewBookingQuotes(user, b) : !r || !canViewQuotes(user, r, b)) notFound();
  return (
    <>
      <ProgramView d={d} q={q} today={todayISO()} names={await serviceNamesEn(q.id)} preview />
      {(await searchParams).print && <AutoPrint />}
    </>
  );
}
