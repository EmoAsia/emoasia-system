import { Upload } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { pickTab } from "@/lib/tabs";
import { dbWithCatalog } from "@/lib/data/repo";
import { REGION_LABEL, UNIT_LABEL, priceFor, priceVnd, standardPrices, type Product, type ProductPrice } from "@/lib/domain/catalog";
import { CATALOG_TABS, catalogServices, catalogTabOf, foldText, optionLabelOf, seasonPrices } from "@/lib/domain/catalog-grid";
import { money } from "@/lib/format";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { canExportCatalog, canManageCatalog, canReviewOptions, canViewCatalog, canViewSuppliers, canViewTransport } from "@/lib/rbac";
import { TransportPanel } from "./transport/transport-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ClipboardCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { AutoTagCitiesButton, CityDialog, CopyYearButton, PriceLookupDialog, ProductDialog, ServicesTable, type ServiceRow } from "./catalog-client";
import { RoomRatesTable, RouteRatesTable, type RoomGroup, type RoomRow, type RouteRateRow } from "./rate-tables";
import { citiesData } from "@/lib/data/cities";
import { packRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";

export const metadata = { title: "Dịch vụ & giá" };
export const dynamic = "force-dynamic";

const TABS = [...CATALOG_TABS.map((t) => t.key), "cities"];

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ tab?: string; sub?: string; q?: string }> }) {
  const user = await requireUser();
  if (!canViewCatalog(user)) notFound();
  const [d, cities] = await Promise.all([dbWithCatalog(), citiesData()]);
  const cityName = new Map(cities.map((c) => [c.id, c.nameEn]));
  const today = todayISO();
  const manage = canManageCatalog(user);
  const sp = await searchParams;
  const rawTab = sp.tab;
  // Nhà cung cấp đã tách thành trang riêng (D22)
  if (rawTab === "suppliers") redirect("/suppliers");
  const tab = pickTab(rawTab, TABS);
  const initialQ = sp.q?.slice(0, 100);
  const sup = new Map(d.suppliers.map((s) => [s.id, s.name]));
  const supplierOpts = d.suppliers.map(({ id, name, active }) => ({ id, name, active }));
  const byProduct = new Map<string, ProductPrice[]>();
  for (const p of standardPrices(d.productPrices)) {
    const xs = byProduct.get(p.productId);
    if (xs) xs.push(p);
    else byProduct.set(p.productId, [p]);
  }

  const services = catalogServices(d.products);
  const priceToday = (p: Product) => {
    const ps = byProduct.get(p.id) ?? [];
    const general = ps.filter((x) => x.minPax === undefined && x.maxPax === undefined && x.dayType !== "WEEKEND");
    return priceFor(general.length ? general : ps, p.unit, today);
  };
  const inTab = new Map(CATALOG_TABS.map((t) => [t.key, services.filter((s) => catalogTabOf(s.main.category).key === t.key)]));
  const mine = inTab.get(tab) ?? [];
  const others = CATALOG_TABS.filter((t) => t.key !== tab).map((t) => ({ key: t.key, label: t.label, names: tab === "cities" ? [] : inTab.get(t.key)!.filter((s) => s.active).map((s) => s.name) }));
  const txt = (x?: ProductPrice) => (x ? `${money(x.cost)}${x.currency === "USD" ? " USD" : ""}` : "");
  const byTab = tab === "hotels" || tab === "cruises";
  const roomGroups: RoomGroup[] = [];
  const roomRows: RoomRow[] = [];
  if (byTab) {
    const starOf = new Map(d.suppliers.map((s) => [s.id, s.star]));
    for (const s of [...mine].sort((a, b) => a.name.localeCompare(b.name, "vi"))) {
      const g = roomGroups.length;
      let low: ProductPrice | undefined;
      for (const o of s.options) {
        const x = seasonPrices(byProduct.get(o.id) ?? [], today);
        const n = x.NORMAL.main;
        if (o.active && n && n.cost > 0 && (!low || priceVnd(n, d.settings.usdRate) < priceVnd(low, d.settings.usdRate))) low = n;
        const kept = x.NORMAL.main ?? x.PEAK.main ?? x.TET.main;
        roomRows.push({
          id: o.id, g, label: optionLabelOf(o, s.name), normal: txt(n), weekend: txt(x.NORMAL.weekend), peak: txt(x.PEAK.main), tet: txt(x.TET.main),
          period: kept ? `${kept.validFrom > today ? `từ ${fmtDate(kept.validFrom)} ` : ""}đến ${fmtDate(kept.validTo)}` : (byProduct.get(o.id)?.length ? "giá hết hạn" : "chưa có giá"),
          more: x.NORMAL.more + x.PEAK.more + x.TET.more, warn: !!o.needsReview, active: o.active,
        });
      }
      const m = s.main;
      const supName = m.supplierId ? sup.get(m.supplierId) ?? "" : "";
      const star = m.supplierId ? starOf.get(m.supplierId) : undefined;
      roomGroups.push({
        id: m.id, name: s.name, region: m.region ?? "", star: star ? String(star) : "", supplierId: m.supplierId ?? "",
        city: [...new Set(s.options.flatMap((o) => o.cityIds ?? []))].map((id) => cityName.get(id)).filter(Boolean).join(", "),
        supplier: supName && foldText(supName) !== foldText(s.name) ? supName : "", from: txt(low), active: s.active,
      });
    }
  }
  const routeRows: RouteRateRow[] = tab !== "transport" ? [] : mine.filter((s) => s.active).map((s) => {
    const live = s.options.filter((o) => o.active);
    const at = (n: number) => txt(live.filter((o) => o.vehicleSeats === n).map(priceToday).find(Boolean));
    const rest = live.filter((o) => !o.vehicleSeats || ![7, 16, 29, 35, 45].includes(o.vehicleSeats));
    return {
      id: s.main.id, name: s.name, region: s.main.region ? REGION_LABEL[s.main.region] : "", km: s.main.km ?? null,
      s7: at(7), s16: at(16), s29: at(29), s35: at(35), s45: at(45),
      other: rest.map((o) => [optionLabelOf(o, s.name), txt(priceToday(o))].filter(Boolean).join(" ")).join(" · "),
      per: s.main.unit === "VEHICLE_TRIP" ? "" : `/ ${UNIT_LABEL[s.main.unit].toLowerCase()}`, auto: !!(s.main.transportRouteId || s.main.transportFee),
    };
  }).sort((a, b) => a.region.localeCompare(b.region, "vi") || a.name.localeCompare(b.name, "vi"));
  // NCC cung cấp dịch vụ chung (tour ghép, vé…) nằm ở supplier_product
  const linked = new Map<string, string[]>();
  for (const x of d.supplierProducts) if (x.active) linked.set(x.productId, [...(linked.get(x.productId) ?? []), sup.get(x.supplierId) ?? ""]);
  const rows: ServiceRow[] = byTab || tab === "transport" || tab === "cities" ? [] : mine.map((s) => {
    // Dịch vụ ngưng hẳn vẫn hiện số liệu của các lựa chọn đã ngưng
    const live = s.active ? s.options.filter((o) => o.active) : s.options;
    const vnd = (x: ProductPrice) => priceVnd(x, d.settings.usdRate);
    const prices = live.map(priceToday).filter((x): x is ProductPrice => !!x).sort((x, y) => vnd(x) - vnd(y));
    const lo = prices[0];
    const hi = prices.at(-1);
    const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    const text = (x: ProductPrice) => `${money(x.cost)}${x.currency === "USD" ? " USD" : ""}`;
    return {
      id: s.main.id, name: s.name, category: s.main.category, region: s.main.region ?? "", unit: s.main.unit,
      options: live.length, off: s.options.length - live.length,
      labels: s.options.length > 1 ? live.map((o) => optionLabelOf(o, s.name) || "(chưa đặt tên)").join(" · ") : optionLabelOf(s.main, s.name),
      cities: uniq(live.flatMap((o) => o.cityIds ?? []).map((id) => cityName.get(id))).join(", "),
      supplier: uniq(live.flatMap((o) => [o.supplierId ? sup.get(o.supplierId) : undefined, ...(linked.get(o.id) ?? [])])).join(", "),
      current: lo ? vnd(lo) : null, priceText: lo && hi ? (vnd(lo) === vnd(hi) ? text(lo) : `${text(lo)} – ${text(hi)}`) : "",
      noPrice: live.length - prices.length,
      warn: s.options.some((o) => o.active && o.needsReview) ? "Cần rà (tạo nhanh)" : "", active: s.active ? "yes" : "no",
      auto: !!(s.main.transportRouteId || s.main.transportFee),
    };
  });
  const review = d.products.filter((p) => p.needsReview && p.active);
  // Dịch vụ còn lựa chọn chưa gắn thành phố (trừ dịch vụ chung không có vùng)
  const untagged = services.filter((s) => s.options.some((p) => p.active && p.region && !p.cityIds?.length)).length;
  const years = [...new Set(d.productPrices.map((p) => Number(p.validFrom.slice(0, 4))))].sort();
  const lastYear = years.at(-1) ?? Number(today.slice(0, 4));

  return (
    <>
      <PageHeader info={<>Giá vốn của từng dịch vụ theo thời kỳ — nguồn để báo giá. {manage ? "Bạn được sửa dịch vụ và giá." : "Chỉ Quản lý hoặc Admin được sửa dịch vụ và giá."}</>}
        title="Dịch vụ & giá"
        actions={<><PriceLookupDialog today={today} />{canExportCatalog(user) && <Button asChild variant="outline" size="sm"><Link href="/catalog/import"><Upload /> Import / xuất</Link></Button>}{manage && <><CopyYearButton from={lastYear} /><ProductDialog suppliers={supplierOpts} cities={cities} /></>}</>}
      />
      <PageBody>
        {canReviewOptions(user) && review.length > 0 && (
          <Alert>
            <ClipboardCheck />
            <AlertTitle>{review.length} lựa chọn tạo nhanh từ báo giá cần rà<InfoTip>Sales tạo khi soạn báo giá (hạng phòng, loại xe… chưa có). Mở từng lựa chọn: sửa tên, bổ sung giá các mùa, rồi bấm “Cần rà ✓”. Trùng với lựa chọn có sẵn thì chuyển sang Ngưng dùng.</InfoTip></AlertTitle>
            <AlertDescription>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {review.slice(0, 12).map((p) => <li key={p.id}><Link href={`/catalog/${p.id}`} className="font-medium text-foreground hover:underline">{p.name}</Link></li>)}
                {review.length > 12 && <li>… và {review.length - 12} lựa chọn khác (gõ “cần rà” vào ô tìm)</li>}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <UrlTabs value={tab} first={TABS[0]} navigate>
          <TabsList className="max-w-full justify-start overflow-x-auto">
            {CATALOG_TABS.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label} ({inTab.get(t.key)!.filter((s) => s.active).length})</TabsTrigger>)}
            <TabsTrigger value="cities">Thành phố ({cities.length})</TabsTrigger>
          </TabsList>
          {/* Chỉ dựng tab đang mở (tab khác tải khi bấm — UrlTabs navigate) */}
          {byTab && (
            <TabsContent value={tab}>
              <RoomRatesTable key={`${tab}-${initialQ ?? ""}`} groups={packRows(roomGroups)} rooms={packRows(roomRows)} noun={tab === "hotels" ? "khách sạn" : "tàu"} room={tab === "hotels" ? "loại phòng" : "loại cabin"}
                others={others} initialQ={initialQ} supplierHref={canViewSuppliers(user)} />
            </TabsContent>
          )}
          {tab === "transport" && (
            <TabsContent value="transport">
              {canViewTransport(user)
                ? <TransportPanel user={user} sub={sp.sub} prices={<RouteRatesTable key={initialQ ?? ""} rows={packRows(routeRows)} others={others} initialQ={initialQ} />} />
                : <RouteRatesTable key={initialQ ?? ""} rows={packRows(routeRows)} others={others} initialQ={initialQ} />}
            </TabsContent>
          )}
          {["join", "tickets", "other"].includes(tab) && (
            <TabsContent value={tab}>
              <ServicesTable key={`${tab}-${initialQ ?? ""}`} tab={tab} one={tab !== "other"} supplierGap={tab === "join"} others={others} initialQ={initialQ}
                packed={packRows(rows)} suppliers={[...new Set(rows.map((r) => r.supplier).filter(Boolean))].sort()} />
            </TabsContent>
          )}
          <TabsContent value="cities" className="space-y-3">
            {tab === "cities" && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {untagged > 0 ? <>Còn <b>{untagged}</b> dịch vụ chưa gắn thành phố</> : "Mọi dịch vụ đã gắn thành phố"}
                <InfoTip>Điểm đến dùng chung: mỗi ngày của báo giá / tour chọn 1 thành phố (nơi nghỉ đêm), dịch vụ lọc theo thành phố đó. Dịch vụ chưa gắn thành phố được lọc theo vùng; dịch vụ chung (không có vùng) luôn hiện.</InfoTip>
              </p>
              {manage && <div className="flex gap-2"><AutoTagCitiesButton /><CityDialog /></div>}
            </div>
            <Card className="py-0">
              <CardContent className="overflow-x-auto p-0">
                <Table className="min-w-[44rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Thành phố</TableHead>
                      <TableHead>Vùng</TableHead>
                      <TableHead>Cách viết khác</TableHead>
                      <TableHead className="text-right">Dịch vụ</TableHead>
                      <TableHead className="w-12 pr-4" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cities.map((c) => (
                      <TableRow key={c.id} className={cn(!c.active && "opacity-50")}>
                        <TableCell className="pl-4"><div className="font-medium">{c.nameEn}</div><div className="text-xs text-muted-foreground">{c.nameVi} · {c.code}</div></TableCell>
                        <TableCell>{c.region ? REGION_LABEL[c.region] : "—"}</TableCell>
                        <TableCell className="max-w-80 truncate text-sm text-muted-foreground" title={c.aliases.join(", ")}>{c.aliases.join(", ") || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{services.filter((s) => s.options.some((p) => p.cityIds?.includes(c.id))).length}</TableCell>
                        <TableCell className="pr-4">{manage && <CityDialog c={c} />}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            </>}
          </TabsContent>
        </UrlTabs>
      </PageBody>
    </>
  );
}
