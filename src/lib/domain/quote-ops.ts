import { PRODUCT_TO_SERVICE, defaultSupplierFor, priceVnd, supplierPriceFor, type Product, type ProductPrice, type Supplier, type SupplierProduct } from "./catalog";
import { addDays } from "./dates";
import { costCabins, costRooms, kmCost } from "./quote-auto";
import { selectableSupplier } from "./suppliers";
import { serviceAmount } from "./finance";
import { lineAmount, type QuoteLine } from "./quote";
import type { ISODate, OpsService, ServiceCategory } from "./types";

/** `beds`: số khách cần nửa phòng (`bedGuests`) */
export interface StayRooms { beds: number; rooms: number; singles: number }

/** Số phòng / cabin phải đặt. Số lượng sales sửa tay (khác số tự tính) thì giữ, chỉ làm tròn lên */
function fullRooms(l: Pick<QuoteLine, "category" | "unit" | "perPax" | "quantity">, stay?: StayRooms): number {
  const n = l.quantity || 0;
  if (!stay || stay.singles <= 0 || stay.beds <= 1) return Math.ceil(n);
  const auto = l.unit === "ROOM_NIGHT" ? costRooms(stay.beds, stay.rooms, stay.singles) : l.category === "CRUISE" && l.perPax === 2 ? costCabins(stay.beds, stay.rooms, stay.singles) : undefined;
  return Math.ceil(n === auto ? n + stay.singles / 2 : n);
}

/**
 * Báo giá khách chốt → các dòng Phiếu điều tour (trạng thái Pending, giá = giá vốn lúc báo).
 * Điều hành xác nhận nhà cung cấp và sửa giá thực sau.
 */
export function opsServicesFromQuote(
  lines: QuoteLine[],
  start: ISODate,
  products: Map<string, Product>,
  suppliers: Map<string, Supplier>,
  /** D22 GĐ2: NCC mặc định (sở hữu → ưu tiên → duy nhất) + giá riêng của NCC đó; không có giá NCC → giữ giá vốn báo giá */
  rates?: { links: SupplierProduct[]; prices: ProductPrice[]; usdRate: number; pax?: number },
  /** Ngày (dayNo) → tên thành phố điểm đến của ngày trong báo giá → ô Vùng của dịch vụ */
  dayCity?: Map<number, string>,
  /** Khách ở phòng đơn: báo giá thu nửa phòng còn lại bằng phụ thu → phiếu điều tour cộng lại cho đủ phòng */
  stay?: StayRooms,
): Omit<OpsService, "id" | "bookingId">[] {
  // Giá theo từng dịch vụ: bảng giá truyền vào là của cả danh mục, không lọc thì lấy nhầm giá dịch vụ khác của cùng NCC
  const pricesOf = new Map<string, ProductPrice[]>();
  for (const x of rates?.prices ?? []) {
    const xs = pricesOf.get(x.productId);
    if (xs) xs.push(x);
    else pricesOf.set(x.productId, [x]);
  }
  return lines
    .filter((l) => lineAmount(l) > 0 || l.unitCost > 0)
    .map((l) => {
      const p = l.productId ? products.get(l.productId) : undefined;
      const sid = p ? (rates ? defaultSupplierFor(p, rates.links) : p.supplierId) : undefined;
      const found = sid ? suppliers.get(sid) : undefined;
      // NCC chung bị chặn / ngưng thì không tự chọn (NCC sở hữu vẫn giữ như trước)
      const sup = found && (found.id === p?.supplierId || selectableSupplier(found)) ? found : undefined;
      const category: ServiceCategory = PRODUCT_TO_SERVICE[l.category];
      const date = l.dayNo ? addDays(start, l.dayNo - 1) : start;
      const nights = l.unit === "ROOM_NIGHT" ? l.times : 0;
      // Dịch vụ chung có giá riêng của NCC → dùng giá NCC (USD đổi VND); dịch vụ của chính NCC → giá báo đã là giá NCC
      const sp = p && sup && rates && !p.supplierId ? supplierPriceFor(pricesOf.get(p.id) ?? [], p, sup.id, date, rates.pax) : undefined;
      const unitPrice = sp ? kmCost(priceVnd(sp, rates!.usdRate), p?.km, l.km)! : l.unitCost; // xe đi khác km gốc: theo km của dòng như lúc báo giá
      const usdNote = sp?.currency === "USD" ? `Giá NCC ${sp.cost} USD` : undefined;
      return {
        category,
        region: l.dayNo ? dayCity?.get(l.dayNo) : undefined,
        supplierId: sup?.id,
        supplierName: sup?.name,
        date,
        checkOut: nights > 0 ? addDays(date, nights) : undefined,
        description: l.name,
        detail: p?.vehicle,
        status: "PENDING" as const,
        unitPrice,
        // Báo giá đoàn lẻ tính nửa phòng — đặt phòng thì phải đủ phòng
        quantity: (l.unit === "ROOM_NIGHT" || l.category === "CRUISE" ? fullRooms(l, stay) : l.quantity || 0) * (l.times || 0),
        productId: l.productId ?? undefined,
        quoteLineId: l.id,
        note: [l.note, usdNote].filter(Boolean).join(" · ") || undefined,
      };
    });
}

