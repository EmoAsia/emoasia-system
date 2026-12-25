import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { dbWithCatalog, pricesByProduct, productGroupIndex } from "@/lib/data/repo";
import { activeTourCount, tourDetail } from "@/lib/data/tours";
import { citiesData } from "@/lib/data/cities";
import { catalogCost } from "@/lib/domain/catalog";
import { addDays, todayISO } from "@/lib/domain/dates";
import { slimPrices, slimProduct, supplierStars } from "@/lib/domain/catalog-slim";
import { packRows } from "@/lib/pack-rows";
import { defaultMargins, type Quote } from "@/lib/domain/quote";
import { linesFromTour, tourDayCount } from "@/lib/domain/tour";
import { quotesEnabled } from "@/lib/features";
import { canEditQuotes, canManageTours, canQuickCreateOption, canViewTours } from "@/lib/rbac";
import { fmtDate } from "@/lib/domain/dates";
import { requireUser } from "@/lib/session";
import { QuoteEditor } from "../../quotes/[id]/quote-editor";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  return { title: (canViewTours(user) && (await tourDetail((await params).id))?.tour.name) || "Tour mẫu" };
}

/** Số khách / ngày đến mặc định để xem thử giá của tour */
const PREVIEW_PAX = 2;

export default async function TourPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await dbWithCatalog();
  if (!quotesEnabled(d.settings) || !canViewTours(user)) notFound();
  const t = await tourDetail(id);
  if (!t) notFound();
  const start = addDays(todayISO(), 30);
  const groupIndex = productGroupIndex(d.products);
  const nDays = tourDayCount(t.tour.durationDays);
  const usedIds = new Set(t.lines.map((l) => l.productId).filter((x): x is string => !!x));
  const byProduct = pricesByProduct(d.productPrices);
  const pricesOf = (pid: string) => byProduct.get(pid) ?? [];
  const stars = supplierStars(d.suppliers);
  const editorProducts = d.products.filter((p) => p.active || usedIds.has(p.id)).map((p) => slimProduct(p, stars));
  // Bản xem thử dựng từ tour (không lưu): số lượng tự tính theo PREVIEW_PAX, giá vốn theo ngày đến
  const lines = linesFromTour(t.lines, nDays, {
    pax: PREVIEW_PAX, rooms: 1,
    priceOf: (pid, unit, dayNo, nights) => catalogCost(pricesOf(pid), unit, dayNo ? addDays(start, dayNo - 1) : start, { usdRate: d.settings.usdRate, pax: PREVIEW_PAX, nights, oldPct: d.settings.oldPricePct }),
    groupOf: (pid) => groupIndex.get(pid),
    vehicleRules: d.settings.vehicleRules,
  });
  const quote: Quote = {
    id: t.tour.id, requestId: "", revision: 0, status: "DRAFT", title: t.tour.name, startDate: start, adults: PREVIEW_PAX, children: 0, rooms: 1,
    ...defaultMargins(PREVIEW_PAX, d.settings), usdRate: d.settings.usdRate, note: t.tour.note,
    totalCost: 0, totalPrice: 0, pricePerPax: 0, pricePerPaxUsd: 0, createdAt: t.tour.createdAt ?? "", updatedAt: t.tour.updatedAt ?? "",
    introEn: t.tour.introEn, coverImageUrl: t.tour.coverImageUrl, pricingMode: "CATALOG", currency: "USD",
  };
  const days = Array.from({ length: nDays }, (_, i) => t.days.find((x) => x.dayNo === i + 1) ?? { dayNo: i + 1 });
  const editable = canManageTours(user);
  // Tour đang dùng ở đâu: báo giá chép từ tour (request / booking), request còn bản nháp
  const used = d.quotes.filter((x) => x.sourceTourProductId === t.tour.id);
  const usage = {
    requests: new Set(used.filter((x) => x.requestId).map((x) => x.requestId)).size,
    bookings: new Set([...used.filter((x) => x.bookingId).map((x) => x.bookingId), ...d.bookings.filter((b) => used.some((x) => x.requestId && x.requestId === b.requestId)).map((b) => b.id)]).size,
    drafts: new Set(used.filter((x) => x.requestId && x.status === "DRAFT").map((x) => x.requestId)).size,
  };
  // "Dùng cho request…": request đang mở mà người dùng soạn báo giá được
  const requestOptions = d.requests
    .filter((r) => !r.bookingId && r.status !== "LOST" && r.status !== "WON" && canEditQuotes(user, r))
    .sort((a, z) => (z.receivedAt ?? "").localeCompare(a.receivedAt ?? ""))
    .slice(0, 200)
    .map((r) => ({ id: r.id, label: [r.code, r.customerName, r.travelStart ? fmtDate(r.travelStart) : null].filter(Boolean).join(" · ") }));
  return (
    <>
      <PageHeader title={t.tour.name} crumbs={[{ href: "/tours", label: "Tour mẫu" }]} />
      <PageBody>
        <QuoteEditor
          key={`${t.tour.id}-${t.tour.updatedAt}`}
          quote={quote}
          initialDays={days}
          initialLines={lines}
          initialBlocks={t.blocks.map((b) => ({ kind: b.kind, title: b.title, bodyEn: b.bodyEn, sort: b.sort }))}
          library={d.contentBlocks}
          products={packRows(editorProducts)}
          prices={packRows(slimPrices(d.productPrices, addDays(todayISO(), -31), new Set(editorProducts.map((p) => p.id))))}
          editable={editable}
          canRevise={false}
          margins={d.settings}
          tripHref="/tours"
          tourMode={{ tour: t.tour, usage, requestOptions }}
          canQuickOption={canQuickCreateOption(user)}
          dayTourCount={editable ? Math.max(0, (await activeTourCount()) - (t.tour.active ? 1 : 0)) : 0}
          dayToursExclude={t.tour.id}
          cities={await citiesData()}
        />
      </PageBody>
    </>
  );
}
