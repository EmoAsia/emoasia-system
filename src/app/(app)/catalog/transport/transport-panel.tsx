import { InfoTip } from "@/components/info-tip";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { citiesData } from "@/lib/data/cities";
import { db } from "@/lib/data/repo";
import { tariffDetail, transportData } from "@/lib/data/transport";
import { todayISO } from "@/lib/domain/dates";
import { supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { HOLIDAY_KIND_LABEL, quoteHow, routeTolls, standardTariff, tariffIndex, tollClassOf } from "@/lib/domain/transport";
import { money } from "@/lib/format";
import { REGION_LABEL } from "@/lib/domain/catalog";
import { canEditSupplierRates, canManageCatalog } from "@/lib/rbac";
import type { User } from "@/lib/domain/types";
import { pickTab } from "@/lib/tabs";
import { CompareView, HolidayDialog, ResyncButton, RouteDialog, RoutesTable, SegmentDialog, TariffDialog, TariffsTable, type CompareData, type RouteRow, type SegmentOpt, type TariffRow } from "./transport-client";

export const TRANSPORT_TABS = ["prices", "routes", "tariffs", "compare", "tolls", "holidays", "vehicles"] as const;
const TABS = TRANSPORT_TABS;
const dmy = (d: string) => d.split("-").reverse().join("/");

/** Tab Xe của Dịch vụ & giá (docs/TRANSPORT.md): tuyến xe, biểu giá nhà xe, so giá, cao tốc, ngày lễ — nguồn sinh dịch vụ xe + giá */
export async function TransportPanel({ user, sub, prices }: { user: User; sub?: string; /** Bảng giá theo tuyến × số chỗ */ prices: React.ReactNode }) {
  const tab = pickTab(sub, TABS);
  const [{ vehicles, routes, tariffs, segments, routeTolls: rtolls, holidays }, detail, cities, d] = await Promise.all([transportData(), tariffDetail(), citiesData(), db()]);
  const today = todayISO();
  const tollOf = routeTolls(segments, rtolls);
  const quoteOf = tariffIndex(detail.rates, detail.kms, detail.prices, tollOf);
  const segOpts: SegmentOpt[] = segments.filter((x) => x.active).map((x) => ({ id: x.id, label: `${x.name} (${x.code})` }));
  const tollsByRoute = new Map<string, Record<string, number>>();
  for (const t of rtolls) tollsByRoute.set(t.routeId, { ...(tollsByRoute.get(t.routeId) ?? {}), [t.segmentId]: t.passes });
  const live = tariffs.filter((t) => t.active);
  const activeVehicles = vehicles.filter((v) => v.active);
  const cityOpts = cities.filter((c) => c.active).map((c) => ({ id: c.id, label: c.nameEn }));
  const editRoutes = canManageCatalog(user);
  const editTariffs = canEditSupplierRates(user);

  const routeRows: RouteRow[] = routes.map((r) => {
    let std: RouteRow["std"] = null;
    const sups = new Set<string>();
    for (const v of activeVehicles) {
      const qs = live.map((t) => ({ tariff: t, q: quoteOf(t, r, v) })).filter((x) => x.q).map((x) => ({ tariff: x.tariff, price: x.q!.price, how: quoteHow(x.q!) }));
      qs.forEach((x) => sups.add(x.tariff.supplierId));
      if (!std || (v.code === "V16" && std.vehicle !== "16 chỗ")) {
        const s = standardTariff(r, qs);
        if (s) std = { price: s.price, vehicle: v.name, supplier: s.tariff.supplierName, preferred: s.preferred, how: s.how };
      }
    }
    return {
      id: r.id, code: r.code, name: r.name, aliases: r.aliases.join(", "), region: r.region ?? "", kind: r.kind, km: r.km ?? null,
      suppliers: r.active ? sups.size : 0, std: r.active ? std : null, active: r.active, route: r, tolls: tollsByRoute.get(r.id) ?? {},
      toll16: tollOf(r.id, 16), mountain: !!r.mountain,
    };
  });

  const rateCount = new Map<string, number>(), kmCount = new Map<string, number>(), fixedCount = new Map<string, number>();
  for (const x of detail.rates) rateCount.set(x.tariffId, (rateCount.get(x.tariffId) ?? 0) + 1);
  for (const x of detail.kms) kmCount.set(x.tariffId, (kmCount.get(x.tariffId) ?? 0) + 1);
  for (const x of detail.prices) fixedCount.set(x.tariffId, (fixedCount.get(x.tariffId) ?? 0) + 1);
  const tariffRows: TariffRow[] = tariffs.map((t) => {
    const covered = routes.filter((r) => r.active && activeVehicles.some((v) => quoteOf(t, r, v))).length;
    const method = [
      rateCount.get(t.id) ? `đơn giá/km ${rateCount.get(t.id)} loại xe` : "",
      kmCount.get(t.id) ? `${kmCount.get(t.id)} km riêng` : "",
      fixedCount.get(t.id) ? `${fixedCount.get(t.id)} giá trọn` : "",
    ].filter(Boolean).join(" · ") || "Chưa có giá";
    const flags = [t.vatIncluded && "VAT", t.tollIncluded && "cao tốc", t.overnightIncluded && "lưu đêm"].filter(Boolean).join(", ");
    return {
      id: t.id, supplierId: t.supplierId, supplier: t.supplierName, name: t.name, region: t.region ?? "", valid: `${dmy(t.validFrom)} – ${dmy(t.validTo)}`, validTo: t.validTo,
      preferred: t.preferred && t.active, method, flags, routes: covered, status: !t.active ? "off" : t.validTo < today ? "expired" : "active",
    };
  });

  const compare: CompareData = {
    routes: routes.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, code: r.code, region: r.region ?? "", km: r.km ?? null })),
    tariffs: live.map((t) => ({ id: t.id, supplierId: t.supplierId, supplier: `${t.supplierName}${tariffs.filter((x) => x.active && x.supplierId === t.supplierId).length > 1 ? ` · ${t.name}` : ""}`, region: t.region ?? "", preferred: t.preferred })),
    vehicles: activeVehicles.map((v) => ({ id: v.id, label: v.name })),
    prices: {},
  };
  for (const r of routes) if (r.active) for (const v of activeVehicles) for (const t of live) {
    const q = quoteOf(t, r, v);
    if (q) compare.prices[`${r.id}|${v.id}|${t.id}`] = { price: q.price, km: q.km, how: quoteHow(q) };
  }
  const supplierOpts = d.suppliers.filter((s) => supplierStatus(s) !== "BLOCKED" && supplierStatus(s) !== "INACTIVE").map((s) => ({ id: s.id, label: `${s.name} · ${s.code}`, transport: supplierTypes(s).includes("TRANSPORT") })).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Dịch vụ xe trong danh mục tự tính từ biểu giá nhà xe — sửa ở đây hoặc ở hồ sơ nhà xe<InfoTip>Tuyến xe + biểu giá của từng nhà xe (đơn giá/km, km riêng của nhà xe, giá trọn). App tự sinh dịch vụ xe (tuyến × loại xe) và giá trong Dịch vụ & giá: giá chuẩn theo nhà xe ưu tiên của miền (không có thì rẻ nhất), giá NCC theo từng biểu giá. Giá theo km cộng sẵn miền núi %, cao tốc (nhà xe chưa gồm) và lưu đêm lái xe (tuyến nhiều ngày); ngày lễ có giá mùa Tết / Cao điểm riêng. Đón / tiễn đêm, ngoài giờ là dịch vụ “Phụ phí xe” theo miền.</InfoTip></p>
        <div className="flex flex-wrap gap-2"><>{editTariffs && <ResyncButton />}{editRoutes && <RouteDialog cities={cityOpts} segments={segOpts} />}{editTariffs && <TariffDialog suppliers={supplierOpts} />}</></div>
      </div>
        <UrlTabs value={tab} first={TABS[0]} param="sub" className="mt-3">
          <TabsList className="max-w-full overflow-x-auto">
            <TabsTrigger value="prices">Giá theo tuyến</TabsTrigger>
            <TabsTrigger value="routes">Tuyến xe ({routes.filter((r) => r.active).length})</TabsTrigger>
            <TabsTrigger value="tariffs">Biểu giá nhà xe ({live.length})</TabsTrigger>
            <TabsTrigger value="compare">So giá</TabsTrigger>
            <TabsTrigger value="tolls">Cao tốc ({segments.filter((x) => x.active).length})</TabsTrigger>
            <TabsTrigger value="holidays">Ngày lễ</TabsTrigger>
            <TabsTrigger value="vehicles">Loại xe</TabsTrigger>
          </TabsList>
          <TabsContent value="prices" className="mt-4">{prices}</TabsContent>
          <TabsContent value="routes" className="mt-4"><RoutesTable rows={routeRows} cities={cityOpts} segments={segOpts} edit={editRoutes} /></TabsContent>
          <TabsContent value="tariffs" className="mt-4"><TariffsTable rows={tariffRows} /></TabsContent>
          <TabsContent value="compare" className="mt-4"><CompareView data={compare} /></TabsContent>
          <TabsContent value="tolls" className="mt-4 space-y-3">
            {editTariffs && <div className="flex justify-end"><SegmentDialog /></div>}
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Đoạn cao tốc</th><th className="px-3 py-2 text-left font-medium">Miền</th>
                    <th className="px-3 py-2 text-right font-medium">Km</th><th className="px-3 py-2 text-right font-medium">Dưới 12 chỗ</th>
                    <th className="px-3 py-2 text-right font-medium">12–30 chỗ</th><th className="px-3 py-2 text-right font-medium">Từ 31 chỗ</th>
                    <th className="px-3 py-2 text-right font-medium">Tuyến đi qua</th>{editTariffs && <th className="w-10" />}
                  </tr>
                </thead>
                <tbody>
                  {segments.map((x) => (
                    <tr key={x.id} className="border-t">
                      <td className="px-3 py-2"><div className={x.active ? "font-medium" : "font-medium text-muted-foreground line-through"}>{x.name}</div><div className="font-mono text-xs text-muted-foreground">{x.code}{x.note ? ` · ${x.note}` : ""}</div></td>
                      <td className="px-3 py-2">{x.region ? REGION_LABEL[x.region] : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{x.km ?? "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(x.priceC1)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(x.priceC2)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(x.priceC3)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{rtolls.filter((t) => t.segmentId === x.id).length}</td>
                      {editTariffs && <td className="px-1"><SegmentDialog s={x} /></td>}
                    </tr>
                  ))}
                  {segments.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">Chưa có đoạn cao tốc</td></tr>}
                </tbody>
              </table>
            </div>
          </TabsContent>
          <TabsContent value="holidays" className="mt-4 space-y-3">
            {editTariffs && <div className="flex justify-end"><HolidayDialog /></div>}
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 text-left font-medium">Ngày lễ</th><th className="px-3 py-2 text-left font-medium">Từ – đến</th><th className="px-3 py-2 text-left font-medium">Giá áp dụng</th>{editTariffs && <th className="w-10" />}</tr>
                </thead>
                <tbody>
                  {holidays.map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className={h.active ? "px-3 py-2 font-medium" : "px-3 py-2 text-muted-foreground line-through"}>{h.name}</td>
                      <td className="px-3 py-2 tabular-nums">{dmy(h.dateFrom)} – {dmy(h.dateTo)}</td>
                      <td className="px-3 py-2">{HOLIDAY_KIND_LABEL[h.kind]}</td>
                      {editTariffs && <td className="px-1"><HolidayDialog h={h} /></td>}
                    </tr>
                  ))}
                  {holidays.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">Chưa có ngày lễ</td></tr>}
                </tbody>
              </table>
            </div>
          </TabsContent>
          <TabsContent value="vehicles" className="mt-4">
            <div className="overflow-hidden rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 text-left font-medium">Mã</th><th className="px-3 py-2 text-left font-medium">Loại xe</th><th className="px-3 py-2 text-right font-medium">Số chỗ</th><th className="px-3 py-2 text-left font-medium">Báo giá tự chọn theo số khách</th><th className="px-3 py-2 text-right font-medium">Hạng qua trạm</th></tr>
                </thead>
                <tbody>
                  {vehicles.map((v) => (
                    <tr key={v.id} className="border-t">
                      <td className="px-3 py-2 font-mono">{v.code}</td>
                      <td className="px-3 py-2">{v.name}</td>
                      <td className="px-3 py-2 text-right">{v.seats}</td>
                      <td className="px-3 py-2">{v.autoPick ? "Có" : "Không — chọn tay"}</td>
                      <td className="px-3 py-2 text-right">{tollClassOf(v.seats)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </UrlTabs>
    </>
  );
}
