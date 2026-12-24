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
import { effectivePrice, hasPriceClash, listPrice, pricedUntil, REGION_LABEL, UNIT_LABEL, priceVnd, standardPrices, type Product, type EffectivePrice, type ProductPrice } from "@/lib/domain/catalog";
import { CATALOG_TABS, catalogServices, catalogTabOf, foldText, optionLabelOf, seasonPrices } from "@/lib/domain/catalog-grid";
import { money } from "@/lib/format";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { canExportCatalog, canManageCatalog, canReviewOptions, canViewCatalog, canViewSuppliers, canViewTransport } from "@/lib/rbac";
import { StdPanel } from "./transport/std-panel";
import { AddServiceDialog, FlatServices, type FlatRow } from "./flat-client";
import { serviceName } from "@/lib/domain/quote-auto";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ClipboardCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { AutoTagCitiesButton, CopyPricesButton, PriceLookupDialog } from "./catalog-client";
import { RoomRatesTable, type RoomGroup, type RoomRow } from "./rate-tables";
import { citiesData } from "@/lib/data/cities";
import { packRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";

export const metadata = { title: "Dịch vụ & giá" };
export const dynamic = "force-dynamic";

const TABS = CATALOG_TABS.map((t) => t.key);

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
  if (rawTab === "cities") redirect("/settings?tab=lists");
  // Biểu giá, so giá nhà xe chuyển sang Nhà cung cấp › Nhà xe
  if (rawTab === "transport" && sp.sub && canViewTransport(user)) redirect(`/suppliers?tab=transport&sub=${encodeURIComponent(sp.sub)}`);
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
  const oldPct = d.settings.oldPricePct;
  const priceToday = (p: Product): EffectivePrice | undefined => listPrice(byProduct.get(p.id) ?? [], p.unit, today) ?? effectivePrice(byProduct.get(p.id) ?? [], p.unit, today, undefined, { oldPct });
  const inTab = new Map(CATALOG_TABS.map((t) => [t.key, services.filter((s) => catalogTabOf(s.main.category).key === t.key)]));
  const mine = inTab.get(tab) ?? [];
  const others = CATALOG_TABS.filter((t) => t.key !== tab).map((t) => ({ key: t.key, label: t.label, names: inTab.get(t.key)!.filter((s) => s.active).map((s) => s.name) }));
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
        const live = x.NORMAL.main ?? x.PEAK.main ?? x.TET.main;
        // Hết giá mọi mùa → giá cũ mà báo giá đang dùng
        const old = live ? undefined : effectivePrice(byProduct.get(o.id) ?? [], o.unit, today, undefined, { oldPct });
        const n: ProductPrice | undefined = x.NORMAL.main ?? (old?.season === "NORMAL" ? old : undefined);
        if (o.active && n && n.cost > 0 && (!low || priceVnd(n, d.settings.usdRate) < priceVnd(low, d.settings.usdRate))) low = n;
        const kept = x.NORMAL.main ?? x.PEAK.main ?? x.TET.main;
        roomRows.push({
          id: o.id, g, label: optionLabelOf(o, s.name), normal: txt(n), weekend: txt(x.NORMAL.weekend), peak: txt(x.PEAK.main ?? (old?.season === "PEAK" ? old : undefined)), tet: txt(x.TET.main),
          period: kept ? `${kept.validFrom > today ? `từ ${fmtDate(kept.validFrom)} ` : ""}đến ${fmtDate(pricedUntil(byProduct.get(o.id) ?? [], kept))}` : (old ? `đang dùng giá ${old.oldYear}` : "chưa có giá"),
          more: x.NORMAL.more + x.PEAK.more + x.TET.more, warn: !!o.needsReview, old: !!old, unclear: !!o.perPaxUnclear, clash: o.active && hasPriceClash(byProduct.get(o.id) ?? [], today), active: o.active,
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
  // NCC cung cấp dịch vụ chung (tour ghép, vé…) nằm ở supplier_product
  const linked = new Map<string, string[]>();
  for (const x of d.supplierProducts) if (x.active) linked.set(x.productId, [...(linked.get(x.productId) ?? []), sup.get(x.supplierId) ?? ""]);
  const flat = byTab ? [] : d.products.filter((p) => catalogTabOf(p.category).key === tab && !p.transportRouteId);
  const rows: FlatRow[] = flat.map((p) => {
    const ps = (byProduct.get(p.id) ?? []).filter((x) => x.validTo >= today);
    const byPax = ps.some((x) => x.minPax != null || x.maxPax != null);
    const now = priceToday(p);
    const usd = now?.currency === "USD";
    const paxText = byPax ? ps.filter((x) => x.season === "NORMAL" && x.validFrom <= today).sort((a, b) => (a.minPax ?? 9999) - (b.minPax ?? 9999)).map((x) => x.minPax == null && x.maxPax == null ? `còn lại ${money(x.cost)}` : `${x.maxPax == null ? `từ ${x.minPax ?? 1}` : x.minPax === x.maxPax || x.minPax == null ? x.maxPax : `${x.minPax}–${x.maxPax}`} khách ${money(x.cost)}`).join(" · ") : "";
    return {
      id: p.id, name: serviceName(p), category: p.category, region: p.region ?? "", supplier: [...new Set([p.supplierId ? sup.get(p.supplierId) : "", ...(linked.get(p.id) ?? [])])].filter(Boolean).join(", "),
      per: p.perPax && p.perPax > 1 ? `${p.perPax} khách / ${p.unit === "ITEM" ? "chiếc" : UNIT_LABEL[p.unit].toLowerCase()}` : p.unit === "ITEM" ? "Cả đoàn / lần" : ["PAX", "TICKET", "MEAL"].includes(p.unit) ? "Khách" : UNIT_LABEL[p.unit],
      cost: now ? now.cost : null, text: paxText || (now ? `${money(now.cost)}${usd ? " USD" : ""}${now.oldYear ? ` (giá ${now.oldYear})` : ""}` : ""), editable: manage && !byPax && !usd && !now?.oldYear && !p.transportFee,
      warn: !!p.needsReview, active: p.active ? "yes" : "no",
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const review = d.products.filter((p) => p.needsReview && p.active);
  const untagged = mine.filter((s) => s.options.some((p) => p.active && p.region && !p.cityIds?.length)).length;
  const curTab = CATALOG_TABS.find((t) => t.key === tab)!;

  return (
    <>
      <PageHeader info={<>Giá vốn của từng dịch vụ theo thời kỳ — nguồn để báo giá. {manage ? "Bạn được sửa dịch vụ và giá." : "Chỉ Quản lý hoặc Admin được sửa dịch vụ và giá."}</>}
        title="Dịch vụ & giá"
        actions={<><PriceLookupDialog today={today} />{canExportCatalog(user) && <Button asChild variant="outline" size="sm"><Link href="/catalog/import"><Upload /> Import / xuất</Link></Button>}{manage && tab !== "transport" && <CopyPricesButton scope={{ cats: [...curTab.cats] }} what={`cả tab ${curTab.label}`} year={Number(today.slice(0, 4))} />}</>}
      />
      <PageBody>
        {canReviewOptions(user) && review.length > 0 && (
          <Alert>
            <ClipboardCheck />
            <AlertTitle>{review.length} dịch vụ tạo nhanh từ báo giá cần rà<InfoTip>Sales tạo khi soạn báo giá (hạng phòng, loại xe… chưa có). Mở từng dịch vụ: sửa tên, bổ sung giá các mùa, rồi bấm “Cần rà ✓”. Trùng với dịch vụ có sẵn thì chuyển sang Ngưng dùng.</InfoTip></AlertTitle>
            <AlertDescription>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {review.slice(0, 12).map((p) => <li key={p.id}><Link href={`/catalog/${p.id}`} className="font-medium text-foreground hover:underline">{p.name}</Link></li>)}
                {review.length > 12 && <li>… và {review.length - 12} dịch vụ khác (gõ “cần rà” vào ô tìm)</li>}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <UrlTabs value={tab} first={TABS[0]} navigate>
          <TabsList className="max-w-full justify-start overflow-x-auto">
            {CATALOG_TABS.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label} ({inTab.get(t.key)!.filter((s) => s.active).length})</TabsTrigger>)}
          </TabsList>
          {/* Chỉ dựng tab đang mở (tab khác tải khi bấm — UrlTabs navigate) */}
          {byTab && (
            <TabsContent value={tab} className="space-y-3">
              {manage && untagged > 0 && <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><span><b>{untagged}</b> {tab === "hotels" ? "khách sạn" : "tàu"} chưa gắn thành phố</span><AutoTagCitiesButton /></div>}
              <RoomRatesTable key={`${tab}-${initialQ ?? ""}`} groups={packRows(roomGroups)} rooms={packRows(roomRows)} noun={tab === "hotels" ? "khách sạn" : "tàu"} room={tab === "hotels" ? "loại phòng" : "loại cabin"}
                others={others} initialQ={initialQ} supplierHref={canViewSuppliers(user)} copyYear={manage ? Number(today.slice(0, 4)) : undefined} />
            </TabsContent>
          )}
          {!byTab && (
            <TabsContent value={tab} className="space-y-4">
              {tab === "transport" && <StdPanel user={user} products={d.products} priceOf={(p) => { const x = priceToday(p); return x ? priceVnd(x, d.settings.usdRate) : undefined; }} others={others} initialQ={initialQ} />}
              {(tab !== "transport" || rows.length > 0) && (
                <>
                  {tab === "transport" && <h2 className="pt-2 font-semibold">Dịch vụ xe khác, không theo tuyến</h2>}
                  <FlatServices key={`${tab}-${initialQ ?? ""}`} tab={tab} cats={CATALOG_TABS.find((t) => t.key === tab)!.cats} packed={packRows(rows)} others={others} initialQ={tab === "transport" ? undefined : initialQ}
                    add={manage && tab !== "transport" ? <AddServiceDialog cats={CATALOG_TABS.find((t) => t.key === tab)!.cats} suppliers={supplierOpts.filter((x) => x.active)} /> : undefined} />
                </>
              )}
            </TabsContent>
          )}
        </UrlTabs>
      </PageBody>
    </>
  );
}
