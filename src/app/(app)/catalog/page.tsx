import { Upload } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToneBadge } from "@/components/status-badge";
import { db } from "@/lib/data/repo";
import { PRODUCT_CATEGORY_LABEL, REGION_LABEL, overlappingPrices, priceFor, uncoveredRanges, type ProductCategory, type ProductPrice, type Region } from "@/lib/domain/catalog";
import { addDays, todayISO } from "@/lib/domain/dates";
import { canEditSuppliers, canManageCatalog, canManageContentBlocks, canViewCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BLOCK_KINDS, BLOCK_KIND_LABEL } from "@/lib/domain/program";
import { cn } from "@/lib/utils";
import { AutoTagCitiesButton, CityDialog, ContentBlockDialog, CopyYearButton, PriceLookup, ProductDialog, ProductsTable, SupplierDialog, type ProductRow } from "./catalog-client";
import { citiesData } from "@/lib/data/cities";

export const metadata = { title: "Danh mục & giá" };
export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const user = await requireUser();
  if (!canViewCatalog(user)) notFound();
  const d = await db();
  const cities = await citiesData();
  const cityName = new Map(cities.map((c) => [c.id, c.nameEn]));
  const today = todayISO();
  const manage = canManageCatalog(user);
  const manageBlocks = canManageContentBlocks(user);
  const editSup = canEditSuppliers(user);
  const sup = new Map(d.suppliers.map((s) => [s.id, s.name]));
  const byProduct = new Map<string, ProductPrice[]>();
  for (const p of d.productPrices) byProduct.set(p.productId, [...(byProduct.get(p.productId) ?? []), p]);
  const horizon = addDays(today, 180);

  const rows: ProductRow[] = d.products.map((p) => {
    const ps = byProduct.get(p.id) ?? [];
    const general = ps.filter((x) => x.minPax === undefined && x.maxPax === undefined && x.dayType !== "WEEKEND");
    const cur = priceFor(general.length ? general : ps, p.unit, today);
    const warns: string[] = [];
    if (overlappingPrices(ps).length) warns.push("Dòng giá chồng nhau");
    const gaps = uncoveredRanges(ps, today, horizon, addDays);
    if (gaps.length) warns.push(ps.length ? `Thiếu giá từ ${gaps[0][0].split("-").reverse().join("/")}` : "Chưa có giá");
    return {
      id: p.id, name: p.name, vehicle: p.vehicle, category: p.category, region: p.region ?? "", unit: p.unit,
      cities: (p.cityIds ?? []).map((id) => cityName.get(id)).filter(Boolean).join(", "),
      supplier: p.supplierId ? sup.get(p.supplierId) ?? "" : "", current: cur?.cost ?? null, prices: ps.length,
      warn: p.active ? warns.join(" · ") : "", active: p.active ? "yes" : "no",
    };
  });
  // Sản phẩm chưa gắn thành phố (trừ dịch vụ chung không có vùng)
  const untagged = d.products.filter((p) => p.active && p.region && !p.cityIds?.length).length;
  const usedBy = new Map<string, number>();
  for (const p of d.products) if (p.supplierId) usedBy.set(p.supplierId, (usedBy.get(p.supplierId) ?? 0) + 1);
  const years = [...new Set(d.productPrices.map((p) => Number(p.validFrom.slice(0, 4))))].sort();
  const lastYear = years.at(-1) ?? Number(today.slice(0, 4));

  return (
    <>
      <PageHeader info={<>Giá vốn của từng dịch vụ theo thời kỳ — nguồn để báo giá. {manage ? "Bạn được sửa sản phẩm và giá." : "Chỉ Quản lý hoặc Admin được sửa sản phẩm và giá."}</>}
        title="Danh mục & giá"
        actions={manage ? <><Button asChild variant="outline" size="sm"><Link href="/catalog/import"><Upload /> Import từ Sheets</Link></Button><CopyYearButton from={lastYear} /><ProductDialog suppliers={d.suppliers} cities={cities} /></> : undefined}
      />
      <PageBody>
        <Tabs defaultValue="products">
          <TabsList>
            <TabsTrigger value="products">Sản phẩm ({d.products.length})</TabsTrigger>
            <TabsTrigger value="lookup">Tra giá theo ngày</TabsTrigger>
            <TabsTrigger value="cities">Thành phố ({cities.length})</TabsTrigger>
            <TabsTrigger value="suppliers">Nhà cung cấp ({d.suppliers.length})</TabsTrigger>
            <TabsTrigger value="content">Nội dung chương trình ({d.contentBlocks.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="products">
            <ProductsTable rows={rows} suppliers={[...new Set(rows.map((r) => r.supplier).filter(Boolean))].sort()} />
          </TabsContent>
          <TabsContent value="lookup">
            <PriceLookup products={d.products} prices={d.productPrices} suppliers={d.suppliers} today={today} />
          </TabsContent>
          <TabsContent value="suppliers" className="space-y-3">
            {editSup && <div className="flex justify-end"><SupplierDialog /></div>}
            <Card className="py-0">
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Nhà cung cấp</TableHead>
                      <TableHead>Nhóm · Vùng</TableHead>
                      <TableHead>Liên hệ</TableHead>
                      <TableHead>Thanh toán</TableHead>
                      <TableHead className="text-right">Sản phẩm</TableHead>
                      <TableHead className="w-10 pr-4" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.suppliers.map((s) => (
                      <TableRow key={s.id} className={s.active ? "" : "opacity-60"}>
                        <TableCell className="pl-4 font-medium">{s.name} {!s.active && <ToneBadge t="gray" className="ml-1">Ngưng</ToneBadge>}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {[s.category && PRODUCT_CATEGORY_LABEL[s.category as ProductCategory], s.region && REGION_LABEL[s.region as Region]].filter(Boolean).join(" · ") || "—"}
                        </TableCell>
                        <TableCell className="text-sm">{[s.contactName, s.phone, s.email].filter(Boolean).join(" · ") || "—"}</TableCell>
                        <TableCell className="max-w-64 truncate text-sm text-muted-foreground" title={s.paymentTerms}>{s.paymentTerms ?? "—"}</TableCell>
                        <TableCell className="text-right">{usedBy.get(s.id) ?? 0}</TableCell>
                        <TableCell className="pr-4">{editSup && <SupplierDialog s={s} />}</TableCell>
                      </TableRow>
                    ))}
                    {d.suppliers.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Chưa có nhà cung cấp</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="cities" className="space-y-3">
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
          </TabsContent>
          <TabsContent value="content" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">Thư viện đoạn nội dung<InfoTip>Các đoạn tiếng Anh dùng lại trong chương trình gửi khách. Đoạn “Mặc định” tự gắn vào báo giá mới và tour mới; sales sửa riêng cho từng khách được.</InfoTip></p>
              {manageBlocks && <ContentBlockDialog />}
            </div>
            {BLOCK_KINDS.map((k) => (
              <Card key={k} className="gap-2">
                <CardHeader><CardTitle>{BLOCK_KIND_LABEL[k]}</CardTitle></CardHeader>
                <CardContent className="divide-y">
                  {d.contentBlocks.filter((b) => b.kind === k).map((b) => (
                    <div key={b.id} className={cn("flex gap-3 py-2", !b.active && "opacity-50")}>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{b.title} {b.isDefault && <ToneBadge t="blue" className="ml-1">Mặc định</ToneBadge>}{!b.active && <ToneBadge t="gray" className="ml-1">Ngưng</ToneBadge>}</div>
                        <p className="text-sm text-muted-foreground">{b.bodyEn}</p>
                      </div>
                      {manageBlocks && <ContentBlockDialog b={b} />}
                    </div>
                  ))}
                  {!d.contentBlocks.some((b) => b.kind === k) && <p className="py-2 text-sm text-muted-foreground">Chưa có.</p>}
                </CardContent>
              </Card>
            ))}
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
}
