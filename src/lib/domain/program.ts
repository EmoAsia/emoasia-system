import { addDays, diffDays, todayISO } from "./dates";
import type { QuoteDay, QuoteLine } from "./quote";
import { lineDays } from "./tick-grid";
import type { ISODate } from "./types";

/** Đoạn nội dung dùng lại trong chương trình gửi khách (tiếng Anh) */
export const BLOCK_KINDS = ["INCLUDED", "EXCLUDED", "BEFORE_YOU_GO", "POLICY"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
export const BLOCK_KIND_LABEL: Record<BlockKind, string> = {
  INCLUDED: "Bao gồm",
  EXCLUDED: "Không bao gồm",
  BEFORE_YOU_GO: "Chuẩn bị trước chuyến đi",
  POLICY: "Chính sách & điều khoản",
};
export const BLOCK_KIND_EN: Record<BlockKind, string> = {
  INCLUDED: "What's included",
  EXCLUDED: "Not included",
  BEFORE_YOU_GO: "Before you go",
  POLICY: "Policies",
};

export interface ContentBlock {
  id: string;
  kind: BlockKind;
  title: string;
  bodyEn: string;
  sort: number;
  isDefault: boolean;
  active: boolean;
}

export interface QuoteBlock {
  id?: string;
  quoteId?: string;
  kind: BlockKind;
  title: string;
  bodyEn: string;
  sort: number;
}

/** Nơi nghỉ: gộp các đêm liên tiếp cùng một nơi → [{ place, from, nights }] */
export function stays(days: QuoteDay[], start?: ISODate): { place: string; fromDay: number; nights: number; checkIn?: ISODate; checkOut?: ISODate }[] {
  const out: { place: string; fromDay: number; nights: number; checkIn?: ISODate; checkOut?: ISODate }[] = [];
  for (const d of [...days].sort((a, b) => a.dayNo - b.dayNo)) {
    const place = d.overnight?.trim();
    if (!place) continue;
    const last = out.at(-1);
    if (last && last.place.toLowerCase() === place.toLowerCase() && last.fromDay + last.nights === d.dayNo) last.nights++;
    else out.push({ place, fromDay: d.dayNo, nights: 1 });
  }
  for (const s of out) {
    s.checkIn = start ? addDays(start, s.fromDay - 1) : undefined;
    s.checkOut = start ? addDays(start, s.fromDay - 1 + s.nights) : undefined;
  }
  return out;
}

/** Các điểm đến theo thứ tự (từ nơi nghỉ đêm, bỏ trùng liên tiếp) */
export function destinations(days: QuoteDay[]): string[] {
  const list = stays(days).map((s) => s.place);
  return list.filter((p, i) => i === 0 || p !== list[i - 1]);
}

/** Mô tả gợi ý cho 1 ngày: ghép mô tả tiếng Anh của các dịch vụ trong ngày lấy từ danh mục */
export function suggestDescription(dayNo: number, lines: QuoteLine[], descOf: (productId: string) => string | undefined): string {
  const parts = lines
    .filter((l) => l.dayNo === dayNo && l.productId)
    .map((l) => descOf(l.productId!)?.trim())
    .filter((x): x is string => !!x);
  return [...new Set(parts)].join("\n\n");
}

/** Ngày (giờ Việt Nam) của mốc thời gian UTC; chuỗi chỉ có ngày thì giữ nguyên */
export const vnDay = (ts: string): ISODate => (ts.length > 10 ? todayISO(new Date(ts)) : ts);

/** Hạn hiệu lực báo giá: đặt tay, hoặc ngày gửi + N ngày */
export function quoteValidUntil(validUntil: ISODate | undefined, sentAt: string | undefined, days = 14): ISODate | undefined {
  if (validUntil) return validUntil;
  return sentAt ? addDays(vnDay(sentAt), days) : undefined;
}

export const isExpired = (validUntil: ISODate | undefined, today: ISODate) => !!validUntil && diffDays(validUntil, today) > 0;

/** Mã link chia sẻ: 24 ký tự ngẫu nhiên, không đoán được */
export function newShareToken(randomBytes: (n: number) => Uint8Array): string {
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(randomBytes(24), (b) => abc[b % abc.length]).join("");
}

/**
 * Đoạn nội dung cho báo giá soạn từ tour: xét từng loại — tour có đoạn loại đó thì dùng của tour,
 * không có thì lấy các đoạn mặc định (đang dùng) của thư viện cho loại đó. Thứ tự theo loại rồi theo sort.
 */
export function blocksForQuote(
  tourBlocks: Pick<QuoteBlock, "kind" | "title" | "bodyEn" | "sort">[],
  library: Pick<ContentBlock, "kind" | "title" | "bodyEn" | "sort" | "isDefault" | "active">[],
): Omit<QuoteBlock, "id" | "quoteId">[] {
  const out: Omit<QuoteBlock, "id" | "quoteId">[] = [];
  for (const k of BLOCK_KINDS) {
    const own = tourBlocks.filter((b) => b.kind === k);
    const src = own.length ? own : library.filter((b) => b.kind === k && b.isDefault && b.active);
    for (const b of [...src].sort((a, c) => a.sort - c.sort)) out.push({ kind: k, title: b.title, bodyEn: b.bodyEn, sort: out.length });
  }
  return out;
}

// ---------------- Bao gồm tự sinh từ Tính giá ----------------

/** Tiêu đề các đoạn "Bao gồm" do app sinh từ dịch vụ — đoạn có tiêu đề này là đoạn tự sinh (sinh lại thì thay) */
export const AUTO_INCLUDED_TITLES = [
  "Accommodation", "Cruise", "Domestic flights", "Private transport", "Shared tours", "Guide", "Meals", "Entrance fees", "Water", "Tips", "Travel insurance", "E-visa", "Services abroad",
] as const;
export const isAutoIncluded = (b: Pick<QuoteBlock, "kind" | "title">) => b.kind === "INCLUDED" && (AUTO_INCLUDED_TITLES as readonly string[]).includes(b.title);

type IncLine = Pick<QuoteLine, "dayNo" | "category" | "name" | "unit" | "times" | "quantity">;
const shortName = (n: string) => n.split(/\s+[–—-]\s+/)[0].trim();
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Đoạn "Bao gồm" (tiếng Anh, gửi khách) sinh từ dịch vụ của Tính giá + bữa trong chương trình.
 * Mỗi nhóm dịch vụ 1 đoạn (tiêu đề cố định — AUTO_INCLUDED_TITLES), không nêu giá.
 */
export function includedFromLines(lines: IncLine[], days: Pick<QuoteDay, "meals">[]): { title: string; bodyEn: string }[] {
  const of = (...cats: string[]) => lines.filter((l) => cats.includes(l.category));
  const out: { title: string; bodyEn: string }[] = [];
  const hotels = of("HOTEL");
  if (hotels.length) {
    // Đếm theo đêm, không cộng theo dòng: 2 hạng phòng cùng đêm vẫn là 1 đêm
    const nights = new Set(hotels.flatMap((l) => lineDays(l, Infinity))).size
      + hotels.filter((l) => !l.dayNo).reduce((t, l) => t + (l.unit === "ROOM_NIGHT" ? Math.max(1, Math.round(l.times || 1)) : 1), 0);
    out.push({ title: "Accommodation", bodyEn: `${plural(nights, "night")} at ${uniq(hotels.map((l) => shortName(l.name))).join(", ")}` });
  }
  const cruise = of("CRUISE");
  if (cruise.length) out.push({ title: "Cruise", bodyEn: uniq(cruise.map((l) => shortName(l.name))).join(", ") });
  const flights = of("FLIGHT");
  if (flights.length) out.push({ title: "Domestic flights", bodyEn: uniq(flights.map((l) => shortName(l.name))).join(", ") });
  if (of("TRANSPORT").length) out.push({ title: "Private transport", bodyEn: "air-conditioned vehicle with driver as per itinerary" });
  const join = of("JOIN_TOUR");
  if (join.length) out.push({ title: "Shared tours", bodyEn: uniq(join.map((l) => shortName(l.name))).join(", ") });
  if (of("GUIDE").length) out.push({ title: "Guide", bodyEn: "English-speaking guide as per itinerary" });
  const meals = { B: 0, L: 0, D: 0 };
  for (const d of days) for (const m of (d.meals ?? "").split("/")) if (m in meals) meals[m as keyof typeof meals]++;
  if (meals.B + meals.L + meals.D > 0)
    out.push({ title: "Meals", bodyEn: [meals.B && plural(meals.B, "breakfast", "breakfasts"), meals.L && plural(meals.L, "lunch", "lunches"), meals.D && plural(meals.D, "dinner")].filter(Boolean).join(", ") });
  if (of("TICKET").length) out.push({ title: "Entrance fees", bodyEn: "sightseeing tickets as per itinerary" });
  if (of("WATER").length) out.push({ title: "Water", bodyEn: "bottled water during transfers" });
  if (of("TIPS").length) out.push({ title: "Tips", bodyEn: "tips for guide and driver" });
  if (of("INSURANCE").length) out.push({ title: "Travel insurance", bodyEn: "as per policy" });
  if (of("EVISA").length) out.push({ title: "E-visa", bodyEn: "Vietnam e-visa" });
  const abroad = of("OVERSEAS_TOUR");
  if (abroad.length) out.push({ title: "Services abroad", bodyEn: uniq(abroad.map((l) => shortName(l.name))).join(", ") });
  return out;
}

// ---------------- Ảnh của ngày + định dạng nội dung ----------------

/** 1 ảnh của ngày. Lưu trong cột image_url sẵn có: mỗi dòng "https://… | Chú thích" (bản cũ: 1 link) */
export interface DayImage {
  url: string;
  caption?: string;
}
export function parseDayImages(v?: string | null): DayImage[] {
  return (v ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const [url, ...rest] = x.split("|");
    return { url: url.trim(), caption: rest.join("|").trim() || undefined };
  }).filter((x) => /^https:\/\//i.test(x.url));
}
export const formatDayImages = (xs: DayImage[]) => xs.filter((x) => /^https:\/\//i.test(x.url.trim())).map((x) => (x.caption?.trim() ? `${x.url.trim()} | ${x.caption.trim().replace(/\n/g, " ")}` : x.url.trim())).join("\n");
/** Chuẩn hoá trước khi lưu: bỏ link không phải https */
export const cleanDayImages = (v?: string | null) => formatDayImages(parseDayImages(v)) || null;

/** Đoạn của nội dung ngày (định dạng gọn: **đậm**, *nghiêng*, dòng "- " = danh sách, dòng "Tip:" = Good to know) */
export type RichBlock = { kind: "p"; text: string } | { kind: "ul"; items: string[] } | { kind: "tip"; text: string };
export function richBlocks(text?: string | null): RichBlock[] {
  const out: RichBlock[] = [];
  for (const raw of (text ?? "").split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const li = line.match(/^[-•*]\s+(.*)$/);
    if (li) {
      const last = out.at(-1);
      if (last?.kind === "ul") last.items.push(li[1]);
      else out.push({ kind: "ul", items: [li[1]] });
    } else if (/^tip:/i.test(line)) out.push({ kind: "tip", text: line.replace(/^tip:\s*/i, "") });
    else out.push({ kind: "p", text: line });
  }
  return out;
}
/** **đậm** / *nghiêng* → đoạn chữ có cờ */
export function richInline(s: string): { text: string; b?: boolean; i?: boolean }[] {
  const out: { text: string; b?: boolean; i?: boolean }[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    // "4* hotel or 5* resort": dấu * sau chữ / số hoặc cạnh khoảng trắng là hạng sao, không phải chữ nghiêng
    if (m[2] !== undefined && (/[\p{L}\p{N}]/u.test(s[m.index - 1] ?? "") || /^\s|\s$/.test(m[2]))) {
      re.lastIndex = m.index + 1;
      continue;
    }
    if (m.index > at) out.push({ text: s.slice(at, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], b: true } : { text: m[2], i: true });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ text: s.slice(at) });
  return out;
}
/** Bỏ dấu định dạng (đếm từ, so sánh, tin nhắn) */
export const plainText = (s?: string | null) => richInline(s ?? "").map((x) => x.text).join("").replace(/^\s*[-•]\s+/gm, "");
