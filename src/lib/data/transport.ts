import "server-only";
import { cache } from "react";
import { holidayRates, type HolidayRate } from "../domain/transport";
import type { RouteToll, StdPrice, StdRate, TariffKm, TariffPrice, TariffRate, TollSegment, TransportHoliday, TransportRoute, TransportTariff, VehicleType } from "../domain/transport";
import { fromRow } from "./rows";
import { sql, type Query } from "./sql";

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));

/** Tuyến xe, loại xe, biểu giá (kèm tên NCC) — cache theo request */
export const transportData = cache(async () => {
  const s = await sql();
  const [vehicles, routes, tariffs, segments, routeTolls, holidays] = await Promise.all([
    s.query("SELECT * FROM app.vehicle_type ORDER BY sort, seats"),
    s.query("SELECT * FROM app.transport_route ORDER BY region NULLS LAST, sort, name"),
    s.query(`SELECT t.*, s.name AS supplier_name, to_char(t.valid_from, 'YYYY-MM-DD') AS vf, to_char(t.valid_to, 'YYYY-MM-DD') AS vt,
      to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ua
      FROM app.transport_tariff t JOIN app.supplier s ON s.id = t.supplier_id ORDER BY t.active DESC, t.region NULLS LAST, s.name, t.valid_from DESC`),
    s.query("SELECT * FROM app.toll_segment ORDER BY region NULLS LAST, sort, name"),
    s.query("SELECT route_id, segment_id, passes FROM app.transport_route_toll"),
    s.query("SELECT id, name, kind, active, to_char(date_from, 'YYYY-MM-DD') AS date_from, to_char(date_to, 'YYYY-MM-DD') AS date_to FROM app.transport_holiday ORDER BY date_from"),
  ]);
  return {
    vehicles: vehicles.map((r) => fromRow<VehicleType>(r)),
    routes: routes.map((r) => {
      const x = fromRow<TransportRoute>(r);
      return { ...x, km: num(r.km), days: num(r.days), cityIds: x.cityIds ?? [], aliases: x.aliases ?? [], sort: x.sort ?? 0 };
    }),
    segments: segments.map((r) => ({ ...fromRow<TollSegment>(r), km: num(r.km), priceC1: Number(r.price_c1), priceC2: Number(r.price_c2), priceC3: Number(r.price_c3), sort: Number(r.sort ?? 0) })),
    routeTolls: routeTolls.map((r) => ({ ...fromRow<RouteToll>(r), passes: Number(r.passes) })),
    holidays: holidays.map((r) => fromRow<TransportHoliday>(r)),
    tariffs: tariffs.map((r) => {
      const x = fromRow<TransportTariff>(r);
      return {
        ...x, validFrom: String(r.vf), validTo: String(r.vt), updatedAt: String(r.ua),
        overnightFee: num(r.overnight_fee), overtimeFeeHour: num(r.overtime_fee_hour), nightFee: num(r.night_fee),
        holidayPct: num(r.holiday_pct), mountainPct: num(r.mountain_pct),
      };
    }),
  };
});

/** Định mức xe cho bảng tính giá (db/0158) */
export const transportStd = cache(async (): Promise<{ rates: StdRate[]; prices: StdPrice[] }> => {
  const s = await sql();
  const [rates, prices] = await Promise.all([
    s.query("SELECT region, vehicle_type_id, per_km::float8 AS per_km FROM app.transport_std_rate"),
    s.query("SELECT route_id, vehicle_type_id, price::float8 AS price, per_km::float8 AS per_km FROM app.transport_std_price"),
  ]);
  return { rates: rates.map((r) => fromRow<StdRate>(r)), prices: prices.map((r) => ({ ...fromRow<StdPrice>(r), price: num(r.price), perKm: num(r.per_km) })) };
});

/** Màn báo giá: dịp lễ nhà xe cộng % + số ngày của tuyến nhiều ngày */
export async function transportHolidayInfo(): Promise<{ rates: HolidayRate[]; routeDays: Record<string, number> }> {
  const { holidays, tariffs, routes } = await transportData();
  return { rates: holidayRates(holidays, tariffs), routeDays: Object.fromEntries(routes.flatMap((r) => ((r.days ?? 0) > 1 ? [[r.id, Math.ceil(r.days!)]] : []))) };
}

