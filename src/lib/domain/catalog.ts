import type { ISODate } from "./types";

/** Danh mục sản phẩm / dịch vụ dùng để báo giá (D13) */
export const PRODUCT_CATEGORIES = [
  "TRANSPORT", "JOIN_TOUR", "HOTEL", "CRUISE", "GUIDE", "MEAL", "TICKET", "WATER", "INSURANCE", "EVISA", "TIPS", "SURCHARGE", "FLIGHT", "OVERSEAS_TOUR",
] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export const PRODUCT_CATEGORY_LABEL: Record<ProductCategory, string> = {
  TRANSPORT: "Xe",
  JOIN_TOUR: "Tour ghép",
  HOTEL: "Khách sạn",
  CRUISE: "Du thuyền / Tàu ngủ đêm",
  GUIDE: "Guide",
  MEAL: "Bữa ăn",
  TICKET: "Vé thắng cảnh",
  WATER: "Nước uống",
  INSURANCE: "Bảo hiểm",
  EVISA: "eVisa",
  TIPS: "Tips",
  SURCHARGE: "Phụ thu",
  FLIGHT: "Vé máy bay / tàu",
  OVERSEAS_TOUR: "Tour nước ngoài",
};
/** Nhóm dịch vụ tương ứng trong Phiếu điều tour */
export const PRODUCT_TO_SERVICE: Record<ProductCategory, "HOTEL" | "TRANSPORT" | "GUIDE" | "JOIN_TOUR" | "FLIGHT" | "TICKET" | "OTHER"> = {
  TRANSPORT: "TRANSPORT", JOIN_TOUR: "JOIN_TOUR", HOTEL: "HOTEL", CRUISE: "HOTEL", GUIDE: "GUIDE", MEAL: "OTHER", TICKET: "TICKET",
  WATER: "OTHER", INSURANCE: "OTHER", EVISA: "OTHER", TIPS: "OTHER", SURCHARGE: "OTHER", FLIGHT: "FLIGHT", OVERSEAS_TOUR: "OTHER",
};

export const REGIONS = ["NORTH", "CENTRAL", "SOUTH", "PHU_QUOC", "CAMBODIA", "LAOS", "THAILAND"] as const;
export type Region = (typeof REGIONS)[number];
export const REGION_LABEL: Record<Region, string> = {
  NORTH: "Miền Bắc", CENTRAL: "Miền Trung", SOUTH: "Miền Nam", PHU_QUOC: "Phú Quốc", CAMBODIA: "Campuchia", LAOS: "Lào", THAILAND: "Thái Lan",
};

export const UNITS = ["VEHICLE_TRIP", "PAX", "ROOM_NIGHT", "DAY", "MEAL", "TICKET", "ITEM"] as const;
export type Unit = (typeof UNITS)[number];
export const UNIT_LABEL: Record<Unit, string> = {
  VEHICLE_TRIP: "xe/chuyến", PAX: "khách", ROOM_NIGHT: "phòng/đêm", DAY: "ngày", MEAL: "bữa", TICKET: "vé", ITEM: "lần",
};

export const SEASONS = ["NORMAL", "PEAK", "TET"] as const;
export type Season = (typeof SEASONS)[number];
export const SEASON_LABEL: Record<Season, string> = { NORMAL: "Thường", PEAK: "Cao điểm", TET: "Tết" };

export const DAY_TYPES = ["ALL", "WEEKDAY", "WEEKEND"] as const;
export type DayType = (typeof DAY_TYPES)[number];
export const DAY_TYPE_LABEL: Record<DayType, string> = { ALL: "Mọi ngày", WEEKDAY: "Ngày thường", WEEKEND: "Cuối tuần" };

export interface Supplier {
  id: string;
  /** Mã ổn định (D22) — import / xuất khớp theo mã */
  code: string;
  name: string;
  legalName?: string;
  taxCode?: string;
  /** Loại NCC (SUPPLIER_TYPES, suppliers.ts); rỗng → suy từ `category` cũ */
  types?: string[];
  status?: "DRAFT" | "ACTIVE" | "INACTIVE" | "BLOCKED";
  cityId?: string;
  address?: string;
  website?: string;
  currency?: "VND" | "USD";
  paymentMethod?: "PREPAY" | "ON_SERVICE" | "AFTER_SERVICE" | "MONTHLY";
  paymentDays?: number;
  depositPct?: number;
  rating?: number;
  createdById?: string;
  createdAt?: string;
  /** Cột cũ (D1) — giữ để đọc dữ liệu cũ; giao diện mới dùng supplier_contact / supplier_bank_account */
  category?: string;
  region?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  /** Ghi chú thanh toán (chữ tự do) */
  paymentTerms?: string;
  bankInfo?: string;
  note?: string;
  /** = status DRAFT / ACTIVE (chọn được trong điều hành) */
  active: boolean;
}