export interface CostComparison {
  quoted: number;
  actual: number;
  diff: number;
  /** % chênh so với vốn báo giá (dương = thực tế đắt hơn) */
  diffPct: number | null;
  /** Dòng có trong báo giá: vốn báo ↔ vốn thực (dịch vụ huỷ tính 0) */
  rows: { lineId: string; name: string; quoted: number; actual: number }[];
  /** Dịch vụ thêm ngoài báo giá */
  extra: { id: string; description: string; actual: number }[];
}

export function compareCosts(quoteLines: QuoteLine[], services: OpsService[]): CostComparison {
  const live = services.filter((s) => s.status !== "CANCELLED");
  const rows = quoteLines.map((l) => {
    const actual = live.filter((s) => s.quoteLineId === l.id).reduce((t, s) => t + serviceAmount(s), 0);
    return { lineId: l.id ?? "", name: l.name, quoted: lineAmount(l), actual };
  });
  const ids = new Set(quoteLines.map((l) => l.id));
  const extra = live.filter((s) => !s.quoteLineId || !ids.has(s.quoteLineId)).map((s) => ({ id: s.id, description: s.description, actual: serviceAmount(s) }));
  const quoted = rows.reduce((t, r) => t + r.quoted, 0);
  const actual = rows.reduce((t, r) => t + r.actual, 0) + extra.reduce((t, x) => t + x.actual, 0);
  return { quoted, actual, diff: actual - quoted, diffPct: quoted > 0 ? ((actual - quoted) / quoted) * 100 : null, rows, extra };
}

/**
 * Vốn báo giá của từng dòng phiếu điều tour (theo `quoteLineId` → dòng của bản chính).
 * Nhiều dịch vụ cùng 1 dòng báo giá: vốn ghi ở dịch vụ đầu tiên còn hiệu lực, các dòng sau 0 (không tính trùng).
 * Dịch vụ thêm ngoài báo giá: không có trong map.
 */
export function quotedCostByService(quoteLines: QuoteLine[], services: OpsService[]): Map<string, number> {
  const byLine = new Map(quoteLines.filter((l) => l.id).map((l) => [l.id!, lineAmount(l)]));
  const used = new Set<string>();
  const out = new Map<string, number>();
  const ordered = [...services].sort((a, b) => Number(a.status === "CANCELLED") - Number(b.status === "CANCELLED"));
  for (const s of ordered) {
    if (!s.quoteLineId || !byLine.has(s.quoteLineId)) continue;
    out.set(s.id, used.has(s.quoteLineId) || s.status === "CANCELLED" ? 0 : byLine.get(s.quoteLineId)!);
    used.add(s.quoteLineId);
  }
  return out;
}
