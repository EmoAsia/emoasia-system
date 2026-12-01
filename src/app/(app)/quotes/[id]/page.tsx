import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { canEditQuotes, canViewQuotes } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { QuoteEditor } from "./quote-editor";

export const dynamic = "force-dynamic";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  const q = d.quotes.find((x) => x.id === id);
  const r = q ? d.requests.find((x) => x.id === q.requestId) : undefined;
  if (!q || !r) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canViewQuotes(user, r, b)) notFound();
  const canEdit = canEditQuotes(user, r);
  const editable = canEdit && q.status === "DRAFT";
  return (
    <>
      <PageHeader
        title={`Báo giá RV${q.revision} · ${r.customerName}`}
        crumbs={[{ href: `/trips/${r.id}`, label: r.customerName }]}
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
          tripHref={`/trips/${r.id}?tab=quotes`}
        />
      </PageBody>
    </>
  );
}
