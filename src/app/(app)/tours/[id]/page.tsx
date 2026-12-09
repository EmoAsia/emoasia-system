import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { tourBlocksData, tourDetail } from "@/lib/data/tours";
import { citiesData } from "@/lib/data/cities";
import { priceFor } from "@/lib/domain/catalog";
import { addDays, todayISO } from "@/lib/domain/dates";
import { defaultMargins, type Quote } from "@/lib/domain/quote";
import { groupProducts } from "@/lib/domain/quote-auto";
import { linesFromTour, tourDayCount } from "@/lib/domain/tour";
import { quotesEnabled } from "@/lib/features";
import { canManageTours, canQuickCreateOption, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { QuoteEditor } from "../../quotes/[id]/quote-editor";

export const dynamic = "force-dynamic";

/** Số khách / ngày đến mặc định để xem thử giá của tour */
const PREVIEW_PAX = 2;

export default async function TourPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings) || !canViewTours(user)) notFound();
  const t = await tourDetail(id);
  if (!t) notFound();
  const start = addDays(todayISO(), 30);
  const groupIndex = new Map(groupProducts(d.products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const nDays = tourDayCount(t.tour.durationDays);
  // Bản xem thử dựng từ tour (không lưu): số lượng tự tính theo PREVIEW_PAX, giá vốn theo ngày đến
  const lines = linesFromTour(t.lines, nDays, {
    pax: PREVIEW_PAX, rooms: 1,
    priceOf: (pid, unit, dayNo) => priceFor(d.productPrices.filter((x) => x.productId === pid), unit, dayNo ? addDays(start, dayNo - 1) : start, PREVIEW_PAX)?.cost,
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
          products={d.products.filter((p) => p.active || t.lines.some((l) => l.productId === p.id))}
          prices={d.productPrices}
          editable={editable}
          canRevise={false}
          margins={d.settings}
          tripHref="/tours"
          tourMode={{ tour: t.tour }}
          canQuickOption={canQuickCreateOption(user)}
          dayTours={editable ? (await tourBlocksData()).filter((x) => x.tour.id !== t.tour.id) : undefined}
          cities={await citiesData()}
        />
      </PageBody>
    </>
  );
}
