import { addDays, diffDays, vnDay } from "./dates";
import type { QuoteDay, QuoteLine } from "./quote";
import { isDerivedIncluded } from "./included";
import { serviceNameEn } from "./service-name";
import { sleepNights } from "./tick-grid";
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
  /** Dòng Bao gồm tự sinh (`included.ts`) mà sales đã sửa chữ / ẩn: nhóm dịch vụ của dòng */
  autoKey?: string | null;
  /** Chữ tự sinh lúc sales sửa — khác chữ hiện tại nghĩa là dịch vụ đã đổi sau đó */
  autoText?: string | null;
  hidden?: boolean | null;
}

/** Đoạn còn thiếu gì để lưu được: mục Bao gồm / Không bao gồm chỉ cần tiêu đề hoặc nội dung, đoạn đọc (chuẩn bị, chính sách) cần cả hai */
export function blockMissing(b: Pick<QuoteBlock, "kind" | "title" | "bodyEn" | "hidden">): "title" | "body" | null {
  if (b.hidden) return null;
  const [t, x] = [b.title.trim(), b.bodyEn.trim()];
  if (b.kind === "INCLUDED" || b.kind === "EXCLUDED") return t || x ? null : "title";
  return !t ? "title" : !x ? "body" : null;
}

/** Cột của 1 đoạn khi ghi vào quote_block / tour_product_block */
export const blockRow = (b: Omit<QuoteBlock, "id" | "quoteId" | "sort">, sort: number) =>
  ({ kind: b.kind, title: b.title.trim(), bodyEn: b.bodyEn.trim(), sort, autoKey: b.autoKey ?? null, autoText: b.autoText ?? null, hidden: !!b.hidden });

/** Ngày cuối có ngủ lại không: chỉ khi có khách sạn / tàu phủ đêm đó (bay muộn, ở thêm) — nơi của ngày cuối chỉ là nơi kết thúc */
export const sleepsLastNight = (nDays: number, lines: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name">[]) => lines.some((l) => sleepNights(l, nDays).includes(nDays));

/** Nơi nghỉ: gộp các đêm liên tiếp cùng một nơi → [{ place, from, nights }]; `lastNight`: tính cả đêm của ngày cuối */
export function stays(days: QuoteDay[], start?: ISODate, lastNight = false): { place: string; fromDay: number; nights: number; checkIn?: ISODate; checkOut?: ISODate }[] {
  const out: { place: string; fromDay: number; nights: number; checkIn?: ISODate; checkOut?: ISODate }[] = [];
  const last = Math.max(0, ...days.map((d) => d.dayNo));
  for (const d of [...days].sort((a, b) => a.dayNo - b.dayNo)) {
    if (d.dayNo === last && !lastNight) continue;
    const place = d.overnight?.trim();
    if (!place) continue;
    const prev = out.at(-1);
    if (prev && prev.place.toLowerCase() === place.toLowerCase() && prev.fromDay + prev.nights === d.dayNo) prev.nights++;
    else out.push({ place, fromDay: d.dayNo, nights: 1 });
  }
  for (const s of out) {
    s.checkIn = start ? addDays(start, s.fromDay - 1) : undefined;
    s.checkOut = start ? addDays(start, s.fromDay - 1 + s.nights) : undefined;
  }
  return out;
}

/** Các điểm đến theo thứ tự (từ nơi nghỉ đêm, bỏ trùng liên tiếp) */
export function destinations(days: QuoteDay[], lastNight = false): string[] {
  const list = stays(days, undefined, lastNight).map((s) => s.place);
  return list.filter((p, i) => i === 0 || p !== list[i - 1]);
}

export interface Accommodation {
  /** Nơi nghỉ đêm của ngày đó trong chương trình */
  place: string;
  nights: number;
  name: string;
  /** Hạng phòng / cabin */
  room?: string;
  /** Tàu ngủ đêm, tour ghép có ngủ: đúng tên đó, không "or similar" */
  hotel: boolean;
}

/** Bảng Selected accommodations: mỗi khách sạn / tàu + hạng phòng 1 dòng, cộng mọi đêm ở cùng nơi (kể cả quay lại sau) */
export function accommodations(days: Pick<QuoteDay, "dayNo" | "overnight">[], lines: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "productId">[], nameEn: (productId: string) => string | undefined): Accommodation[] {
  const rows = new Map<string, Accommodation & { on: Set<number> }>();
  const sleeps = lines.flatMap((l) => {
    const n = serviceNameEn(l, l.productId ? nameEn(l.productId) : undefined);
    return sleepNights(l, days.length).map((dayNo) => ({ dayNo, n, hotel: l.category === "HOTEL" }));
  }).sort((a, b) => a.dayNo - b.dayNo);
  for (const { dayNo, n, hotel } of sleeps) {
    const place = days.find((d) => d.dayNo === dayNo)?.overnight?.trim() ?? "";
    const key = [place, n.name, n.option ?? ""].join("|").toLowerCase();
    const row = rows.get(key) ?? { place, nights: 0, name: n.name, room: n.option, hotel, on: new Set<number>() };
    row.on.add(dayNo);
    rows.set(key, row);
  }
  return [...rows.values()].map(({ on, ...r }) => ({ ...r, nights: on.size }));
}

/** Mô tả gợi ý cho 1 ngày: ghép mô tả tiếng Anh của các dịch vụ trong ngày lấy từ danh mục */
export function suggestDescription(dayNo: number, lines: QuoteLine[], descOf: (productId: string) => string | undefined): string {
  const parts = lines
    .filter((l) => l.dayNo === dayNo && l.productId)
    .map((l) => descOf(l.productId!)?.trim())
    .filter((x): x is string => !!x);
  return [...new Set(parts)].join("\n\n");
}

/** Câu cọc dưới giá: 100% = trả đủ để giữ chỗ (khách đặt sát ngày), 0% = land tour trả khi đến */
export function depositText(pct: number, hasFlight: boolean): string {
  if (pct >= 100) return "Full payment to confirm";
  if (pct <= 0) return hasFlight ? "100% of airfare to confirm · balance on arrival" : "Payment on arrival";
  return `Deposit ${pct}% ${hasFlight ? "of land tour + 100% of airfare " : ""}to confirm · balance on arrival`;
}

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
 * `derived`: Bao gồm suy từ dịch vụ (báo giá từ danh mục) → bỏ đoạn mẫu nói lại đúng điều đó.
 */
export function blocksForQuote(
  tourBlocks: Omit<QuoteBlock, "id" | "quoteId">[],
  library: Pick<ContentBlock, "kind" | "title" | "bodyEn" | "sort" | "isDefault" | "active">[],
  derived = true,
): Omit<QuoteBlock, "id" | "quoteId">[] {
  const out: Omit<QuoteBlock, "id" | "quoteId">[] = [];
  for (const k of BLOCK_KINDS) {
    const own = tourBlocks.filter((b) => b.kind === k);
    const src: Omit<QuoteBlock, "id" | "quoteId">[] = own.length ? own : library.filter((b) => b.kind === k && b.isDefault && b.active && !(derived && isDerivedIncluded(b)));
    for (const b of [...src].sort((a, c) => a.sort - c.sort)) out.push(blockRow({ ...b, kind: k }, out.length));
  }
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

/** Đoạn của nội dung ngày (định dạng gọn: **đậm**, *nghiêng*, dòng "- " = danh sách, dòng "Tip:" = Notes cuối ngày) */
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
