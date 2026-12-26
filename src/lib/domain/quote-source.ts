import { foldText } from "./catalog-grid";
import type { ISODate } from "./types";
import type { PayingQuote, QuoteLine } from "./quote";
import { headCount, paxOf } from "./guests";
import { autoCtx, swapVehicles, syncAuto, type ProductGroup, type VehicleRule } from "./quote-auto";

/** Chuyến của 1 bản: số khách, số phòng */
export interface TripSize extends Pick<PayingQuote, "foc" | "childPct" | "pricingMode"> {
  adults: number;
  children: number;
  infants?: number;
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

/** `keepTrip`: chép revision trước mà giữ ngày đến, số khách, giá của bản đó dù request / booking đã đổi */
export type QuoteSource = { kind: "rev"; id: string; keepTrip?: boolean } | { kind: "tour" | "other"; id: string } | { kind: "blank" };

/** Chuyến đang ghi ở request / booking, để so với 1 bản. Request chỉ có tổng số khách (adults trống) */
export interface TripNow {
  startDate?: ISODate;
  pax?: number;
  /** Request ghi khoảng "4–6 khách" → số nhiều nhất */
  paxMax?: number;
  adults?: number;
  children?: number;
  infants?: number;
  /** Số ngày tour — chỉ để nhắc, không tự thêm / bớt ngày chương trình */
  days?: number;
}

/** Bản báo giá khác ngày đến / số khách so với request / booking (chỗ nào chuyến chưa ghi thì không tính là khác) */
export function tripDiffers(q: Pick<TripSize, "adults" | "children" | "infants"> & { startDate?: ISODate }, now: TripNow): boolean {
  if (now.startDate && now.startDate !== q.startDate) return true;
  if (now.adults !== undefined) return now.adults !== q.adults || (now.children ?? 0) !== q.children || (now.infants ?? 0) !== (q.infants ?? 0);
  // Request chỉ ghi tổng số người: sales tách ra em bé thì tổng kể cả em bé vẫn là khớp
  return !!now.pax && (headCount(q) < now.pax || paxOf(q) > (now.paxMax ?? now.pax));
}

/** Người lớn / trẻ em của bản theo chuyến hiện tại. Request chỉ ghi tổng số khách: tổng không đổi thì giữ cách chia của bản */
export function tripPeople(q: Pick<TripSize, "adults" | "children" | "infants">, now: TripNow): { adults: number; children: number; infants: number } {
  if (now.adults !== undefined) return { adults: Math.max(1, now.adults), children: now.children ?? 0, infants: now.infants ?? 0 };
  return now.pax && tripDiffers(q, { pax: now.pax, paxMax: now.paxMax }) ? { adults: now.pax, children: 0, infants: 0 } : { adults: q.adults, children: q.children, infants: q.infants ?? 0 };
}

export const tripLabel = (t: { startDate?: ISODate; pax: number | string }) =>
  [t.startDate ? t.startDate.split("-").reverse().join("/") : "chưa có ngày đến", `${t.pax} khách`].join(" · ");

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
  /** Revision trước khác ngày đến / số khách của chuyến: `now` tính lại theo chuyến, `old` giữ như bản cũ */
  trip?: { now: string; nowPrice: string; old: string; oldPrice: string };
  /** Dịch vụ giữ giá cũ, cần kiểm lại */
  kept: string[];
  /** Ngày / đoạn (Bao gồm, chính sách…) có nội dung còn nhắc tên khách cũ */
  nameDays: number[];
  nameBlocks?: string[];
}
