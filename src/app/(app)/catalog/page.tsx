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
import { REGION_LABEL, priceFor, standardPrices, type ProductPrice } from "@/lib/domain/catalog";
import { todayISO } from "@/lib/domain/dates";
import { canExportCatalog, canManageCatalog, canReviewOptions, canViewCatalog, canViewTransport } from "@/lib/rbac";
import { TransportPanel } from "./transport/transport-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ClipboardCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { AutoTagCitiesButton, CityDialog, CopyYearButton, PriceLookupDialog, ProductDialog, ProductsTable, type ProductRow } from "./catalog-client";
import { citiesData } from "@/lib/data/cities";
import { packRows } from "@/lib/pack-rows";
import { cn } from "@/lib/utils";

export const metadata = { title: "Danh mục & giá" };
export const dynamic = "force-dynamic";

const TABS = ["products", "transport", "cities"] as const;

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ tab?: string; sub?: string }> }) {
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
  const picked = pickTab(rawTab, TABS);
  const tab = picked === "transport" && !canViewTransport(user) ? "products" : picked;
  const sup = new Map(d.suppliers.map((s) => [s.id, s.name]));
  const supplierOpts = d.suppliers.map(({ id, name, active }) => ({ id, name, active }));
  const byProduct = new Map<string, ProductPrice[]>();
  for (const p of standardPrices(d.productPrices)) {
    const xs = byProduct.get(p.productId);
    if (xs) xs.push(p);
    else byProduct.set(p.productId, [p]);
  }

  const rows: ProductRow[] = tab !== "products" ? [] : d.products.map((p) => {
    const ps = byProduct.get(p.id) ?? [];
    const general = ps.filter((x) => x.minPax === undefined && x.maxPax === undefined && x.dayType !== "WEEKEND");
    const cur = priceFor(general.length ? general : ps, p.unit, today);
    return {
      id: p.id, name: p.name, vehicle: p.vehicle, category: p.category, region: p.region ?? "", unit: p.unit,
      cities: (p.cityIds ?? []).map((id) => cityName.get(id)).filter(Boolean).join(", "),
      supplier: p.supplierId ? sup.get(p.supplierId) ?? "" : "", current: cur?.cost ?? null, prices: ps.length,
      warn: p.active && p.needsReview ? "Cần rà (tạo nhanh)" : "", active: p.active ? "yes" : "no", auto: !!(p.transportRouteId || p.transportFee),
    };
  });
  const review = d.products.filter((p) => p.needsReview && p.active);
  // Sản phẩm chưa gắn thành phố (trừ dịch vụ chung không có vùng)
  const untagged = d.products.filter((p) => p.active && p.region && !p.cityIds?.length).length;
  const years = [...new Set(d.productPrices.map((p) => Number(p.validFrom.slice(0, 4))))].sort();
  const lastYear = years.at(-1) ?? Number(today.slice(0, 4));

  return (
    <>
      <PageHeader info={<>Giá vốn của từng dịch vụ theo thời kỳ — nguồn để báo giá. {manage ? "Bạn được sửa sản phẩm và giá." : "Chỉ Quản lý hoặc Admin được sửa sản phẩm và giá."}</>}
        title="Danh mục & giá"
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
          <TabsList>
            <TabsTrigger value="products">Sản phẩm ({d.products.length})</TabsTrigger>
            {canViewTransport(user) && <TabsTrigger value="transport">Xe</TabsTrigger>}
            <TabsTrigger value="cities">Thành phố ({cities.length})</TabsTrigger>
          </TabsList>
          {/* Chỉ dựng tab đang mở (tab khác tải khi bấm — UrlTabs navigate) */}
          <TabsContent value="products">
            {tab === "products" && <ProductsTable packed={packRows(rows)} suppliers={[...new Set(rows.map((r) => r.supplier).filter(Boolean))].sort()} />}
          </TabsContent>
          {canViewTransport(user) && (
            <TabsContent value="transport">
              {tab === "transport" && <TransportPanel user={user} sub={sp.sub} />}
            </TabsContent>
          )}
          <TabsContent value="cities" className="space-y-3">
            {tab === "cities" && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {untagged > 0 ? <>Còn <b>{untagged}</b> sản phẩm chưa gắn thành phố</> : "Mọi sản phẩm đã gắn thành phố"}
                <InfoTip>Điểm đến dùng chung: mỗi ngày của báo giá / tour chọn 1 thành phố (nơi nghỉ đêm), dịch vụ lọc theo thành phố đó. Sản phẩm chưa gắn thành phố được lọc theo vùng; dịch vụ chung (không có vùng) luôn hiện.</InfoTip>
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
                      <TableHead className="text-right">Sản phẩm</TableHead>
                      <TableHead className="w-12 pr-4" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cities.map((c) => (
                      <TableRow key={c.id} className={cn(!c.active && "opacity-50")}>
                        <TableCell className="pl-4"><div className="font-medium">{c.nameEn}</div><div className="text-xs text-muted-foreground">{c.nameVi} · {c.code}</div></TableCell>
                        <TableCell>{c.region ? REGION_LABEL[c.region] : "—"}</TableCell>
                        <TableCell className="max-w-80 truncate text-sm text-muted-foreground" title={c.aliases.join(", ")}>{c.aliases.join(", ") || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{d.products.filter((p) => p.cityIds?.includes(c.id)).length}</TableCell>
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
