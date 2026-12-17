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
}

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
}

/** Giá 1 tuyến × loại xe theo 1 biểu giá (undefined = nhà xe không chạy) */
export function tariffQuote(
  t: Pick<TransportTariff, "region">,
  route: Pick<TransportRoute, "km" | "region">,
  fixed: number | undefined,
  ownKm: number | undefined,
  perKm: number | undefined,
): QuotedPrice | undefined {
  if (fixed !== undefined) return { price: fixed, source: "FIXED" };
  const km = ownKm ?? route.km;
  if (perKm === undefined || km === undefined) return undefined;
  if (ownKm === undefined && t.region && t.region !== route.region) return undefined;
  return { price: Math.round(km * perKm), source: "KM", km, perKm };
}

/** Tra giá theo biểu giá từ các bảng con (dùng cho màn sửa / so giá) */
export function tariffIndex(rates: TariffRate[], kms: TariffKm[], prices: TariffPrice[]) {
  const rate = new Map(rates.map((r) => [`${r.tariffId}|${r.vehicleTypeId}`, r.perKm]));
  const km = new Map(kms.map((k) => [`${k.tariffId}|${k.routeId}`, k.km]));
  const fixed = new Map(prices.map((p) => [`${p.tariffId}|${p.routeId}|${p.vehicleTypeId}`, p.price]));
  return (t: Pick<TransportTariff, "id" | "region">, r: Pick<TransportRoute, "id" | "km" | "region">, vehicleTypeId: string) =>
    tariffQuote(t, r, fixed.get(`${t.id}|${r.id}|${vehicleTypeId}`), km.get(`${t.id}|${r.id}`), rate.get(`${t.id}|${vehicleTypeId}`));
}

/**
 * Giá chuẩn (báo giá) của tuyến × loại xe: biểu giá ưu tiên cùng miền tuyến; không có thì giá thấp nhất.
 * Trả về id biểu giá được chọn.
 */
export function standardTariff<T extends Pick<TransportTariff, "id" | "region" | "preferred">>(
  route: Pick<TransportRoute, "region">,
  quotes: { tariff: T; price: number }[],
): { tariff: T; price: number; preferred: boolean } | undefined {
  if (!quotes.length) return undefined;
  const pref = quotes.find((q) => q.tariff.preferred && (q.tariff.region ?? null) === (route.region ?? null));
  if (pref) return { ...pref, preferred: true };
  const min = [...quotes].sort((a, b) => a.price - b.price)[0];
  return { ...min, preferred: false };
}

/** Bỏ dấu, chữ thường, gộp khoảng trắng — so tên tuyến khi import */
export const foldRoute = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Mã tuyến gợi ý từ tên: "Hà Nội - Ninh Bình" → "HA-NOI-NINH-BINH" (tối đa 40 ký tự) */
export const suggestRouteCode = (name: string) => foldRoute(name).toUpperCase().replace(/ /g, "-").slice(0, 40).replace(/-+$/, "");

export const ROUTE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;
