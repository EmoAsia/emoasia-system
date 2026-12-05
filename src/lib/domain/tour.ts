import type { ProductCategory, Region, Unit } from "./catalog";
import type { BlockKind, QuoteBlock } from "./program";
import type { QuoteDay, QuoteLine } from "./quote";
import { autoQty, guideDays, suggestedOption, type AutoCtx, type ProductGroup } from "./quote-auto";

/**
 * Tour / chương trình mẫu (tour product) — entity độc lập.
 * Request chọn tour ở ô "Ref package"; báo giá chép (snapshot) lịch trình + nội dung + dịch vụ từ tour.
 * Tour ½ ngày / 1 ngày dùng làm khối chèn vào 1 ngày của báo giá.
 */
export interface TourProduct {
  id: string;
  code?: string;
  name: string;
  /** 0.5 = nửa ngày */
  durationDays: number;
  region?: Region;
  introEn?: string;
  coverImageUrl?: string;
  note?: string;
  active: boolean;
  createdById?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type TourDay = Omit<QuoteDay, "quoteId"> & { tourProductId?: string };

export interface TourLine {
  id?: string;
  tourProductId?: string;
  dayNo?: number | null;
  sort: number;
  productId?: string | null;
  category: ProductCategory;
  name: string;
  unit: Unit;
  /** Dòng tự nhập: giá vốn; dòng danh mục: giá dự phòng khi danh mục không có giá cho ngày đó */
  unitCost: number;
  /** null = tự tính theo số khách lúc tạo báo giá */
  quantity?: number | null;
  /** null = tự tính (nước, tips) hoặc 1 */
  times?: number | null;
  note?: string;
}

export interface TourBlock {
  id?: string;
  tourProductId?: string;
  kind: BlockKind;
  title: string;
  bodyEn: string;
  sort: number;
}

/** Số ngày lịch trình của tour (½ ngày → 1 ngày) */
export const tourDayCount = (durationDays: number) => Math.max(1, Math.ceil(durationDays - 1e-9));

/** Tour dùng để chèn vào 1 ngày của báo giá */
export const isDayTour = (t: Pick<TourProduct, "durationDays">) => t.durationDays <= 1;

/** "½ ngày", "1 ngày", "5N4Đ" */
export function durationLabel(d: number): string {
  if (d < 1) return "½ ngày";
  if (d === 1) return "1 ngày";
  const n = tourDayCount(d);
  return `${n}N${n - 1}Đ`;
}

/** "5D4N" — giống cách sales ghi Ref package */
export function durationCode(d: number): string {
  if (d < 1) return "Half day";
  const n = tourDayCount(d);
  return n === 1 ? "1D" : `${n}D${n - 1}N`;
}

export interface QuoteDraft {
  days: QuoteDay[];
  lines: QuoteLine[];
  blocks: QuoteBlock[];
}

interface BuildOpts {
  pax: number;
  rooms: number;
  /** Giá vốn danh mục của sản phẩm cho dòng (theo ngày + số khách); undefined = không có giá */
  priceOf?: (productId: string, unit: Unit, dayNo: number | null) => number | undefined;
  /** Dịch vụ (gộp lựa chọn) của sản phẩm — để đổi loại xe theo số khách */
  groupOf?: (productId: string) => ProductGroup | undefined;
  /** Đặt dòng vào ngày này (chèn tour ngày); không có = giữ ngày của tour */
  atDay?: number;
}

/**
 * Dòng dịch vụ báo giá từ dòng mẫu của tour: số lượng NULL → tự tính theo số khách (quote-auto.ts);
 * xe có loại "N chỗ" → đổi sang loại xe hợp số khách (cùng dịch vụ); giá lấy từ danh mục theo ngày + số khách.
 */
export function linesFromTour(tourLines: TourLine[], days: number, o: BuildOpts): QuoteLine[] {
  const timesOf = (l: TourLine) => l.times ?? 1;
  const ctx: AutoCtx = {
    pax: Math.max(1, o.pax),
    rooms: Math.max(1, o.rooms),
    days: Math.max(1, days),
    guideDays: guideDays(tourLines.map((l) => ({ ...l, times: timesOf(l) }))),
  };
  return [...tourLines]
    .sort((a, b) => (a.dayNo ?? 999) - (b.dayNo ?? 999) || a.sort - b.sort)
    .map((l, i) => {
      let productId = l.productId ?? null;
      let name = l.name;
      if (productId && l.category === "TRANSPORT" && o.groupOf) {
        const g = o.groupOf(productId);
        const cur = g?.options.find((x) => x.product.id === productId);
        const next = g ? suggestedOption(g, ctx.pax) : undefined;
        if (cur && next && /^\d+\s*chỗ/i.test(cur.label) && next.product.id !== productId) {
          productId = next.product.id;
          name = next.product.vehicle ? `${next.product.name} · ${next.product.vehicle}` : next.product.name;
        }
      }
      const dayNo = o.atDay ?? l.dayNo ?? null;
      const a = autoQty(l, ctx);
      const cost = productId ? o.priceOf?.(productId, l.unit, dayNo) : undefined;
      return {
        dayNo, sort: i, productId, category: l.category, name, unit: l.unit,
        unitCost: cost ?? l.unitCost ?? 0,
        quantity: l.quantity ?? a.quantity,
        times: l.times ?? a.times ?? 1,
        note: l.note,
      };
    });
}

/** Báo giá mới từ tour: lịch trình theo ngày, Includes / Excludes, dịch vụ */
export function quoteFromTour(tour: Pick<TourProduct, "durationDays">, days: TourDay[], lines: TourLine[], blocks: TourBlock[], o: BuildOpts): QuoteDraft {
  const n = tourDayCount(tour.durationDays);
  const byNo = new Map(days.map((d) => [d.dayNo, d]));
  return {
    days: Array.from({ length: n }, (_, i) => {
      const d = byNo.get(i + 1);
      return {
        dayNo: i + 1, title: d?.title, meals: d?.meals, overnight: d?.overnight, route: d?.route, descriptionEn: d?.descriptionEn, imageUrl: d?.imageUrl,
      };
    }),
    lines: linesFromTour(lines.filter((l) => !l.dayNo || l.dayNo <= n), n, o),
    blocks: [...blocks].sort((a, b) => a.sort - b.sort).map((b, i) => ({ kind: b.kind, title: b.title, bodyEn: b.bodyEn, sort: i })),
  };
}

const mergeMeals = (a?: string, b?: string) => {
  const s = new Set([...(a ?? "").split("/"), ...(b ?? "").split("/")].filter(Boolean));
  return ["B", "L", "D"].filter((x) => s.has(x)).join("/") || undefined;
};

/**
 * Chèn tour ½ ngày / 1 ngày vào 1 ngày của báo giá: tiêu đề / tuyến / nơi nghỉ điền nếu đang trống,
 * bữa ăn gộp, mô tả nối thêm; dịch vụ của tour (ngày 1 + dịch vụ chung) thêm vào ngày đó.
 */
export function insertDayTour<D extends QuoteDay>(
  day: D,
  tour: Pick<TourProduct, "name">,
  tourDays: TourDay[],
  tourLines: TourLine[],
  quoteDays: number,
  o: Omit<BuildOpts, "atDay">,
): { day: D; lines: QuoteLine[] } {
  const t = tourDays.find((x) => x.dayNo === 1);
  const desc = t?.descriptionEn?.trim();
  return {
    day: {
      ...day,
      title: day.title?.trim() ? day.title : (t?.title || tour.name),
      route: day.route?.trim() ? day.route : t?.route,
      overnight: day.overnight?.trim() ? day.overnight : t?.overnight,
      meals: mergeMeals(day.meals, t?.meals),
      imageUrl: day.imageUrl || t?.imageUrl,
      descriptionEn: desc ? (day.descriptionEn?.trim() ? `${day.descriptionEn.trim()}\n\n${desc}` : desc) : day.descriptionEn,
    },
    lines: linesFromTour(tourLines.filter((l) => !l.dayNo || l.dayNo === 1), quoteDays, { ...o, atDay: day.dayNo }),
  };
}

/**
 * Lưu báo giá thành tour: số lượng đang đúng số tự tính → để NULL (tự tính lại theo số khách khi dùng tour),
 * số sửa tay giữ nguyên.
 */
export function tourLinesFromQuote(lines: QuoteLine[], ctx: AutoCtx): TourLine[] {
  return lines.map((l, i) => {
    const a = autoQty(l, ctx);
    return {
      dayNo: l.dayNo ?? null, sort: i, productId: l.productId ?? null, category: l.category, name: l.name, unit: l.unit, unitCost: l.unitCost,
      quantity: l.quantity === a.quantity ? null : l.quantity,
      times: a.times !== undefined ? (l.times === a.times ? null : l.times) : l.times === 1 ? null : l.times,
      note: l.note,
    };
  });
}
