import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { BookingStatusBadge, OpsStatusBadge, RequestStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { messageVars } from "@/lib/domain/message";
import { quoteValidUntil } from "@/lib/domain/program";
import { QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import type { Lead } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { quoteForBooking } from "@/lib/quote-booking";
import { canEditQuotes, canManageTours, canQuickCreateOption, canViewQuotes, isSalesTeam } from "@/lib/rbac";
import { tourBlocksData } from "@/lib/data/tours";
import { citiesData } from "@/lib/data/cities";
import { bookingPhaseQuotes, bookingUrl, leadQuoteUrl, leadUrl, quoteUrl } from "@/lib/trip-nav";
import { requestTripBarProps, tripBarProps } from "@/lib/trip-bar-data";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { QuoteEditor } from "../quotes/[id]/quote-editor";
import { ConvertDialog } from "../requests/[id]/request-actions";

/** /requests/<id>/quotes/<rv>: lịch sử chào giá trong hồ sơ request; đã chốt thì chỉ xem (sửa chương trình ở booking) */
export async function requestQuoteRoute(id: string, rv: string) {
  const r = (await db()).requests.find((x) => x.id === id);
  if (!r) notFound();
  return <QuoteView r={r} rv={rv} scope="request" />;
}

/** /bookings/<id>/quotes/<rv>: booking cũ không có request thì không có báo giá */
export async function bookingQuoteRoute(id: string, rv: string) {
  const d = await db();
  const b = d.bookings.find((x) => x.id === id);
  const r = b?.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  if (!b || !r) notFound();
  return <QuoteView r={r} rv={rv} scope="booking" />;
}

/** Trang soạn 1 bản báo giá, nằm trong chuyến đi (thanh chuyến đi bản gọn + dải chọn RV) */
async function QuoteView({ r, rv, scope }: { r: Lead; rv: string; scope: "request" | "booking" }) {
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const all = d.quotes.filter((x) => x.requestId === r.id).sort((a, c) => a.revision - c.revision);
  const q = all.find((x) => String(x.revision) === rv);
  if (!q) notFound();
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canViewQuotes(user, r, b)) notFound();
  const inBooking = scope === "booking" && !!b;
  // Trang booking: bản chốt + bản sửa sau chốt (bản đang mở luôn có trong dải); trang request: cả lịch sử
  const phase = inBooking ? bookingPhaseQuotes(all, b!.closedAt) : all;
  const quotes = phase.some((x) => x.id === q.id) ? phase : [...phase, q].sort((a, c) => a.revision - c.revision);
  const url = (n: number) => (inBooking ? quoteUrl(r, n) : leadQuoteUrl(r, n));
  // Đã chốt: chỉ sửa / tạo bản mới ở trang booking
  const canEdit = canEditQuotes(user, r) && (!b || inBooking);
  const editable = canEdit && q.status === "DRAFT";
  const canAccept = canEdit && q.status === "SENT" && !r.bookingId && !!r.salesId && user.role !== "MARKETING";
  const today = todayISO();
  const salesList = d.users.filter((u) => isSalesTeam(u) && u.id !== r.salesId).map((u) => ({ id: u.id, name: u.name }));
  const owner = d.users.find((u) => u.id === r.salesId);
  // Soạn tin gửi khách ngay từ báo giá: điều hành / marketing không liên hệ khách
  const canMessage = canEdit && user.role !== "OPERATOR" && user.role !== "OPS_MANAGER" && user.role !== "MARKETING";
  const qDays = d.quoteDays.filter((x) => x.quoteId === q.id).length;
  const messaging = canMessage
    ? {
        templates: d.messageTemplates.filter((t) => t.active),
        vars: messageVars({
          customer: b?.customerName ?? r.customerName,
          sales: owner?.name,
          bookingNo: b?.bookingNo,
          code: b?.code ?? r.code,
          startDate: q.startDate,
          pax: q.adults + q.children,
          days: qDays || r.days,
        }),
        phone: b?.phone ?? r.phone,
        email: b?.email ?? r.email,
        target: inBooking ? { bookingId: b!.id } : { requestId: r.id },
      }
    : undefined;
  const bar = inBooking ? await tripBarProps(user, b!, "quotes") : await requestTripBarProps(user, r, "quotes");

  return (
    <>
      <PageHeader
        title={`RV${q.revision}`}
        crumbs={[
          { href: inBooking ? "/bookings" : "/requests", label: inBooking ? "Bookings" : "Requests" },
          { href: inBooking ? bookingUrl(b!) : leadUrl(r), label: r.customerName },
        ]}
      />
      <PageBody>
        {/* Thanh chuyến đi bản gọn: không hiện giai đoạn / bước tiếp theo để nhường chỗ cho trình soạn */}
        <TripBar
          {...bar}
          stage={undefined}
          badges={inBooking ? <><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></> : <RequestStatusBadge s={r.status} />}
        />
        {quotes.length > 1 && (
        <nav aria-label="Các bản báo giá" className="-mt-1 flex flex-wrap items-center gap-1.5 print:hidden">
          {quotes.map((x) => (
            <Link
              key={x.id}
              href={url(x.revision)}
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
        )}
        <QuoteEditor
          key={`${q.id}-${q.status}`}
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
          tripHref={inBooking ? bookingUrl(b!, "quotes") : leadUrl(r, "quotes")}
          customerName={r.customerName}
          messaging={messaging}
          validUntilDefault={quoteValidUntil(undefined, q.sentAt ?? today, d.settings.quoteValidDays ?? 14)}
          dayTours={editable ? await tourBlocksData() : undefined}
          cities={await citiesData()}
          canSaveAsTour={canManageTours(user) && canEdit}
          canQuickOption={canQuickCreateOption(user)}
          acceptSlot={
            canAccept ? (
              <ConvertDialog r={r} sales={salesList} owner={owner ? { tag: owner.codeTag, salesCode: owner.salesCode } : undefined} today={today} fromQuote={quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id))} />
            ) : b && q.status === "ACCEPTED" ? (
              <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b)}>Đã thành booking {b.bookingNo} →</Link></Button>
            ) : null
          }
        />
      </PageBody>
    </>
  );
}
