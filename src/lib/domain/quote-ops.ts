import { PRODUCT_TO_SERVICE, type Product, type Supplier } from "./catalog";
import { addDays } from "./dates";
import { serviceAmount } from "./finance";
import { lineAmount, type QuoteLine } from "./quote";
import type { ISODate, OpsService, ServiceCategory } from "./types";

/**
 * Báo giá khách chốt → các dòng Phiếu điều tour (trạng thái Pending, giá = giá vốn lúc báo).
 * Điều hành xác nhận nhà cung cấp và sửa giá thực sau.
 */
export function opsServicesFromQuote(
  lines: QuoteLine[],
  start: ISODate,
  products: Map<string, Product>,
  suppliers: Map<string, Supplier>,
): Omit<OpsService, "id" | "bookingId">[] {
  return lines
    .filter((l) => lineAmount(l) > 0 || l.unitCost > 0)
    .map((l) => {
      const p = l.productId ? products.get(l.productId) : undefined;
      const sup = p?.supplierId ? suppliers.get(p.supplierId) : undefined;
      const category: ServiceCategory = PRODUCT_TO_SERVICE[l.category];
      const date = l.dayNo ? addDays(start, l.dayNo - 1) : start;
      const nights = l.unit === "ROOM_NIGHT" ? l.times : 0;
      return {
        category,
        supplierId: sup?.id,
        supplierName: sup?.name,
        date,
        checkOut: nights > 0 ? addDays(date, nights) : undefined,
        description: l.name,
        detail: p?.vehicle,
        status: "PENDING" as const,
        unitPrice: l.unitCost,
        quantity: (l.quantity || 0) * (l.times || 0),
        productId: l.productId ?? undefined,
        quoteLineId: l.id,
        note: l.note,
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