/** Bảng con của biểu giá (một hoặc tất cả) */
export async function tariffDetail(tariffId?: string) {
  const s = await sql();
  const w = tariffId ? "WHERE tariff_id = $1" : "";
  const p = tariffId ? [tariffId] : [];
  const [rates, kms, prices] = await Promise.all([
    s.query(`SELECT tariff_id, vehicle_type_id, per_km::float8 AS per_km FROM app.transport_tariff_rate ${w}`, p),
    s.query(`SELECT tariff_id, route_id, km::float8 AS km FROM app.transport_tariff_km ${w}`, p),
    s.query(`SELECT tariff_id, route_id, vehicle_type_id, price::float8 AS price FROM app.transport_tariff_price ${w}`, p),
  ]);
  return {
    rates: rates.map((r) => fromRow<TariffRate>(r)),
    kms: kms.map((r) => fromRow<TariffKm>(r)),
    prices: prices.map((r) => fromRow<TariffPrice>(r)),
  };
}

/** Dịch vụ không phải do tuyến xe sinh ra đang giữ mã mà tuyến `routeCode` sẽ dùng (TRN-<mã tuyến>-<mã loại xe>) */
export async function transportCodeClash(q: Query, routeCode: string): Promise<string | undefined> {
  const r = await q<{ name: string }>(
    `SELECT p.name FROM app.product p JOIN app.vehicle_type v ON upper(p.code) = 'TRN-' || upper($1) || '-' || upper(v.code) WHERE p.transport_route_id IS NULL LIMIT 1`, [routeCode]);
  return r[0]?.name;
}

/** Sinh giá xe là xoá hết rồi ghi lại: hai người lưu cùng lúc sẽ ra giá trùng đôi → xếp hàng. Gọi đầu transaction khi còn đọc rồi sửa (biểu giá ưu tiên) */
export const lockTransport = (q: Query) => q("SELECT pg_advisory_xact_lock(hashtext('app.sync_transport_catalog'))");

/** Sinh lại dịch vụ xe + giá từ biểu giá (db/0148) */
export async function syncTransportCatalog(q: Query) {
  await lockTransport(q);
  // Tuyến đổi mã thì dịch vụ của nó vẫn giữ mã cũ; tuyến khác lấy lại mã cũ đó sẽ trùng product.code → trả mã về theo mã tuyến hiện tại
  await q(`UPDATE app.product p
    SET code = o.code || CASE WHEN EXISTS (SELECT 1 FROM app.product y WHERE upper(y.code) = o.code) THEN '-' || upper(left(p.id::text, 8)) ELSE '' END
    FROM (SELECT r.id AS route_id, v.id AS vehicle_type_id, 'TRN-' || upper(r.code) || '-' || upper(v.code) AS code FROM app.transport_route r CROSS JOIN app.vehicle_type v) o
    WHERE p.transport_route_id = o.route_id AND p.vehicle_type_id = o.vehicle_type_id AND upper(p.code) <> o.code
      AND EXISTS (SELECT 1 FROM app.transport_route r2 WHERE r2.id <> p.transport_route_id AND upper(p.code) = 'TRN-' || upper(r2.code) || '-' || (SELECT upper(v.code) FROM app.vehicle_type v WHERE v.id = p.vehicle_type_id))`);
  const fresh = await q<{ id: string }>("SELECT r.id FROM app.transport_route r WHERE NOT EXISTS (SELECT 1 FROM app.product p WHERE p.transport_route_id = r.id) ORDER BY r.created_at, r.name");
  const r = await q<{ r: { products: number; inactive: number; prices: number } }>("SELECT app.sync_transport_catalog() AS r");
  // Tuyến có giá lần đầu (tuyến mới, hoặc vừa nhập đơn giá miền / giá trọn) → hiện sẵn ở cuối nhóm Xe trong bảng tính giá
  for (const x of fresh) await q("UPDATE app.product SET quote_sort = (SELECT coalesce(max(quote_sort), 0) + 10 FROM app.product) WHERE transport_route_id = $1 AND quote_sort IS NULL", [x.id]);
  return r[0]?.r;
}
