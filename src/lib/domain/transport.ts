import type { Region } from "./catalog";

/**
 * Xe (docs/TRANSPORT.md): tuyến xe + loại xe + biểu giá từng nhà xe.
 * Giá 1 tuyến × loại xe theo 1 biểu giá: giá trọn nếu có, không thì km (riêng của nhà xe, không có → km chuẩn) × đơn giá/km.
 * Đơn giá/km chỉ áp cho tuyến cùng miền với biểu giá (biểu giá không ghi miền → mọi miền) hoặc tuyến nhà xe có km riêng.
 * Cùng quy tắc với view app.transport_quote (db/0148) — DB sinh giá danh mục, hàm ở đây để xem trước khi sửa.
 */
export const ROUTE_KINDS = ["TRANSFER", "DAY", "MULTI_DAY", "LOCAL", "OTHER"] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];
export const ROUTE_KIND_LABEL: Record<RouteKind, string> = {
  TRANSFER: "Đón / tiễn 1 lượt", DAY: "Trong ngày", MULTI_DAY: "Nhiều ngày", LOCAL: "Xe local / đưa đón ngắn", OTHER: "Khác",
};

export interface VehicleType {
  id: string;
  code: string;
  name: string;
  seats: number;
  autoPick: boolean;
  sort: number;
  active: boolean;
}

export interface TransportRoute {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  region?: Region;
  cityIds: string[];
  kind: RouteKind;
  days?: number;
  km?: number;
  aliases: string[];
  note?: string;
  sort: number;
  active: boolean;
  /** Tuyến miền núi: + % miền núi của nhà xe (giá theo km) */
  mountain?: boolean;
  /** Số chỗ tối đa được chạy (nội thị Sapa 16) — báo giá dùng xe lớn nhất được phép và tăng số xe */
  maxSeats?: number;
}

/** Định mức xe cho bảng tính giá (db/0158): đơn giá/km theo miền; tuyến riêng ghi giá trọn hoặc đơn giá/km khác */
export interface StdRate { region: Region; vehicleTypeId: string; perKm: number }
export interface StdPrice { routeId: string; vehicleTypeId: string; price?: number; perKm?: number }

/**
 * Giá định mức tuyến × loại xe — cùng quy tắc với app.sync_transport_catalog (db/0159):
 * giá trọn của tuyến → km × đơn giá riêng của tuyến → km × đơn giá miền. Tuyến có giá trọn thì loại xe không ghi giá = không có giá.
 */
export function stdIndex(rates: StdRate[], prices: StdPrice[]) {
  const rate = new Map(rates.map((r) => [`${r.region}|${r.vehicleTypeId}`, r.perKm]));
  const own = new Map(prices.map((p) => [`${p.routeId}|${p.vehicleTypeId}`, p]));
  const fixed = new Set(prices.filter((p) => p.price !== undefined).map((p) => p.routeId));
  return {
    isFixed: (routeId: string) => fixed.has(routeId),
    own: (routeId: string, vehicleTypeId: string) => own.get(`${routeId}|${vehicleTypeId}`),
    price(r: Pick<TransportRoute, "id" | "region" | "km" | "maxSeats">, v: Pick<VehicleType, "id" | "seats">): number | undefined {
      if (r.maxSeats && v.seats > r.maxSeats) return undefined;
      const o = own.get(`${r.id}|${v.id}`);
      if (o?.price !== undefined) return o.price;
      if (fixed.has(r.id)) return undefined;
      const perKm = o?.perKm ?? (r.region ? rate.get(`${r.region}|${v.id}`) : undefined);
      return perKm !== undefined && r.km !== undefined ? Math.round(r.km * perKm) : undefined;
    },
  };
}

/** Đoạn cao tốc: phí 1 chiều theo hạng xe (1: dưới 12 chỗ · 2: 12–30 · 3: từ 31) */
export interface TollSegment {
  id: string;
  code: string;
  name: string;
  region?: Region;
  km?: number;
  priceC1: number;
  priceC2: number;
  priceC3: number;
  note?: string;
  sort: number;
  active: boolean;
}
export interface RouteToll { routeId: string; segmentId: string; passes: number }

export const HOLIDAY_KINDS = ["TET", "PEAK"] as const;
export type HolidayKind = (typeof HOLIDAY_KINDS)[number];
export const HOLIDAY_KIND_LABEL: Record<HolidayKind, string> = { TET: "Tết (giá mùa Tết)", PEAK: "Lễ (giá cao điểm)" };
export interface TransportHoliday { id: string; name: string; dateFrom: string; dateTo: string; kind: HolidayKind; active: boolean }

