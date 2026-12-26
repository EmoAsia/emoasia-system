import { foldText } from "./catalog-grid";
import type { Unit } from "./catalog";
import type { ISODate } from "./types";
import { dayDate, type QuoteLine } from "./quote";
import { autoCtx, swapVehicles, syncAuto, type ProductGroup, type VehicleRule } from "./quote-auto";

/** Chuyến của 1 bản: số khách, số phòng, ngày đến */
export interface TripSize {
  adults: number;
  children: number;
  rooms: number;
  startDate?: ISODate;
}

export interface RetripOpts {
  /** Giá vốn danh mục (VND) của sản phẩm theo ngày + số khách + số đêm; undefined = chưa có giá */
  priceOf: (l: Pick<QuoteLine, "km"> & { productId: string; unit: Unit; times: number }, date: ISODate, pax: number) => number | undefined;
  groupOf: (productId: string) => ProductGroup | undefined;
  vehicleRules?: VehicleRule[];
}

/**
 * Dịch vụ của báo giá khách khác → chuyến mới (Tạo báo giá từ báo giá của khách khác):
 * - số lượng / số lần / loại xe đang đúng số tự tính → tính lại theo chuyến mới, số đã sửa tay giữ nguyên;
 * - giá vốn đang đúng giá danh mục của chuyến cũ → lấy giá danh mục cho chuyến mới;
 *   giá đã sửa tay, dòng tự nhập, dịch vụ chưa có giá cho ngày mới → giữ giá cũ và trả về ở `kept` để sales kiểm lại.
 */
export function retripLines(lines: QuoteLine[], days: number, from: TripSize, to: TripSize, o: RetripOpts): { lines: QuoteLine[]; kept: QuoteLine[] } {
  const before = autoCtx(from, days, lines, o.vehicleRules);
  const after = autoCtx(to, days, lines, o.vehicleRules);
  const moved = swapVehicles(syncAuto(lines, before, after), o.groupOf, before.pax, after.pax, () => undefined, o.vehicleRules);
  const cost = (l: QuoteLine, trip: TripSize, pax: number) => {
    const date = l.dayNo ? dayDate(trip.startDate, l.dayNo) : trip.startDate;
    return l.productId && date ? o.priceOf({ productId: l.productId, unit: l.unit, times: l.times, km: l.km }, date, pax) : undefined;
  };
  const kept: QuoteLine[] = [];
  const out = moved.map((l, i) => {
    const src = lines[i];
    const was = cost(src, from, before.pax);
    const now = cost(l, to, after.pax);
    const edited = l.productId === src.productId && was !== undefined && Math.round(was) !== Math.round(src.unitCost);
    if (now !== undefined && !edited) return { ...l, unitCost: now };
    if (src.unitCost > 0) kept.push(l);
    return l;
  });
  return { lines: out, kept };
}

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "mx", "madam", "family", "group", "and"]);
const GREETINGS = new Set(["dear", "hi", "hello", ...TITLES]);
/** Tên ngắn trùng chữ thường gặp trong chương trình ("Ha Long", "May", "An unforgettable…"): chỉ tính khi đứng sau lời chào / danh xưng hoặc cạnh phần tên khác */
const COMMON = new Set(["an", "ba", "bay", "be", "ha", "hai", "hoi", "hue", "joy", "long", "may", "my", "nam", "phu", "quoc", "sa", "sam", "son", "sun", "the", "van", "will"]);

/** Nội dung còn nhắc tên khách cũ (đúng cả chữ, viết hoa chữ đầu, kể cả tên ngắn như "Kim", "Bob") — không để lộ sang khách khác */
export function mentionsName(text: string | undefined | null, customerName: string | undefined): boolean {
  if (!text || !customerName) return false;
  const words = (s: string) => s.match(/[\p{L}\p{N}]+/gu) ?? [];
  const names = new Set(words(customerName).map(foldText).filter((w) => w.length >= 2 && !TITLES.has(w)));
  const tokens = words(text);
  const hit = (i: number) => /^\p{Lu}/u.test(tokens[i] ?? "") && names.has(foldText(tokens[i]));
  return tokens.some((t, i) => hit(i) && (!COMMON.has(foldText(t)) || GREETINGS.has(foldText(tokens[i - 1] ?? "")) || hit(i - 1) || hit(i + 1)));
}

/** Bỏ câu chào đầu lời mở đầu ("Dear Ms. Emma, thank you…" → "Thank you…") khi chép sang khách khác; chào bằng biến {{customer}} thì giữ */
export function stripGreeting(text: string | undefined): string | undefined {
  const m = text?.match(/^\s*(?:dear|hi|hello|good (?:morning|afternoon|evening))\b[^,!:\n]{0,80}[,!:\n]\s*/i);
  if (!text || !m || m[0].includes("{{")) return text;
  const rest = text.slice(m[0].length);
  return rest ? rest[0].toUpperCase() + rest.slice(1) : undefined;
}

// ---------------- Popup Tạo báo giá ----------------

/** `keepTrip`: chép revision trước mà giữ ngày đi, số khách, giá của bản đó dù request / booking đã đổi */
export type QuoteSource = { kind: "rev"; id: string; keepTrip?: boolean } | { kind: "tour" | "other"; id: string } | { kind: "blank" };

/** Chuyến đang ghi ở request / booking, để so với 1 bản. Request chỉ có tổng số khách (adults trống) */
export interface TripNow {
  startDate?: ISODate;
  pax?: number;
  adults?: number;
  children?: number;
}

/** Bản báo giá khác ngày đi / số khách so với request / booking (chỗ nào chuyến chưa ghi thì không tính là khác) */
export function tripDiffers(q: Pick<TripSize, "adults" | "children" | "startDate">, now: TripNow): boolean {
  if (now.startDate && now.startDate !== q.startDate) return true;
  if (now.adults !== undefined) return now.adults !== q.adults || (now.children ?? 0) !== q.children;
  return !!now.pax && now.pax !== q.adults + q.children;
}

export const tripLabel = (t: { startDate?: ISODate; pax: number }) =>
  [t.startDate ? t.startDate.split("-").reverse().join("/") : "chưa có ngày đi", `${t.pax} khách`].join(" · ");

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
  /** Revision trước khác ngày đi / số khách của chuyến: `now` tính lại theo chuyến, `old` giữ như bản cũ */
  trip?: { now: string; nowPrice: string; old: string; oldPrice: string };
  /** Dịch vụ giữ giá cũ, cần kiểm lại */
  kept: string[];
  /** Ngày / đoạn (Bao gồm, chính sách…) có nội dung còn nhắc tên khách cũ */
  nameDays: number[];
  nameBlocks?: string[];
}
