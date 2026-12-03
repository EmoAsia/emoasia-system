import { quotesEnabled } from "@/lib/features";
import { notFound } from "next/navigation";
import { requestUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { canEditQuotes, canViewQuotes } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { QuoteEditor } from "./quote-editor";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { todayISO } from "@/lib/domain/dates";
import { quoteForBooking } from "@/lib/quote-booking";
import { ConvertDialog } from "../../requests/[id]/request-actions";

export const dynamic = "force-dynamic";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const q = d.quotes.find((x) => x.id === id);
  const r = q ? d.requests.find((x) => x.id === q.requestId) : undefined;
  if (!q || !r) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canViewQuotes(user, r, b)) notFound();
  const canEdit = canEditQuotes(user, r);
  const editable = canEdit && q.status === "DRAFT";
  const canAccept = canEdit && q.status === "SENT" && !r.bookingId && !!r.salesId && user.role !== "MARKETING";
  const today = todayISO();
  const salesList = d.users.filter((u) => u.role === "SALES" && u.active && u.id !== r.salesId).map((u) => ({ id: u.id, name: u.name }));
  return (
    <>
      <PageHeader
        title={`Báo giá RV${q.revision} · ${r.customerName}`}
        crumbs={[{ href: requestUrl(r), label: r.customerName }]}
      />
      <PageBody>
        <QuoteEditor
          key={`${q.id}-${q.status}-${q.updatedAt}`}
          quote={q}
          initialDays={d.quoteDays.filter((x) => x.quoteId === q.id)}
          initialLines={d.quoteLines.filter((x) => x.quoteId === q.id)}
          initialBlocks={d.quoteBlocks.filter((x) => x.quoteId === q.id)}
          library={d.contentBlocks}
          products={d.products.filter((p) => p.active || d.quoteLines.some((l) => l.quoteId === q.id && l.productId === p.id))}
          prices={d.productPrices}
          editable={editable}
          canRevise={canEdit}
          margins={d.settings}
          tripHref={requestUrl(r, "quotes")}
          acceptSlot={
            canAccept ? (
              <ConvertDialog r={r} sales={salesList} today={today} fromQuote={quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id))} />
            ) : b && q.status === "ACCEPTED" ? (
              <Button asChild size="sm" variant="outline"><Link href={requestUrl(r)}>Đã thành booking {b.code} →</Link></Button>
            ) : null
          }
        />
      </PageBody>
    </>
  );
}
