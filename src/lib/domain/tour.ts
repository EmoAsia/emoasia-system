import { REGIONS, REGION_LABEL, type ProductCategory, type Region, type Unit } from "./catalog";
import type { BlockKind, QuoteBlock } from "./program";
import { quoteTotals, type QuoteDay, type QuoteLine, type QuoteRounding } from "./quote";
import { autoQty, guideDays, kmCost, suggestedOption, type AutoCtx, type ProductGroup, type VehicleRule } from "./quote-auto";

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
  /** Các miền tour đi qua (cột region cũ không dùng nữa) */
  regions?: Region[];
  introEn?: string;
  coverImageUrl?: string;
  note?: string;
  active: boolean;
  /** Lần cuối bấm "Cập nhật giá" (lấy lại giá vốn dự phòng từ danh mục) */
  priceCheckedAt?: string;
  /** Gợi ý thời điểm đi, vd. "Tháng 10–4" */
  seasonNote?: string;
  /** Nhãn tìm kiếm, cách nhau bằng dấu phẩy */
  tags?: string;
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
  /** 1 đơn vị / N khách */
  perPax?: number | null;
  /** Xe tính theo km: số km (trống = km định mức của sản phẩm) */
  km?: number | null;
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
  /** Giá vốn danh mục (VND) của sản phẩm cho dòng (theo ngày + số khách + số đêm — `catalogCost`); undefined = không có giá */
  priceOf?: (productId: string, unit: Unit, dayNo: number | null, nights: number) => number | undefined;
  /** Dịch vụ (gộp lựa chọn) của sản phẩm — để đổi loại xe theo số khách */
  groupOf?: (productId: string) => ProductGroup | undefined;
  /** Đặt dòng vào ngày này (chèn tour ngày); không có = giữ ngày của tour */
  atDay?: number;
  /** Quy tắc chọn xe (Thông số kinh doanh) */
  vehicleRules?: VehicleRule[];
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
    // Dòng đặt vào 1 ngày cụ thể: nước / tips… tính cho ngày đó, không phải cả hành trình
    days: o.atDay ? 1 : Math.max(1, days),
    guideDays: guideDays(tourLines.map((l) => ({ ...l, times: timesOf(l) }))),
    vehicles: o.vehicleRules,
  };
  return [...tourLines]
    .sort((a, b) => (a.dayNo ?? 999) - (b.dayNo ?? 999) || a.sort - b.sort)
    .map((l, i) => {
      let productId = l.productId ?? null;
      let name = l.name;
      if (productId && l.category === "TRANSPORT" && o.groupOf) {
        const g = o.groupOf(productId);
        const cur = g?.options.find((x) => x.product.id === productId);
        const next = g ? suggestedOption(g, ctx.pax, o.vehicleRules) : undefined;
        if (cur && next && /^\d+\s*chỗ/i.test(cur.label) && next.product.id !== productId) {
          productId = next.product.id;
          name = next.product.vehicle ? `${next.product.name} · ${next.product.vehicle}` : next.product.name;
        }
      }
      const dayNo = o.atDay ?? l.dayNo ?? null;
      const a = autoQty({ ...l, name }, ctx);
      // Xe theo km: giá danh mục là cho km định mức của sản phẩm → theo km của dòng
      const productKm = productId ? o.groupOf?.(productId)?.options.find((x) => x.product.id === productId)?.product.km : undefined;
      const cost = kmCost(productId ? o.priceOf?.(productId, l.unit, dayNo, l.times ?? a.times ?? 1) : undefined, productKm, l.km);
      return {
        dayNo, sort: i, productId, category: l.category, name, unit: l.unit,
        unitCost: cost ?? l.unitCost ?? 0,
        quantity: l.perPax ? a.quantity : l.quantity ?? a.quantity,
        times: l.times ?? a.times ?? 1,
        perPax: l.perPax ?? null,
        km: l.km ?? null,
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
        dayNo: i + 1, title: d?.title, meals: d?.meals, overnight: d?.overnight, cityId: d?.cityId, destCityIds: d?.destCityIds, route: d?.route, descriptionEn: d?.descriptionEn, imageUrl: d?.imageUrl,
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
  /** Ngày của tour lấy ra (mặc định ngày 1) */
  srcDayNo = 1,
): { day: D; lines: QuoteLine[] } {
  const t = tourDays.find((x) => x.dayNo === srcDayNo);
  const desc = t?.descriptionEn?.trim();
  return {
    day: {
      ...day,
      title: day.title?.trim() ? day.title : (t?.title || tour.name),
      route: day.route?.trim() ? day.route : t?.route,
      overnight: day.overnight?.trim() || day.cityId ? day.overnight : t?.overnight,
      cityId: day.cityId || t?.cityId,
      destCityIds: [...new Set([...(day.destCityIds ?? []), ...(t?.destCityIds ?? []), ...(t?.cityId && day.cityId && t.cityId !== day.cityId ? [t.cityId] : [])])],
      meals: mergeMeals(day.meals, t?.meals),
      imageUrl: day.imageUrl || t?.imageUrl,
      descriptionEn: desc ? (day.descriptionEn?.trim() ? `${day.descriptionEn.trim()}\n\n${desc}` : desc) : day.descriptionEn,
    },
    lines: linesFromTour(pickLines(tourDays, tourLines, srcDayNo), quoteDays, { ...o, atDay: day.dayNo }),
  };
}

/** Dịch vụ của 1 ngày tour; tour chỉ có 1 ngày thì kèm dịch vụ chung (không gắn ngày) của tour */
function pickLines(tourDays: TourDay[], tourLines: TourLine[], dayNo: number) {
  const single = Math.max(1, ...tourDays.map((d) => d.dayNo)) === 1;
  return tourLines.filter((l) => l.dayNo === dayNo || (single && !l.dayNo));
}

/**
 * Chèn các ngày đã chọn của 1 tour mẫu thành ngày mới ngay sau ngày `after` (0 = lên đầu):
 * ngày / dịch vụ phía sau dồn xuống; chép tiêu đề, bữa, điểm đến, tuyến, mô tả, ảnh, dịch vụ (số lượng theo số khách, giá theo ngày mới).
 * Không chép Bao gồm / Không bao gồm (thuộc cả chương trình).
 */
export function insertTourDaysAfter<D extends QuoteDay, L extends Pick<QuoteLine, "dayNo">>(
  days: D[],
  lines: L[],
  after: number,
  tourDays: TourDay[],
  tourLines: TourLine[],
  pick: number[],
  o: Omit<BuildOpts, "atDay">,
): { days: (D | QuoteDay)[]; lines: (L | QuoteLine)[]; added: number } {
  const picked = [...new Set(pick)].sort((a, b) => a - b);
  const k = picked.length;
  const total = days.length + k;
  const shiftedDays = days.map((d) => (d.dayNo > after ? { ...d, dayNo: d.dayNo + k } : d));
  const shiftedLines = lines.map((l) => (l.dayNo && l.dayNo > after ? { ...l, dayNo: l.dayNo + k } : l));
  const newDays: QuoteDay[] = picked.map((src, i) => {
    const t = tourDays.find((x) => x.dayNo === src);
    return {
      dayNo: after + 1 + i, title: t?.title, meals: t?.meals, overnight: t?.overnight, cityId: t?.cityId, destCityIds: t?.destCityIds, route: t?.route,
      descriptionEn: t?.descriptionEn, imageUrl: t?.imageUrl,
    };
  });
  const newLines = picked.flatMap((src, i) => linesFromTour(pickLines(tourDays, tourLines, src), total, { ...o, atDay: after + 1 + i }));
  return {
    days: [...shiftedDays, ...newDays].sort((a, b) => a.dayNo - b.dayNo),
    lines: [...shiftedLines, ...newLines],
    added: k,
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
      quantity: l.perPax || l.quantity === a.quantity ? null : l.quantity,
      perPax: l.perPax ?? null,
      km: l.km ?? null,
      times: a.times !== undefined ? (l.times === a.times ? null : l.times) : l.times === 1 ? null : l.times,
      note: l.note,
    };
  });
}