export interface Product {
  id: string;
  category: ProductCategory;
  region?: Region;
  name: string;
  unit: Unit;
  vehicle?: string;
  km?: number;
  supplierId?: string;
  ruleNote?: string;
  descriptionEn?: string;
  /** Thành phố (bảng city) — rỗng = chưa gắn / dịch vụ chung */
  cityIds?: string[];
  active: boolean;
}

export interface ProductPrice {
  id: string;
  productId: string;
  season: Season;
  validFrom: ISODate;
  validTo: ISODate;
  dayType: DayType;
  minPax?: number;
  maxPax?: number;
  cost: number;
  note?: string;
}

/**
 * Cuối tuần: với phòng/đêm là đêm thứ Sáu & thứ Bảy (cách khách sạn tính);
 * các đơn vị khác là thứ Bảy & Chủ nhật.
 */
export function isWeekend(date: ISODate, unit: Unit): boolean {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
  return unit === "ROOM_NIGHT" ? dow === 5 || dow === 6 : dow === 6 || dow === 0;
}

const SEASON_RANK: Record<Season, number> = { NORMAL: 0, PEAK: 1, TET: 2 };

/**
 * Tìm giá vốn áp dụng cho 1 ngày và số khách.
 * Nhiều dòng cùng khớp → lấy dòng cụ thể nhất: mùa (Tết > Cao điểm > Thường), rồi có phân biệt ngày,
 * rồi có giới hạn số khách, cuối cùng là dòng có hiệu lực bắt đầu muộn nhất.
 */
export function priceFor(prices: ProductPrice[], unit: Unit, date: ISODate, pax?: number): ProductPrice | undefined {
  const weekend = isWeekend(date, unit);
  const ok = prices.filter(
    (p) =>
      p.validFrom <= date &&
      date <= p.validTo &&
      (p.dayType === "ALL" || (p.dayType === "WEEKEND") === weekend) &&
      (pax === undefined || ((p.minPax ?? 0) <= pax && pax <= (p.maxPax ?? Infinity))),
  );
  const score = (p: ProductPrice) => SEASON_RANK[p.season] * 4 + (p.dayType !== "ALL" ? 2 : 0) + (p.minPax !== undefined || p.maxPax !== undefined ? 1 : 0);
  return ok.sort((a, b) => score(b) - score(a) || b.validFrom.localeCompare(a.validFrom))[0];
}

/** Cảnh báo: 2 dòng giá trùng mùa + loại ngày + khoảng khách và chồng ngày hiệu lực (không biết dùng dòng nào) */
export function overlappingPrices(prices: ProductPrice[]): [ProductPrice, ProductPrice][] {
  const out: [ProductPrice, ProductPrice][] = [];
  const paxOverlap = (a: ProductPrice, b: ProductPrice) => (a.minPax ?? 0) <= (b.maxPax ?? Infinity) && (b.minPax ?? 0) <= (a.maxPax ?? Infinity);
  for (let i = 0; i < prices.length; i++) {
    for (let j = i + 1; j < prices.length; j++) {
      const a = prices[i];
      const b = prices[j];
      if (a.season !== b.season || a.dayType !== b.dayType) continue;
      if (Boolean(a.minPax ?? a.maxPax) !== Boolean(b.minPax ?? b.maxPax)) continue;
      if (a.validFrom <= b.validTo && b.validFrom <= a.validTo && paxOverlap(a, b)) out.push([a, b]);
    }
  }
  return out;
}

/** Những ngày trong khoảng không có giá nào (để nhắc cập nhật bảng giá) — trả về các đoạn [từ, đến] */
export function uncoveredRanges(prices: ProductPrice[], from: ISODate, to: ISODate, addDays: (d: ISODate, n: number) => ISODate): [ISODate, ISODate][] {
  const gaps: [ISODate, ISODate][] = [];
  let start: ISODate | null = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const covered = prices.some((p) => p.validFrom <= d && d <= p.validTo);
    if (!covered && !start) start = d;
    if (covered && start) {
      gaps.push([start, addDays(d, -1)]);
      start = null;
    }
  }
  if (start) gaps.push([start, to]);
  return gaps;
}
