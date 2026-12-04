import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { BookingStatusBadge, OpsStatusBadge, RequestStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import type { Lead } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { quoteForBooking } from "@/lib/quote-booking";
import { canEditQuotes, canViewQuotes } from "@/lib/rbac";
import { requestUrl, quoteUrl } from "@/lib/trip-nav";
import { requestTripBarProps } from "@/lib/trip-bar-data";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { QuoteEditor } from "../quotes/[id]/quote-editor";
import { ConvertDialog } from "../requests/[id]/request-actions";

/** /requests/<id>/quotes/<rv>: request đã chốt → chuyển sang booking */
export async function requestQuoteRoute(id: string, rv: string) {
  const r = (await db()).requests.find((x) => x.id === id);
  if (!r) notFound();
  if (r.bookingId) redirect(quoteUrl(r, Number(rv)));
  return <QuoteView r={r} rv={rv} />;
}

/** /bookings/<id>/quotes/<rv>: booking cũ không có request thì không có báo giá */
export async function bookingQuoteRoute(id: string, rv: string) {
  const d = await db();
  const b = d.bookings.find((x) => x.id === id);
  const r = b?.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  if (!b || !r) notFound();
  return <QuoteView r={r} rv={rv} />;
}

/** Trang soạn 1 bản báo giá, nằm trong chuyến đi (thanh chuyến đi bản gọn + dải chọn RV) */
async function QuoteView({ r, rv }: { r: Lead; rv: string }) {
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const quotes = d.quotes.filter((x) => x.requestId === r.id).sort((a, c) => a.revision - c.revision);
  const q = quotes.find((x) => String(x.revision) === rv);
  if (!q) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canViewQuotes(user, r, b)) notFound();
  const canEdit = canEditQuotes(user, r);
  const editable = canEdit && q.status === "DRAFT";
  const canAccept = canEdit && q.status === "SENT" && !r.bookingId && !!r.salesId && user.role !== "MARKETING";
  const today = todayISO();
  const salesList = d.users.filter((u) => u.role === "SALES" && u.active && u.id !== r.salesId).map((u) => ({ id: u.id, name: u.name }));
  const bar = await requestTripBarProps(user, r, "quotes");

  return (
    <>
      <PageHeader
        title={`RV${q.revision}`}
        crumbs={[
          { href: b ? "/bookings" : "/requests", label: b ? "Bookings" : "Requests" },
          { href: requestUrl(r), label: r.customerName },
        ]}
      />
      <PageBody>
        {/* Thanh chuyến đi bản gọn: không hiện giai đoạn / bước tiếp theo để nhường chỗ cho trình soạn */}
        <TripBar
          {...bar}
          stage={undefined}
          badges={b ? <><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></> : <RequestStatusBadge s={r.status} />}
        />
        <nav aria-label="Các bản báo giá" className="-mt-1 flex flex-wrap items-center gap-1.5 print:hidden">
          {quotes.map((x) => (
            <Link
              key={x.id}
              href={quoteUrl(r, x.revision)}
              aria-current={x.id === q.id ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                x.id === q.id ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <span className="font-mono font-semibold">RV{x.revision}</span>
              <span>{x.customerConfirmedAt ? "Khách xác nhận" : QUOTE_STATUS_LABEL[x.status]}</span>
              {x.pricingMode === "MANUAL" && <span className="opacity-70">· giá tay</span>}
            </Link>
          ))}
        </nav>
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
