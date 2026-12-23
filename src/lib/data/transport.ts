import "server-only";
import { cache } from "react";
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

/** Sinh lại dịch vụ xe + giá từ biểu giá (db/0148) */
export async function syncTransportCatalog(q: Query) {
  const r = await q<{ r: { products: number; inactive: number; prices: number } }>("SELECT app.sync_transport_catalog() AS r");
  return r[0]?.r;
}
