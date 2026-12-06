import { addDays, diffDays } from "./dates";
import type { QuoteDay, QuoteLine } from "./quote";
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

/** Hạn hiệu lực báo giá: đặt tay, hoặc ngày gửi + N ngày */
export function quoteValidUntil(validUntil: ISODate | undefined, sentAt: string | undefined, days = 14): ISODate | undefined {
  if (validUntil) return validUntil;
  return sentAt ? addDays(sentAt.slice(0, 10), days) : undefined;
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