/** Dịp lễ nhà xe cộng % (theo miền). Định mức báo giá không cộng → màn báo giá nhắc, kèm nút cộng */
export interface HolidayRate { name: string; from: string; to: string; region?: Region; pct: number }
/** % của nhà xe ưu tiên của miền; miền chưa có nhà xe ưu tiên → mức cao nhất trong các nhà xe */
export function holidayRates(holidays: Pick<TransportHoliday, "name" | "dateFrom" | "dateTo" | "active">[], tariffs: Pick<TransportTariff, "region" | "validFrom" | "validTo" | "preferred" | "holidayPct" | "active">[]): HolidayRate[] {
  return holidays.filter((h) => h.active).flatMap((h) => {
    const live = tariffs.filter((t) => t.active && t.validFrom <= h.dateTo && t.validTo >= h.dateFrom);
    return [...new Set(live.map((t) => t.region))].flatMap((region) => {
      const own = live.filter((t) => t.region === region), pref = own.filter((t) => t.preferred);
      const pct = Math.max(0, ...(pref.length ? pref : own).map((t) => t.holidayPct ?? 0));
      return pct > 0 ? [{ name: h.name, from: h.dateFrom, to: h.dateTo, region, pct }] : [];
    });
  });
}
/** Dịp lễ mà chuyến xe `from`–`to` (tuyến nhiều ngày: mọi ngày) rơi vào; nhà xe của miền trước, nhà xe mọi miền sau */
export const holidayOf = (rates: HolidayRate[], region: Region | undefined, from: string, to: string): HolidayRate | undefined => {
  const hit = rates.filter((h) => h.from <= to && h.to >= from && (h.region === region || !h.region));
  return hit.sort((a, b) => Number(!!b.region) - Number(!!a.region) || b.pct - a.pct)[0];
};

/** Hạng xe khi qua trạm theo số chỗ */
export const tollClassOf = (seats: number): 1 | 2 | 3 => (seats < 12 ? 1 : seats <= 30 ? 2 : 3);
export const tollPrice = (s: Pick<TollSegment, "priceC1" | "priceC2" | "priceC3">, cls: 1 | 2 | 3) => (cls === 1 ? s.priceC1 : cls === 2 ? s.priceC2 : s.priceC3);

export interface TransportTariff {
  id: string;
  supplierId: string;
  supplierName: string;
  name: string;
  region?: Region;
  validFrom: string;
  validTo: string;
  preferred: boolean;
  vatIncluded?: boolean;
  tollIncluded?: boolean;
  overnightIncluded?: boolean;
  overnightFee?: number;
  overtimeFeeHour?: number;
  nightFee?: number;
  holidayPct?: number;
  mountainPct?: number;
  note?: string;
  active: boolean;
  updatedAt: string;
}

export interface TariffRate { tariffId: string; vehicleTypeId: string; perKm: number }
export interface TariffKm { tariffId: string; routeId: string; km: number }
export interface TariffPrice { tariffId: string; routeId: string; vehicleTypeId: string; price: number }

export interface QuotedPrice {
  price: number;
  source: "FIXED" | "KM";
  km?: number;
  perKm?: number;
  /** Phần xe (km × đơn giá hoặc giá trọn) */
  base: number;
  mountainFee?: number;
  toll?: number;
  overnight?: number;
  nights?: number;
}

type TariffFees = Pick<TransportTariff, "region"> & Partial<Pick<TransportTariff, "tollIncluded" | "overnightIncluded" | "overnightFee" | "mountainPct">>;
type RouteFees = Pick<TransportRoute, "km" | "region"> & Partial<Pick<TransportRoute, "mountain" | "kind" | "days">>;

/**
 * Giá 1 tuyến × loại xe theo 1 biểu giá (undefined = nhà xe không chạy) — cùng quy tắc với view app.transport_quote (db/0149).
 * Giá theo km cộng phụ phí: miền núi % (tuyến miền núi), cao tốc (nhà xe ghi chưa gồm; `toll` = phí cả tuyến của hạng xe),
 * lưu đêm × (số ngày − 1) (tuyến nhiều ngày, nhà xe chưa gồm). Giá trọn coi như đã gồm.
 */
