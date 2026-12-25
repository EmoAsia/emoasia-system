import { foldText } from "./catalog-grid";
import type { ISODate } from "./types";
import type { QuoteLine } from "./quote";
import { autoCtx, swapVehicles, syncAuto, type ProductGroup, type VehicleRule } from "./quote-auto";

/** Chuyến của 1 bản: số khách, số phòng */
export interface TripSize {
  adults: number;
  children: number;
  rooms: number;
  singleGuests?: number;
}

export interface RetripOpts {
  /** Giá vốn danh mục (VND) của dòng cho chuyến mới; undefined = chưa có giá */
  costOf: (l: QuoteLine, pax: number) => number | undefined;
  groupOf: (productId: string) => ProductGroup | undefined;
  vehicleRules?: VehicleRule[];
}

/**
 * Dịch vụ của 1 báo giá → chuyến khác (chép cho khách khác; chốt booking với số khách / ngày khác):
 * - số lượng / số lần / loại xe đang đúng số tự tính → tính lại theo chuyến mới, số đã sửa tay giữ nguyên;
 * - dịch vụ danh mục → giá danh mục cho chuyến mới;
 *   giá sửa tay, dòng tự nhập, dịch vụ chưa có giá cho ngày mới → giữ giá cũ và trả về ở `kept` để kiểm lại.
 */
export function retripLines(lines: QuoteLine[], days: number, from: TripSize, to: TripSize, o: RetripOpts): { lines: QuoteLine[]; kept: QuoteLine[] } {
  const before = autoCtx(from, days, lines, o.vehicleRules);
  const after = autoCtx(to, days, lines, o.vehicleRules);
  const moved = swapVehicles(syncAuto(lines, before, after), o.groupOf, before.pax, after.pax, () => undefined, o.vehicleRules);
  const kept: QuoteLine[] = [];
  const out = moved.map((l) => {
    const now = l.productId && !l.costManual ? o.costOf(l, after.pax) : undefined;
    if (now !== undefined) return { ...l, unitCost: now };
    if (l.unitCost > 0) kept.push(l);
    return l;
  });
  return { lines: out, kept };
}

const TITLES = new Set(["miss", "madam", "family", "group"]);

/** Nội dung còn nhắc tên khách cũ (chữ trong tên dài từ 4 ký tự, đúng cả chữ) — không để lộ sang khách khác */
export function mentionsName(text: string | undefined | null, customerName: string | undefined): boolean {
  if (!text || !customerName) return false;
  const words = new Set(foldText(text).split(/[^a-z0-9]+/));
  return foldText(customerName).split(/[^a-z0-9]+/).some((w) => w.length >= 4 && !TITLES.has(w) && words.has(w));
}

// ---------------- Popup Tạo báo giá ----------------

export type QuoteSource = { kind: "rev" | "tour" | "other"; id: string } | { kind: "blank" };

export interface SourceItem {
  id: string;
  name: string;
  sub: string;
  days: number;
  /** Booking: bản của request gốc (cùng khách) — chép như báo giá khác: tính lại theo booking */
  fromRequest?: boolean;
  /** Chữ tìm kiếm thêm (không hiện) */
  search?: string;
}

export interface QuoteSources {
  customer: string;
  pax: number;
  /** Số ngày khách hỏi (trống = chưa có) */
  days?: number;
  start?: ISODate;
  nextRevision: number;
  revs: SourceItem[];
  tours: SourceItem[];
  /** Tour ghi ở request → chọn sẵn */
  tourId?: string;
}

export interface SourcePreview {
  title: string;
  days: { dayNo: number; title: string }[];
  services: number;
  /** Giá / khách cho chuyến này (0 = chưa tính được) */
  price: string;
  /** Giá đã báo khách cũ */
  quoted?: string;
  /** Dịch vụ giữ giá cũ, cần kiểm lại */
  kept: string[];
  /** Ngày có nội dung còn nhắc tên khách cũ */
  nameDays: number[];
}