// ---------------- Giá từ (theo số khách) & phụ thu phòng đơn ----------------

/** Các cỡ đoàn hiện ở bảng "Giá từ" của tour */
export const PRICE_GRID_PAX = [2, 4, 6, 10] as const;

/**
 * Giá vốn phụ thu phòng đơn / khách (như sheet): khách sạn / du thuyền tính theo phòng/đêm — giá phòng ÷ 2 × số đêm;
 * du thuyền tính theo khách (giá / khách ở cabin đôi) — khách đi 1 mình trả thêm đúng 1 suất: giá / khách × số đêm (giá theo cabin: chia số khách / cabin).
 */
export function singleSupplementCost(lines: Pick<QuoteLine, "category" | "unit" | "unitCost" | "times" | "perPax">[]): number {
  return lines.reduce((t, l) => {
    const room = (l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT";
    const cabin = l.category === "CRUISE" && l.unit === "PAX";
    return room ? t + ((l.unitCost || 0) / 2) * (l.times || 0) : cabin ? t + ((l.unitCost || 0) / Math.max(1, l.perPax || 1)) * (l.times || 0) : t;
  }, 0);
}

/** Giá bán phụ thu phòng đơn / khách: cùng % lợi nhuận land (trên giá bán), làm tròn đến đồng như sheet */
export function singleSupplementSell(cost: number, marginLand: number, _rounding?: QuoteRounding): number {
  if (!(cost > 0)) return 0;
  const sell = marginLand < 100 ? cost / (1 - marginLand / 100) : cost;
  return Math.round(sell);
}

export interface PriceGridRow {
  pax: number;
  /** Giá / khách (VND, làm tròn như sheet) */
  pricePerPax: number;
  pricePerPaxUsd: number;
  marginLand: number;
  /** Phụ thu phòng đơn / khách (VND) */
  singleSupplement: number;
  /** Số dòng chưa có giá vốn */
  missing: number;
}

/**
 * Bảng "Giá từ" của tour: mỗi cỡ đoàn tính lại số lượng (quote-auto), giá vốn theo ngày đến + số khách,
 * % lợi nhuận land tối thiểu theo cỡ đoàn; phòng đôi (số phòng = ceil(khách / 2)).
 */
export function tourPriceGrid(
  tourLines: TourLine[],
  days: number,
  o: {
    paxList?: readonly number[];
    priceOf?: (productId: string, unit: Unit, dayNo: number | null, pax: number, nights: number) => number | undefined;
    groupOf?: (productId: string) => ProductGroup | undefined;
    margins: (pax: number) => { marginLand: number; marginFlight: number; marginOverseas: number };
    usdRate: number;
    vehicleRules?: VehicleRule[];
  },
): PriceGridRow[] {
  return (o.paxList ?? PRICE_GRID_PAX).map((n) => {
    const lines = linesFromTour(tourLines, days, {
      pax: n, rooms: Math.ceil(n / 2), groupOf: o.groupOf, vehicleRules: o.vehicleRules,
      priceOf: o.priceOf ? (pid, unit, dayNo, nights) => o.priceOf!(pid, unit, dayNo, n, nights) : undefined,
    });
    const m = o.margins(n);
    const t = quoteTotals({ adults: n, children: 0, ...m, usdRate: o.usdRate }, lines);
    return {
      pax: n, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd, marginLand: m.marginLand,
      singleSupplement: singleSupplementSell(singleSupplementCost(lines), m.marginLand),
      missing: lines.filter((l) => !l.unitCost).length,
    };
  });
}

/** Các miền theo thứ tự chuẩn (REGIONS), bỏ trùng / giá trị lạ */
export function normRegions(rs: readonly (string | undefined | null)[] | undefined): Region[] {
  const set = new Set((rs ?? []).filter(Boolean));
  return REGIONS.filter((r) => set.has(r));
}

/** Các miền mà dịch vụ danh mục của tour / báo giá đi qua */
export function regionsOfLines(lines: Pick<TourLine, "productId">[], regionOf: (productId: string) => Region | undefined): Region[] {
  return normRegions(lines.map((l) => (l.productId ? regionOf(l.productId) : undefined)));
}

/** "Bắc · Trung · Nam" */
export const regionsLabel = (rs: readonly Region[] | undefined, short = true) =>
  (rs ?? []).map((r) => (short ? REGION_LABEL[r].replace(/^Miền /, "") : REGION_LABEL[r])).join(" · ");
