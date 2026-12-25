import Link from "next/link";
import { pricesInBooking, sellingPrice, sellingPriceRaw } from "@/lib/domain/finance";
import { notFound } from "next/navigation";
import { dbWithCatalog } from "@/lib/data/repo";
import { addDays, todayISO } from "@/lib/domain/dates";
import { slimPrices, slimProduct, supplierStars } from "@/lib/domain/catalog-slim";
import { packRows } from "@/lib/pack-rows";
import { messageVars } from "@/lib/domain/message";
import { quoteValidUntil } from "@/lib/domain/program";
import { BOOKING_QUOTE_STATUS_LABEL, QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { quoteTrip, quotesOfOwner, type QuoteOwnerRef } from "@/lib/domain/quote-owner";
import { quotesEnabled } from "@/lib/features";
import { quoteForBooking } from "@/lib/quote-booking";
import { canMessageCustomer, canEditSupplierRates, canManageCatalog, canEditBookingPrice, canEditBookingQuotes, canEditQuotes, canManageTours, canQuickCreateOption, canViewBookingQuotes, canViewQuotes, can, isSalesTeam } from "@/lib/rbac";
import { activeTourCount } from "@/lib/data/tours";
import { citiesData } from "@/lib/data/cities";
import { fmtDate } from "@/lib/domain/dates";
import { bookingQuoteUrl, bookingUrl, leadQuoteUrl, leadUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import { TripView } from "./trip-view";
import { ChooseQuoteButton } from "./choose-quote";
import { ConvertDialog } from "../requests/[id]/request-actions";
import { QuoteEditor, type BookingCtx } from "../quotes/[id]/quote-editor";
import { opsChangesForQuote } from "@/lib/data/booking-quote";
import { SetMainQuoteDialog } from "./set-main-quote";
import { ProgramMismatchBanner } from "./program-mismatch";
import { RevisionPicker } from "./revision-picker";
import { loadBookingForm } from "@/lib/data/booking-form";
import { opsServicesForQuote } from "@/lib/data/quote-copy";
import { formItemFromService, planFormFromQuote } from "@/lib/domain/booking-form";

/** /requests/<id>/quotes/<rv>: lịch sử chào giá trong hồ sơ request; đã chốt thì chỉ xem (sửa chương trình ở booking) */
export async function requestQuoteRoute(id: string, rv: string) {
  const r = (await dbWithCatalog()).requests.find((x) => x.id === id);
  if (!r) notFound();
  return <QuoteView owner={{ requestId: r.id }} rv={rv} />;
}

/** /bookings/<id>/quotes/<rv>: chương trình của booking (chép từ request lúc chốt hoặc soạn trong booking) */
export async function bookingQuoteRoute(id: string, rv: string) {
  const b = (await dbWithCatalog()).bookings.find((x) => x.id === id);
  if (!b) notFound();
  return <QuoteView owner={{ bookingId: b.id }} rv={rv} />;
}

/** Trang soạn 1 bản, nằm trong chuyến đi (thanh chuyến đi bản gọn + dải chọn RV) */
async function QuoteView({ owner, rv }: { owner: { requestId: string } | { bookingId: string }; rv: string }) {
  const user = await requireUser();
  const d = await dbWithCatalog();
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
  const isMain = inBooking && b!.acceptedQuoteId === q.id;
  // Request: bản đã gửi → "Khách chốt"; bản đã chốt → "Convert thành booking" (giá của bản này) / "Bỏ chốt"
  const canChoose = !inBooking && canEdit && user.role !== "MARKETING";
  const chosenQ = !inBooking ? quotes.find((x) => x.status === "ACCEPTED") : undefined;
  const salesList = r ? d.users.filter((u) => isSalesTeam(u) && u.id !== r.salesId).map((u) => ({ id: u.id, name: u.name })) : [];
  /** Booking đã có revision chính khác bản đang xem → dải "Đang xem RVx · revision chính là RVy" */
  const mainQ = inBooking && !isMain && b!.acceptedQuoteId ? quotes.find((x) => x.id === b!.acceptedQuoteId) : undefined;
  const today = todayISO();
  const owner2 = d.users.find((u) => u.id === (inBooking ? b!.salesId : r!.salesId));
  // Soạn tin gửi khách ngay từ báo giá: điều hành / marketing không liên hệ khách
  const canMessage = canEdit && canMessageCustomer(user);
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
  // Đổi revision chính → Booking form cập nhật theo dịch vụ của bản này (xem trước số dòng thêm / đổi / bỏ)
  let formPreview: { added: number; changed: number; removed: number } | undefined;
  if (inBooking && b!.acceptedQuoteId !== q.id && q.pricingMode !== "MANUAL") {
    const { items } = await loadBookingForm(b!.id);
    const incoming = opsServicesForQuote(d, q, d.quoteLines.filter((x) => x.quoteId === q.id), b!.startDate, b!.adults + b!.children, await citiesData())
      .map((s) => { const { sort: _s, ...x } = formItemFromService(s, 0); return x; });
    const plan = planFormFromQuote(items, incoming);
    formPreview = { added: plan.add.length, changed: plan.update.filter((u) => Object.keys(u.patch).some((k) => k !== "quoteLineId")).length, removed: plan.remove.length };
  }
  // Booking: so với bản đã gửi điều hành (Tính giá) + bản khách đã xác nhận / đã gửi (Chương trình)
  let bookingCtx: BookingCtx | undefined;
  if (inBooking) {
    const main = d.quotes.find((x) => x.id === b!.acceptedQuoteId);
    const others = quotes.filter((x) => x.id !== q.id && x.status !== "DRAFT" && x.status !== "DECLINED");
    const base = others.filter((x) => x.customerConfirmedAt).sort((a, z) => z.revision - a.revision)[0]
      ?? (main && main.id !== q.id ? main : undefined)
      ?? others.sort((a, z) => z.revision - a.revision)[0];
    bookingCtx = {
      bookingNo: b!.bookingNo,
      isMain,
      mainRevision: main?.revision,
      opsSent: b!.opsStatus !== "NOT_SENT",
      soldVnd: sellingPrice(b!),
      // Booking tính bằng USD: lấy thẳng giá USD; VND: quy theo tỷ giá của báo giá
      soldTotalUsd: b!.currency === "USD" ? sellingPriceRaw(b!) : q.usdRate ? sellingPrice(b!) / q.usdRate : 0,
      mainCost: main && main.id !== q.id ? main.totalCost : undefined,
      changes: await opsChangesForQuote(d, q, b!, await citiesData()),
      opsHref: bookingUrl(b!, "ops"),
      base: base ? {
        revision: base.revision,
        label: base.customerConfirmedAt ? `khách xác nhận ${fmtDate(base.customerConfirmedAt.slice(0, 10)).slice(0, 5)}` : base.id === main?.id ? "bản chính" : "đã gửi khách",
        href: url(base.revision),
        days: d.quoteDays.filter((x) => x.quoteId === base.id),
        lines: d.quoteLines.filter((x) => x.quoteId === base.id).map((l) => ({ dayNo: l.dayNo, category: l.category, name: l.name, productId: l.productId, unit: l.unit, times: l.times })),
        blocks: d.quoteBlocks.filter((x) => x.quoteId === base.id).map((x) => ({ kind: x.kind, title: x.title, bodyEn: x.bodyEn })),
        introEn: base.introEn,
      } : undefined,
    };
  }
  // Giá theo bản này, quy sang tiền tệ booking để so với giá bán
  const newPrice = inBooking ? pricesInBooking(b!, quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id))) : undefined;

  // Danh mục gửi xuống màn soạn: bỏ cột thừa, chỉ giá chuẩn còn hiệu lực từ ~1 tháng trước ngày đi / hôm nay
  const usedIds = new Set(d.quoteLines.filter((l) => l.quoteId === q.id && l.productId).map((l) => l.productId!));
  const stars = supplierStars(d.suppliers);
  const editorProducts = d.products.filter((p) => p.active || usedIds.has(p.id)).map((p) => slimProduct(p, stars));
  const editorPrices = slimPrices(d.productPrices, addDays(q.startDate && q.startDate < today ? q.startDate : today, -31), new Set(editorProducts.map((p) => p.id)));

  const inner = (
    <>
        <QuoteEditor
          key={`${q.id}-${q.status}`}
          quote={q}
          initialDays={d.quoteDays.filter((x) => x.quoteId === q.id)}
          initialLines={d.quoteLines.filter((x) => x.quoteId === q.id)}
          initialBlocks={d.quoteBlocks.filter((x) => x.quoteId === q.id)}
          library={d.contentBlocks}
          products={packRows(editorProducts)}
          prices={packRows(editorPrices)}
          editable={editable}
          canRevise={canEdit}
          margins={d.settings}
          tripHref={inBooking ? bookingUrl(b!, "quotes") : leadUrl(r!, "quotes")}
          customerName={customerName}
          messaging={messaging}
          validUntilDefault={quoteValidUntil(undefined, q.sentAt ?? today, d.settings.quoteValidDays ?? 14)}
          dayTourCount={editable ? await activeTourCount() : 0}
          cities={await citiesData()}
          canSaveAsTour={canManageTours(user) && canEdit}
          canQuickOption={canQuickCreateOption(user)}
          catalogEdit={editable ? { all: canManageCatalog(user), supplier: canEditSupplierRates(user) } : undefined}
          bookingCtx={bookingCtx}
          opsServices={inBooking
            ? d.services.filter((x) => x.bookingId === b!.id).map((x) => ({ quoteLineId: x.quoteLineId, productId: x.productId, description: x.description, date: x.date, status: x.status, pendingAction: x.pendingAction }))
            : undefined}
          revisionPicker={
            <RevisionPicker
              key="rv"
              canRename={canEdit}
              listHref={inBooking ? bookingUrl(b!, "quotes") : leadUrl(r!, "quotes")}
              options={quotes.map((x) => ({
                id: x.id,
                name: x.revName,
                price: x.pricePerPaxUsd > 0 ? `USD ${x.pricePerPaxUsd.toLocaleString("en-US")}` : undefined,
                revision: x.revision,
                href: url(x.revision),
                current: x.id === q.id,
                manual: x.pricingMode === "MANUAL",
                label: inBooking && b!.acceptedQuoteId === x.id ? "Bản chính" : x.customerConfirmedAt ? "Khách xác nhận" : (inBooking ? BOOKING_QUOTE_STATUS_LABEL : QUOTE_STATUS_LABEL)[x.status],
              }))}
            />
          }
          notice={mainQ ? (
            <div key="notice" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/60 px-3 py-2 text-sm">
              <span>Đang xem <b>RV{q.revision}</b> · revision chính là <Link href={url(mainQ.revision)} className="font-medium underline-offset-2 hover:underline">RV{mainQ.revision}</Link> <span className="text-muted-foreground">(Booking form tạo từ RV{mainQ.revision})</span></span>
              {canEdit && q.status !== "DECLINED" && <SetMainQuoteDialog
                compact
                quoteId={q.id}
                revision={q.revision}
                current={{ landTourVN: b!.landTourVN, landTourIntl: b!.landTourIntl, airfare: b!.airfare }}
                next={newPrice ? { landTourVN: newPrice.landTourVN, landTourIntl: newPrice.landTourIntl, airfare: newPrice.airfare } : undefined}
                currency={b!.currency}
                canPrice={canEditBookingPrice(user, b!)}
                form={formPreview}
                locks={q.status === "DRAFT"}
              />}
            </div>
          ) : isMain ? <ProgramMismatchBanner key="notice" b={b!} /> : undefined}
          // Request: bản đã gửi → "Khách chốt"; bản đã chốt → "Convert thành booking" (cùng hộp thoại với "Tạo booking" ở đầu trang)
          acceptSlot={
            !inBooking ? (canChoose && q.status === "SENT" ? (
              <ChooseQuoteButton id={q.id} revision={q.revision} chosenRevision={chosenQ?.revision} on />
            ) : canChoose && q.status === "ACCEPTED" ? (
              <>
                <ChooseQuoteButton id={q.id} revision={q.revision} on={false} />
                <ConvertDialog
                  usdRate={d.settings.usdRate}
                  r={r!}
                  label="Convert thành booking"
                  sales={salesList}
                  owner={owner2 ? { tag: owner2.codeTag, salesCode: owner2.salesCode } : undefined}
                  assignable={r!.salesId ? undefined : can(user, "request.assign") ? d.users.filter((u) => isSalesTeam(u)).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode })) : [{ id: user.id, name: user.name, tag: user.codeTag, salesCode: user.salesCode }]}
                  today={today}
                  showSource
                  fromQuote={quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id))}
                />
              </>
            ) : null)
            : isMain || mainQ ? (
              null
            ) : inBooking && canEdit && q.status !== "DECLINED" ? (
              <SetMainQuoteDialog
                quoteId={q.id}
                revision={q.revision}
                current={{ landTourVN: b!.landTourVN, landTourIntl: b!.landTourIntl, airfare: b!.airfare }}
                next={newPrice ? { landTourVN: newPrice.landTourVN, landTourIntl: newPrice.landTourIntl, airfare: newPrice.airfare } : undefined}
                currency={b!.currency}
                canPrice={canEditBookingPrice(user, b!)}
                form={formPreview}
                locks={q.status === "DRAFT"}
              />
            ) : null
          }
        />
    </>
  );
  // Trong booking: đầu trang + thanh chuyến đi là khung chung (bookings/[id]/layout.tsx)
  if (inBooking) return inner;
  // Request: cụm đầu trang + hàng mục giống các mục khác của hồ sơ request
  return <TripView id={r!.id} section="quotes" scope="request" content={inner} />;
}
