import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { RequestStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { messageVars } from "@/lib/domain/message";
import { quoteValidUntil } from "@/lib/domain/program";
import { BOOKING_QUOTE_STATUS_LABEL, QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { quoteTrip, quotesOfOwner, type QuoteOwnerRef } from "@/lib/domain/quote-owner";
import { ToneBadge } from "@/components/status-badge";
import { quotesEnabled } from "@/lib/features";
import { quoteForBooking } from "@/lib/quote-booking";
import { canEditBookingPrice, canEditBookingQuotes, canEditQuotes, canManageTours, canQuickCreateOption, canViewBookingQuotes, canViewQuotes, isSalesTeam } from "@/lib/rbac";
import { tourBlocksData } from "@/lib/data/tours";
import { citiesData } from "@/lib/data/cities";
import { bookingQuoteUrl, bookingUrl, leadQuoteUrl, leadUrl } from "@/lib/trip-nav";
import { requestTripBarProps } from "@/lib/trip-bar-data";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { QuoteEditor } from "../quotes/[id]/quote-editor";
import { ConvertDialog } from "../requests/[id]/request-actions";
import { SetMainQuoteDialog } from "./set-main-quote";

/** /requests/<id>/quotes/<rv>: lịch sử chào giá trong hồ sơ request; đã chốt thì chỉ xem (sửa chương trình ở booking) */
export async function requestQuoteRoute(id: string, rv: string) {
  const r = (await db()).requests.find((x) => x.id === id);
  if (!r) notFound();
  return <QuoteView owner={{ requestId: r.id }} rv={rv} />;
}

/** /bookings/<id>/quotes/<rv>: chương trình của booking (chép từ request lúc chốt hoặc soạn trong booking) */
export async function bookingQuoteRoute(id: string, rv: string) {
  const b = (await db()).bookings.find((x) => x.id === id);
  if (!b) notFound();
  return <QuoteView owner={{ bookingId: b.id }} rv={rv} />;
}

/** Trang soạn 1 bản, nằm trong chuyến đi (thanh chuyến đi bản gọn + dải chọn RV) */
async function QuoteView({ owner, rv }: { owner: { requestId: string } | { bookingId: string }; rv: string }) {
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings)) notFound();
  const own: QuoteOwnerRef = owner;
  const { r, b } = quoteTrip(d, own);
  const inBooking = !!own.bookingId;
  if (inBooking ? !b || !canViewBookingQuotes(user, b) : !r || !canViewQuotes(user, r, b)) notFound();
  const quotes = quotesOfOwner(d.quotes, own);
  const q = quotes.find((x) => String(x.revision) === rv);
  if (!q) notFound();
  const url = (n: number) => (inBooking ? bookingQuoteUrl(b!, n) : leadQuoteUrl(r!, n));
  // Bản của booking: sales phụ trách / quản lý; bản của request: chỉ khi chưa chốt (sau đó là lịch sử)
  const canEdit = inBooking ? canEditBookingQuotes(user, b!) : canEditQuotes(user, r!) && !r!.bookingId;
  const editable = canEdit && q.status === "DRAFT";
  const canAccept = !inBooking && canEdit && q.status === "SENT" && !!r!.salesId && user.role !== "MARKETING";
  const isMain = inBooking && b!.acceptedQuoteId === q.id;
  const today = todayISO();
  const salesList = r ? d.users.filter((u) => isSalesTeam(u) && u.id !== r.salesId).map((u) => ({ id: u.id, name: u.name })) : [];
  const owner2 = d.users.find((u) => u.id === (inBooking ? b!.salesId : r!.salesId));
  // Soạn tin gửi khách ngay từ báo giá: điều hành / marketing không liên hệ khách
  const canMessage = canEdit && user.role !== "OPERATOR" && user.role !== "OPS_MANAGER" && user.role !== "MARKETING";
  const qDays = d.quoteDays.filter((x) => x.quoteId === q.id).length;
  const customerName = (inBooking ? b!.customerName : r!.customerName);
  const messaging = canMessage
    ? {
        templates: d.messageTemplates.filter((t) => t.active),
        vars: messageVars({
          customer: customerName,
          sales: owner2?.name,
          bookingNo: b?.bookingNo,
          code: b?.code ?? r?.code,
          startDate: q.startDate,
          pax: q.adults + q.children,
          days: qDays || r?.days,
        }),
        phone: b?.phone ?? r?.phone,
        email: b?.email ?? r?.email,
        target: inBooking ? { bookingId: b!.id } : { requestId: r!.id },
      }
    : undefined;
  const services = inBooking ? d.services.filter((x) => x.bookingId === b!.id && x.status !== "CANCELLED").length : 0;
  const newPrice = inBooking ? quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id)) : undefined;

  const inner = (
    <>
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
              <span>{inBooking && b!.acceptedQuoteId === x.id ? "Bản chính" : x.customerConfirmedAt ? "Khách xác nhận" : (inBooking ? BOOKING_QUOTE_STATUS_LABEL : QUOTE_STATUS_LABEL)[x.status]}</span>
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
          tripHref={inBooking ? bookingUrl(b!, "quotes") : leadUrl(r!, "quotes")}
          customerName={customerName}
          messaging={messaging}
          validUntilDefault={quoteValidUntil(undefined, q.sentAt ?? today, d.settings.quoteValidDays ?? 14)}
          dayTours={editable ? await tourBlocksData() : undefined}
          cities={await citiesData()}
          canSaveAsTour={canManageTours(user) && canEdit}
          canQuickOption={canQuickCreateOption(user)}
          acceptSlot={
            canAccept ? (
              <ConvertDialog r={r!} sales={salesList} owner={owner2 ? { tag: owner2.codeTag, salesCode: owner2.salesCode } : undefined} today={today} fromQuote={quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id))} />
            ) : isMain ? (
              <ToneBadge t="green">Bản chính</ToneBadge>
            ) : inBooking && canEdit && q.status !== "DECLINED" ? (
              <SetMainQuoteDialog
                quoteId={q.id}
                revision={q.revision}
                current={{ landTourVN: b!.landTourVN, landTourIntl: b!.landTourIntl, airfare: b!.airfare }}
                next={newPrice ? { landTourVN: newPrice.landTourVN, landTourIntl: newPrice.landTourIntl, airfare: newPrice.airfare } : undefined}
                canPrice={canEditBookingPrice(user, b!)}
                canServices={services === 0 && q.pricingMode !== "MANUAL"}
                locks={q.status === "DRAFT"}
              />
            ) : !inBooking && b && q.status === "ACCEPTED" ? (
              <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b)}>Đã thành booking {b.bookingNo} →</Link></Button>
            ) : null
          }
        />
    </>
  );
  // Trong booking: đầu trang + thanh chuyến đi là khung chung (bookings/[id]/layout.tsx)
  if (inBooking) return inner;
  const bar = await requestTripBarProps(user, r!, "quotes");

  return (
    <>
      <PageHeader
        title={`RV${q.revision}`}
        crumbs={[
          { href: "/requests", label: "Requests" },
          { href: leadUrl(r!), label: r!.customerName },
        ]}
      />
      <PageBody>
        {/* Thanh chuyến đi bản gọn: không hiện giai đoạn / bước tiếp theo để nhường chỗ cho trình soạn */}
        <TripBar {...bar} stage={undefined} badges={<RequestStatusBadge s={r!.status} />} />
        {inner}
      </PageBody>
    </>
  );
}
