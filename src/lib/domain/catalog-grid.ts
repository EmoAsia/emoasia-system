/**
 * Dịch vụ → lựa chọn (CATALOG.md §8b): các sản phẩm cùng mã dịch vụ là các lựa chọn của một dịch vụ
 * (hạng phòng của 1 khách sạn, loại xe của 1 tuyến, cabin, set menu…). Lưới giá: dòng = lựa chọn, cột = "khung giá"
 * (mùa + thời gian + loại ngày + loại khách + khoảng khách + tiền tệ), ô = giá chuẩn của lựa chọn trong khung đó.
 */
import type { DayType, PaxType, Product, ProductPrice, Season } from "./catalog";
import type { ISODate } from "./types";

/** So khớp không dấu, không phân biệt hoa thường */
export const foldText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();

/** Trường của dịch vụ — sửa ở một lựa chọn thì áp cho mọi lựa chọn cùng dịch vụ */
export const SERVICE_FIELDS = ["category", "region", "unit", "supplierId", "cityIds"] as const;

/** Tên dịch vụ (bỏ phần "— nhãn lựa chọn" ở cuối tên); chấp nhận —, – hoặc - */
export function serviceBaseName(name: string, option?: string | null): string {
  if (!option) return name;
  const esc = option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = name.match(new RegExp(`^(.*?)\\s*[—–-]\\s*${esc}$`));
  return m && m[1] ? m[1] : name;
}

/** Tên đầy đủ của lựa chọn: "Tên dịch vụ — nhãn" */
export function optionName(base: string, label?: string | null): string {
  const b = base.trim();
  const l = label?.trim();
  return l ? `${b} — ${l}` : b;
}

/** Các lựa chọn cùng dịch vụ với `p` (kể cả `p`), sắp theo số chỗ rồi nhãn. Không có mã dịch vụ → chỉ mình nó. */
export function serviceOptions<P extends Pick<Product, "id" | "serviceCode" | "category" | "optionLabel" | "vehicleSeats" | "name">>(products: P[], p: P): P[] {
  const code = p.serviceCode?.trim().toUpperCase();
  const list = code ? products.filter((x) => x.category === p.category && x.serviceCode?.trim().toUpperCase() === code) : [p];
  if (!list.some((x) => x.id === p.id)) list.push(p);
  return list.sort(
    (a, b) =>
      (a.vehicleSeats ?? Infinity) - (b.vehicleSeats ?? Infinity) ||
      (a.optionLabel ?? a.name).localeCompare(b.optionLabel ?? b.name, "vi", { numeric: true }),
  );
}

/** Số chỗ đọc từ nhãn "16 chỗ" / "16 seats" / "16S" (xe) */
export function seatsFromLabel(label: string): number | undefined {
  const m = label.match(/(?<!\d)(\d{1,3})\s*(chỗ|cho|seats?|s)(?![\p{L}\d])/iu);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 100 ? n : undefined;
}

export interface PriceSlot {
  season: Season;
  validFrom: ISODate;
  validTo: ISODate;
  dayType: DayType;
  paxType: PaxType;
  minPax?: number;
  maxPax?: number;
  currency: "VND" | "USD";
}

export function slotOf(p: Pick<ProductPrice, "season" | "validFrom" | "validTo" | "dayType" | "paxType" | "minPax" | "maxPax" | "currency">): PriceSlot {
  return {
    season: p.season, validFrom: p.validFrom, validTo: p.validTo, dayType: p.dayType, paxType: p.paxType ?? "ALL",
    ...(p.minPax != null ? { minPax: p.minPax } : {}), ...(p.maxPax != null ? { maxPax: p.maxPax } : {}), currency: p.currency ?? "VND",
  };
}

export function slotKey(s: PriceSlot): string {
  return [s.validFrom, s.validTo, s.season, s.dayType, s.paxType, s.minPax ?? "", s.maxPax ?? "", s.currency].join("|");
}

const SEASON_ORDER: Record<Season, number> = { NORMAL: 0, PEAK: 1, TET: 2 };
const DAY_ORDER: Record<DayType, number> = { ALL: 0, WEEKDAY: 1, WEEKEND: 2 };
const PAX_ORDER: Record<PaxType, number> = { ALL: 0, ADULT: 1, CHILD: 2, INFANT: 3 };