export function tariffQuote(t: TariffFees, route: RouteFees, fixed: number | undefined, ownKm: number | undefined, perKm: number | undefined, toll?: number): QuotedPrice | undefined {
  if (fixed !== undefined) return { price: fixed, source: "FIXED", base: fixed };
  const km = ownKm ?? route.km;
  if (perKm === undefined || km === undefined) return undefined;
  if (ownKm === undefined && t.region && t.region !== route.region) return undefined;
  const base = Math.round(km * perKm);
  const mountainFee = route.mountain && t.mountainPct ? Math.round((km * perKm * t.mountainPct) / 100) : undefined;
  const tollFee = t.tollIncluded === false && toll ? toll : undefined;
  const nights = route.kind === "MULTI_DAY" && (route.days ?? 0) > 1 ? Math.ceil(route.days!) - 1 : 0;
  const overnight = t.overnightIncluded !== true && t.overnightFee && nights ? t.overnightFee * nights : undefined;
  return {
    price: base + (mountainFee ?? 0) + (tollFee ?? 0) + (overnight ?? 0), source: "KM", km, perKm, base, mountainFee, toll: tollFee, overnight,
    nights: overnight ? nights : undefined,
  };
}

/** Mô tả cách tính: "1000 km × 6.800đ + miền núi 1.020.000 + cao tốc …" */
export function quoteHow(q: QuotedPrice, fmt: (n: number) => string = (n) => n.toLocaleString("vi-VN")): string {
  if (q.source === "FIXED") return "Giá trọn";
  return [
    `${q.km} km × ${fmt(q.perKm!)}đ`,
    q.mountainFee ? `miền núi ${fmt(q.mountainFee)}` : "",
    q.toll ? `cao tốc ${fmt(q.toll)}` : "",
    q.overnight ? `lưu đêm ${q.nights} đêm ${fmt(q.overnight)}` : "",
  ].filter(Boolean).join(" + ");
}

/** Phí cao tốc cả tuyến theo hạng xe (tổng phí 1 chiều × số lượt các đoạn) */
export function routeTolls(segments: TollSegment[], routeTolls: RouteToll[]) {
  const seg = new Map(segments.filter((s) => s.active).map((s) => [s.id, s]));
  const by = new Map<string, RouteToll[]>();
  for (const rt of routeTolls) by.set(rt.routeId, [...(by.get(rt.routeId) ?? []), rt]);
  return (routeId: string, seats: number) => {
    const cls = tollClassOf(seats);
    return (by.get(routeId) ?? []).reduce((t, rt) => { const s = seg.get(rt.segmentId); return t + (s ? tollPrice(s, cls) * rt.passes : 0); }, 0);
  };
}

/** Tra giá theo biểu giá từ các bảng con (dùng cho màn sửa / so giá) */
export function tariffIndex(rates: TariffRate[], kms: TariffKm[], prices: TariffPrice[], tollOf?: (routeId: string, seats: number) => number) {
  const rate = new Map(rates.map((r) => [`${r.tariffId}|${r.vehicleTypeId}`, r.perKm]));
  const km = new Map(kms.map((k) => [`${k.tariffId}|${k.routeId}`, k.km]));
  const fixed = new Map(prices.map((p) => [`${p.tariffId}|${p.routeId}|${p.vehicleTypeId}`, p.price]));
  return (t: TariffFees & Pick<TransportTariff, "id">, r: RouteFees & Pick<TransportRoute, "id">, vehicle: { id: string; seats: number }) =>
    tariffQuote(t, r, fixed.get(`${t.id}|${r.id}|${vehicle.id}`), km.get(`${t.id}|${r.id}`), rate.get(`${t.id}|${vehicle.id}`), tollOf?.(r.id, vehicle.seats));
}

/** Bỏ dấu, chữ thường, gộp khoảng trắng — so tên tuyến khi import */
export const foldRoute = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Mã tuyến gợi ý từ tên: "Hà Nội - Ninh Bình" → "HA-NOI-NINH-BINH" (tối đa 40 ký tự) */
export const suggestRouteCode = (name: string) => foldRoute(name).toUpperCase().replace(/ /g, "-").slice(0, 40).replace(/-+$/, "");

/** Link tới biểu giá xe (tab Biểu giá xe của hồ sơ nhà xe) */
export const tariffHref = (supplierId: string, tariffId?: string) => `/suppliers/${supplierId}?tab=transport${tariffId ? `&tariff=${tariffId}` : ""}`;

export const ROUTE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;
