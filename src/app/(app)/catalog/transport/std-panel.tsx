import { citiesData } from "@/lib/data/cities";
import { transportData, transportStd } from "@/lib/data/transport";
import type { Product } from "@/lib/domain/catalog";
import { stdIndex } from "@/lib/domain/transport";
import { canManageCatalog } from "@/lib/rbac";
import type { User } from "@/lib/domain/types";
import type { TabNames } from "../rate-tables";
import { StdRates, type StdRouteRow } from "./std-client";

/** Dịch vụ & giá › Xe: định mức của bảng tính giá — đơn giá/km theo miền + tuyến (km hoặc giá trọn), như sheet tính giá */
export async function StdPanel({ user, products, priceOf, others, initialQ }: {
  user: User;
  products: Product[];
  /** Giá chuẩn hôm nay của dịch vụ (kể cả lấy theo nhà xe khi chưa có định mức) */
  priceOf: (p: Product) => number | undefined;
  others: TabNames[];
  initialQ?: string;
}) {
  const [{ vehicles, routes, segments, routeTolls }, std, cities] = await Promise.all([transportData(), transportStd(), citiesData()]);
  const idx = stdIndex(std.rates, std.prices);
  const vs = vehicles.filter((v) => v.active);
  const rates: Record<string, Record<string, number>> = {};
  for (const r of std.rates) (rates[r.region] ??= {})[r.vehicleTypeId] = r.perKm;
  const byRoute = new Map<string, Product[]>();
  for (const p of products) if (p.transportRouteId) byRoute.set(p.transportRouteId, [...(byRoute.get(p.transportRouteId) ?? []), p]);
  const tolls = new Map<string, Record<string, number>>();
  for (const t of routeTolls) tolls.set(t.routeId, { ...(tolls.get(t.routeId) ?? {}), [t.segmentId]: t.passes });
  // Giá khi bỏ hết giá trọn (chỉ còn đơn giá/km): để báo trước lúc đổi tuyến sang tính theo km
  const kmIdx = stdIndex(std.rates, std.prices.filter((x) => x.price === undefined));
  const rows: StdRouteRow[] = routes.map((r) => {
    const prices: Record<string, number> = {}, fallback: Record<string, number> = {}, own: Record<string, number> = {}, byKm: Record<string, number> = {};
    for (const v of vs) {
      const x = idx.price(r, v), k = idx.isFixed(r.id) ? kmIdx.price(r, v) : undefined;
      if (k !== undefined) byKm[v.id] = k;
      if (x !== undefined) prices[v.id] = x;
      const o = idx.own(r.id, v.id)?.perKm;
      if (o !== undefined) own[v.id] = o;
    }
    const ps = byRoute.get(r.id) ?? [];
    for (const p of ps) if (p.active && p.vehicleTypeId && prices[p.vehicleTypeId] === undefined) { const c = priceOf(p); if (c !== undefined) fallback[p.vehicleTypeId] = c; }
    const sorts = ps.flatMap((p) => (p.quoteSort ? [p.quoteSort] : []));
    return { id: r.id, name: r.name, region: r.region ?? "", km: r.km ?? null, maxSeats: r.maxSeats ?? null, fixed: idx.isFixed(r.id), sort: sorts.length ? Math.min(...sorts) : null, prices, fallback, own, route: r, tolls: tolls.get(r.id) ?? {}, byKm };
  });
  return (
    <StdRates edit={canManageCatalog(user)} rates={rates} routes={rows} others={others} initialQ={initialQ}
      vehicles={vs.map((v) => ({ id: v.id, name: v.name, seats: v.seats, main: v.autoPick && v.seats >= 7 }))}
      cities={cities.filter((c) => c.active).map((c) => ({ id: c.id, label: c.nameEn }))} segments={segments.filter((x) => x.active).map((x) => ({ id: x.id, label: `${x.name} (${x.code})` }))} />
  );
}
