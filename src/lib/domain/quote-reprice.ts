import { catalogCostInfo, type Product, type ProductPrice } from "./catalog";
import type { ISODate } from "./types";
import { todayISO } from "./dates";
import { dayDate, type QuoteLine } from "./quote";
import { kmCost } from "./quote-auto";

/**
 * Giá vốn danh mục của dòng báo giá theo chuyến (ngày đến, số khách, tỷ giá) — một cách tính cho màn soạn, lúc lưu, giá cỡ nhóm
 * và lúc chép sang chuyến khác. Dòng sales sửa tay (`costManual`) không bao giờ bị ghi đè.
 */
type CostLine = Pick<QuoteLine, "productId" | "dayNo" | "times" | "km">;
export interface LineCostInfo {
  cost: number;
  /** Đang lấy giá năm cũ */
  oldYear?: number;
  /** Đêm Tết mà chưa có giá Tết */
  noTet?: boolean;
  /** Xe chưa có định mức, đang lấy giá nhà xe */
  tariff?: boolean;
  /** Giá danh mục ghi rõ chưa gồm VAT */
  noVat?: boolean;
}

export function lineCoster(o: {
  productOf: (id: string) => Pick<Product, "unit" | "km"> | undefined;
  pricesOf: (id: string) => ProductPrice[];
  startDate?: ISODate;
  usdRate: number;
  oldPct?: number;
}) {
  // Request chưa rõ ngày đến: giá tạm theo hôm nay (màn soạn nhắc, chưa có ngày thì không gửi khách được); chọn ngày thì tính lại
  const start = o.startDate || todayISO();
  /** undefined = dòng tự nhập, hoặc danh mục chưa có giá cho ngày / cỡ đoàn đó */
  return (l: CostLine, pax: number): LineCostInfo | undefined => {
    const p = l.productId ? o.productOf(l.productId) : undefined;
    const date = l.dayNo ? dayDate(start, l.dayNo) : start;
    const c = p && date ? catalogCostInfo(o.pricesOf(l.productId!), p.unit, date, { usdRate: o.usdRate, pax, nights: l.times, oldPct: o.oldPct }) : undefined;
    return c && { ...c, cost: kmCost(c.cost, p!.km, l.km)! };
  };
}
export type LineCoster = ReturnType<typeof lineCoster>;

/** Cộng % dịp lễ của nhà xe vào đơn giá: thành giá sửa tay (xoá trống ô giá để về giá danh mục); đổi ngày thì cộng lại / bỏ theo ngày mới (`rehold`) */
export const holidayPatch = (l: Pick<QuoteLine, "unitCost">, pct: number): Pick<QuoteLine, "unitCost" | "costManual"> => ({ unitCost: Math.round((l.unitCost * (100 + pct)) / 100_000) * 1000, costManual: true });

/** Giá danh mục dùng cho 1 dòng, undefined = không có */
type CostOf = (l: CostLine) => number | undefined;
/** % lễ của nhà xe cho dòng xe, undefined = ngày thường / không phải xe */
type PctOf = (l: CostLine) => number | undefined;

/** Dòng đang đúng bằng giá danh mục cũ + % lễ đã bấm cộng → giá cho ngày mới: còn dịp lễ thì cộng lại, ra khỏi lễ thì về giá danh mục */
function rehold<L extends CostLine & Pick<QuoteLine, "unitCost" | "costManual">>(l: L, was: number | undefined, wasPct: number | undefined, now: number | undefined, nowPct: number | undefined): L {
  if (!l.costManual || !wasPct || was === undefined || now === undefined || l.unitCost !== holidayPatch({ unitCost: was }, wasPct).unitCost) return l;
  const next = nowPct ? holidayPatch({ unitCost: now }, nowPct) : { unitCost: now, costManual: undefined };
  return next.unitCost === l.unitCost && nowPct ? l : { ...l, ...next };
}

/**
 * Đổi ngày đến / số khách / tỷ giá: dòng danh mục có giá đổi theo chuyến → lấy giá mới. Giá sửa tay giữ nguyên;
 * danh mục chưa có giá cho chuyến mới → giữ giá đang có (màn soạn cảnh báo). Trả về chính mảng cũ nếu không có gì đổi.
 */
export function repriceTrip<L extends CostLine & Pick<QuoteLine, "unitCost" | "costManual">>(lines: L[], was: CostOf, now: CostOf, pct?: { was: PctOf; now: PctOf }): L[] {
  let changed = false;
  const out = lines.map((l) => {
    if (l.productId && l.costManual && pct) {
      const x = rehold(l, was(l), pct.was(l), now(l), pct.now(l));
      changed ||= x !== l;
      return x;
    }
    if (!l.productId || l.costManual) return l;
    const c = now(l);
    if (c === undefined || c === l.unitCost || c === was(l)) return l;
    changed = true;
    return { ...l, unitCost: c };
  });
  return changed ? out : lines;
}

/** Dòng vừa thêm / tách / dời ngày, đổi số đêm, đổi km: lấy giá danh mục theo ngày mới (Tết, cuối tuần, giao mùa) */
export function repriceMoved<L extends CostLine & Pick<QuoteLine, "unit" | "unitCost" | "costManual"> & { key: string }>(before: L[], after: L[], now: CostOf, pct?: PctOf): L[] {
  if (before === after) return after;
  const old = new Map(before.map((l) => [l.key, l]));
  let changed = false;
  const out = after.map((l) => {
    const o = old.get(l.key);
    if (l.productId && l.costManual && pct && o && o.productId === l.productId && o.dayNo !== l.dayNo) {
      const x = rehold(l, now({ ...o, km: l.km }), pct(o), now(l), pct(l));
      changed ||= x !== l;
      return x;
    }
    if (!l.productId || l.costManual || (o && o.productId === l.productId && o.dayNo === l.dayNo && (o.times === l.times || l.unit !== "ROOM_NIGHT") && o.km === l.km)) return l;
    const c = now(l);
    if (c === undefined || c === l.unitCost) return l;
    changed = true;
    return { ...l, unitCost: c };
  });
  return changed ? out : after;
}

/** Dòng danh mục có giá vốn khác giá danh mục hiện tại: `stale` = danh mục đã đổi giá, `manual` = sales sửa tay */
export function costDiffs<L extends CostLine & Pick<QuoteLine, "unitCost" | "costManual">>(lines: L[], now: CostOf): { stale: L[]; manual: L[]; noPrice: L[] } {
  const out = { stale: [] as L[], manual: [] as L[], noPrice: [] as L[] };
  for (const l of lines) {
    if (!l.productId) continue;
    const c = now(l);
    if (c === undefined) { if (!l.costManual && l.unitCost > 0) out.noPrice.push(l); }
    else if (l.costManual) out.manual.push(l);
    else if (c !== l.unitCost) out.stale.push(l);
  }
  return out;
}