export function compareSlots(a: PriceSlot, b: PriceSlot): number {
  return (
    a.validFrom.localeCompare(b.validFrom) || a.validTo.localeCompare(b.validTo) || SEASON_ORDER[a.season] - SEASON_ORDER[b.season] ||
    DAY_ORDER[a.dayType] - DAY_ORDER[b.dayType] || PAX_ORDER[a.paxType] - PAX_ORDER[b.paxType] ||
    (a.minPax ?? 0) - (b.minPax ?? 0) || a.currency.localeCompare(b.currency)
  );
}

/** Khung giá có hiệu lực trong năm `year` (giao với 01/01–31/12) */
export const slotInYear = (s: Pick<PriceSlot, "validFrom" | "validTo">, year: number) => s.validFrom <= `${year}-12-31` && s.validTo >= `${year}-01-01`;

export interface PriceGrid {
  slots: (PriceSlot & { key: string })[];
  /** productId → khoá khung → dòng giá */
  cells: Map<string, Map<string, ProductPrice>>;
  /** Năm có giá (để chọn) */
  years: number[];
}

/** Lưới giá chuẩn của các lựa chọn (bỏ giá riêng NCC), lọc theo năm */
export function priceGrid(optionIds: string[], prices: ProductPrice[], year?: number): PriceGrid {
  const ids = new Set(optionIds);
  const rows = prices.filter((x) => ids.has(x.productId) && !x.supplierId);
  const years = new Set<number>();
  for (const r of rows) for (let y = Number(r.validFrom.slice(0, 4)); y <= Number(r.validTo.slice(0, 4)); y++) years.add(y);
  const slots = new Map<string, PriceSlot & { key: string }>();
  const cells = new Map<string, Map<string, ProductPrice>>();
  for (const r of rows) {
    const s = slotOf(r);
    if (year !== undefined && !slotInYear(s, year)) continue;
    const key = slotKey(s);
    if (!slots.has(key)) slots.set(key, { ...s, key });
    const m = cells.get(r.productId) ?? new Map<string, ProductPrice>();
    if (!m.has(key)) m.set(key, r);
    cells.set(r.productId, m);
  }
  return { slots: [...slots.values()].sort(compareSlots), cells, years: [...years].sort((a, b) => a - b) };
}

/**
 * Khung giá cho lựa chọn tạo nhanh từ báo giá: lấy khung của dịch vụ đang phủ ngày đó (ưu tiên mùa cụ thể, dòng mọi khách),
 * không có thì cả năm của ngày đó, mùa Thường.
 */
export function slotForDate(siblingPrices: ProductPrice[], date: ISODate): PriceSlot {
  const hit = siblingPrices
    .filter((x) => !x.supplierId && x.validFrom <= date && date <= x.validTo && x.dayType === "ALL" && (x.paxType ?? "ALL") === "ALL" && x.minPax == null && x.maxPax == null)
    .sort((a, b) => SEASON_ORDER[b.season] - SEASON_ORDER[a.season] || b.validFrom.localeCompare(a.validFrom))[0];
  if (hit) return slotOf(hit);
  const y = date.slice(0, 4);
  return { season: "NORMAL", validFrom: `${y}-01-01`, validTo: `${y}-12-31`, dayType: "ALL", paxType: "ALL", currency: "VND" };
}

/** Đọc số tiền gõ / dán: "1.250.000", "1,250,000", "1 250 000" → 1250000; USD giữ phần thập phân "12.5" */
export function parseMoney(raw: string, currency: "VND" | "USD" = "VND"): number | null | undefined {
  const t = raw.trim();
  if (!t) return null;
  const clean = currency === "USD" ? t.replace(/[,\s$]/g, "") : t.replace(/[.,\s₫đ]/gi, "");
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : undefined;
}

/** Bảng dán từ Excel / Sheet: dòng tách \n, cột tách tab */
export function parsePasted(text: string): string[][] {
  return text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map((r) => r.split("\t"));
}
