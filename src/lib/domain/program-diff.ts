/**
 * Chương trình của booking: so bản đang soạn với bản khách đã xác nhận / đã gửi (mockup "Booking · Chương trình").
 * Mỗi ngày: mới (chỉ thêm dịch vụ / ngày mới), đổi (sửa nội dung, nơi nghỉ, đổi dịch vụ), bỏ N (chỉ bớt dịch vụ).
 * Khách sạn đổi mà nội dung còn nhắc tên cũ → gợi ý "Thay bằng tên mới".
 */
import type { QuoteDay, QuoteLine } from "./quote";
import { lineDays } from "./tick-grid";

type DiffLine = Pick<QuoteLine, "dayNo" | "category" | "name" | "unit" | "times">;
type DiffDay = Pick<QuoteDay, "dayNo" | "title" | "route" | "descriptionEn" | "meals" | "cityId">;
export interface DayChange {
  dayNo: number;
  kind: "new" | "changed" | "removed";
  /** Trường đã sửa (tiêu đề, lộ trình, nội dung, bữa, nơi nghỉ) */
  fields: string[];
  added: string[];
  removed: string[];
  /** Khách sạn đổi: tên cũ → mới (tên ngắn, trước " – ") */
  hotel?: { from: string; to: string; inText: boolean };
}

const FIELD_LABEL: Record<string, string> = { title: "tiêu đề", route: "lộ trình", descriptionEn: "nội dung", meals: "bữa", cityId: "nơi nghỉ" };
const norm = (s?: string | null) => (s ?? "").trim().replace(/\s+/g, " ");
export const shortName = (n: string) => n.split(/\s+[–—-]\s+/)[0].trim();

/** Nội dung còn nhắc tên cũ (tên mới chứa tên cũ — "Lotus" → "Lotus Grand" — thì không tính chỗ đã ghi tên mới) */
const mentionsOld = (text: string, from: string, to: string) => text.toLowerCase().replaceAll(to.toLowerCase(), "").includes(from.toLowerCase());

export function programChanges(
  base: { days: DiffDay[]; lines: DiffLine[] },
  cur: { days: DiffDay[]; lines: DiffLine[] },
): DayChange[] {
  const nb = base.days.length;
  const nc = cur.days.length;
  const namesOn = (ls: DiffLine[], n: number, d: number) => ls.filter((l) => lineDays(l, n).includes(d)).map((l) => norm(l.name));
  const hotelOn = (ls: DiffLine[], n: number, d: number) => ls.find((l) => (l.category === "HOTEL" || l.category === "CRUISE") && lineDays(l, n).includes(d))?.name;
  const out: DayChange[] = [];
  for (const d of cur.days) {
    const b = base.days.find((x) => x.dayNo === d.dayNo);
    const nowNames = namesOn(cur.lines, nc, d.dayNo);
    if (!b) {
      out.push({ dayNo: d.dayNo, kind: "new", fields: [], added: nowNames, removed: [] });
      continue;
    }
    const fields = (["title", "route", "descriptionEn", "meals", "cityId"] as const).filter((k) => norm(b[k]) !== norm(d[k])).map((k) => FIELD_LABEL[k]);
    const before = namesOn(base.lines, nb, d.dayNo);
    const added = nowNames.filter((x) => !before.includes(x));
    const removed = before.filter((x) => !nowNames.includes(x));
    const h0 = hotelOn(base.lines, nb, d.dayNo);
    const h1 = hotelOn(cur.lines, nc, d.dayNo);
    const hotel = h0 && h1 && shortName(h0) !== shortName(h1)
      ? { from: shortName(h0), to: shortName(h1), inText: mentionsOld(norm(d.descriptionEn), shortName(h0), shortName(h1)) }
      : undefined;
    if (!fields.length && !added.length && !removed.length) continue;
    const kind = fields.length || hotel || (added.length && removed.length) ? "changed" : added.length ? "new" : "removed";
    out.push({ dayNo: d.dayNo, kind, fields, added, removed, hotel });
  }
  return out;
}

/** Thay tên khách sạn cũ bằng tên mới trong nội dung ngày (không phân biệt hoa thường) */
export function replaceName(text: string, from: string, to: string): string {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(esc, "gi"), to);
}
