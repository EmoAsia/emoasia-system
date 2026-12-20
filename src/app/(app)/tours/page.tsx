import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { dbWithCatalog } from "@/lib/data/repo";
import { citiesData } from "@/lib/data/cities";
import { toursData } from "@/lib/data/tours";
import { REGIONS, REGION_LABEL } from "@/lib/domain/catalog";
import { priceFor, type ProductPrice } from "@/lib/domain/catalog";
import { addDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { defaultMargins } from "@/lib/domain/quote";
import { groupProducts } from "@/lib/domain/quote-auto";
import { durationLabel, isDayTour, normRegions, regionsLabel, tourDayCount, tourPriceGrid, type TourProduct } from "@/lib/domain/tour";
import { quotesEnabled } from "@/lib/features";
import { canManageTours, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CreateTourButton } from "./create-tour-button";
import { ToursList, type TourRow } from "./tours-list";

export const metadata = { title: "Tour mẫu" };
export const dynamic = "force-dynamic";

export default async function ToursPage({ searchParams }: { searchParams: Promise<{ mien?: string; loai?: string }> }) {
  const sp = await searchParams;
  const mien = normRegions((sp.mien ?? "").split(","))[0] ?? "";
  const loai = sp.loai === "multi" || sp.loai === "day" ? sp.loai : "";
  const user = await requireUser();
  const d = await dbWithCatalog();
  if (!quotesEnabled(d.settings) || !canViewTours(user)) notFound();
  const [t, cities] = await Promise.all([toursData(), citiesData()]);
  const cityName = new Map(cities.map((c) => [c.id, c.nameEn]));
  const requestsBy = new Map<string, number>();
  for (const r of d.requests) if (r.tourProductId) requestsBy.set(r.tourProductId, (requestsBy.get(r.tourProductId) ?? 0) + 1);
  const quotesBy = new Map<string, number>();
  for (const q of d.quotes) if (q.sourceTourProductId) quotesBy.set(q.sourceTourProductId, (quotesBy.get(q.sourceTourProductId) ?? 0) + 1);

  // Giá: tính trực tiếp từ danh mục (không lưu), ngày đến = hôm nay + 30, đoàn 2 và 10 khách
  const start = addDays(todayISO(), 30);
  const groupIndex = new Map(groupProducts(d.products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const pricesBy = new Map<string, ProductPrice[]>();
  for (const x of d.productPrices) pricesBy.set(x.productId, [...(pricesBy.get(x.productId) ?? []), x]);
  const priceOf = (x: TourProduct) => {
    const lines = t.lines.filter((l) => l.tourProductId === x.id);
    if (lines.length === 0) return undefined;
    const [hi, lo] = tourPriceGrid(lines, tourDayCount(x.durationDays), {
      paxList: [2, 10],
      priceOf: (pid, unit, dayNo, n) => priceFor(pricesBy.get(pid) ?? [], unit, dayNo ? addDays(start, dayNo - 1) : start, n)?.cost,
      groupOf: (pid) => groupIndex.get(pid),
      margins: (n) => defaultMargins(n, d.settings),
      usdRate: d.settings.usdRate,
      vehicleRules: d.settings.vehicleRules,
    });
    return {
      usdLo: lo.pricePerPaxUsd, usdHi: hi.pricePerPaxUsd, vndLo: lo.pricePerPax, vndHi: hi.pricePerPax,
      missing: Math.max(lo.missing, hi.missing),
    };
  };
  const citiesOf = (x: TourProduct) => {
    const out: string[] = [];
    for (const day of t.days.filter((y) => y.tourProductId === x.id).sort((a, b) => a.dayNo - b.dayNo)) {
      const n = day.cityId ? cityName.get(day.cityId) : undefined;
      if (n && out[out.length - 1] !== n) out.push(n);
    }
    return out;
  };

  const rows: TourRow[] = t.tours.map((x) => ({
    id: x.id,
    name: x.name,
    code: x.code ?? "",
    active: x.active,
    cities: citiesOf(x),
    duration: durationLabel(x.durationDays),
    isDay: isDayTour(x),
    regions: x.regions ?? [],
    regionsLabel: x.regions?.length ? regionsLabel(x.regions, false) : "",
    services: t.lines.filter((l) => l.tourProductId === x.id).length,
    requests: requestsBy.get(x.id) ?? 0,
    quotes: quotesBy.get(x.id) ?? 0,
    price: priceOf(x),
  }));
  const present = REGIONS.filter((r) => t.tours.some((x) => x.regions?.includes(r))).map((r) => ({ id: r, label: REGION_LABEL[r] }));
  const activeCount = t.tours.filter((x) => x.active).length;
  const reqCount = [...requestsBy.values()].reduce((s, n) => s + n, 0);

  return (
    <>
      <PageHeader
        title="Tour mẫu"
        actions={canManageTours(user) ? <CreateTourButton /> : undefined}
        info="Tour nhiều ngày: request chọn ở ô Ref package → báo giá đầu tiên chép sẵn lịch trình, nội dung và dịch vụ. Mọi tour (kể cả ½ / 1 ngày) dùng được với nút “Chèn từ tour” ở từng ngày của báo giá / tour khác. Tạo nhanh: mở 1 báo giá đã soạn → “Lưu thành tour mẫu”."
      />
      <PageBody>
        <ToursList
          rows={rows}
          regions={present}
          initialRegion={mien}
          initialLen={loai}
          summary={`${activeCount} tour đang dùng · ${reqCount} request chọn tour`}
          priceInfo={`Giá / khách đoàn 10 → 2 khách, phòng đôi, ngày đến ${fmtDate(start)}, % lợi nhuận tối thiểu theo cỡ đoàn. * = có dịch vụ chưa có giá vốn.`}
        />
      </PageBody>
    </>
  );
}
