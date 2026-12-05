import type { QuoteDay, QuoteLine } from "./quote";

/**
 * Nơi nghỉ đêm (ô "Nghỉ đêm" của từng ngày): vẫn lưu chữ (hiện "Overnight: …" trên chương trình, gom đêm ở Accommodation),
 * nhưng nhập bằng ô chọn có gợi ý — theo dòng khách sạn phủ đêm đó + các nơi đã dùng — để ghi thống nhất.
 */

type HotelLine = Pick<QuoteLine, "category" | "unit" | "dayNo" | "times" | "name">;

/** Khoá so sánh nơi nghỉ: bỏ dấu, hoa / thường, dấu cách, ký tự đặc biệt ("Ha Noi" = "Hanoi", "Ha Long Bay" = "Halong Bay") */
export const placeKey = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
const fold = placeKey;

/** Dòng tính theo phòng/đêm của Khách sạn / Du thuyền, có ngày → phủ các đêm dayNo … dayNo + số đêm − 1 */
export const isStayLine = (l: Pick<QuoteLine, "category" | "unit" | "dayNo">) => (l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT" && !!l.dayNo;

/** Tên nơi nghỉ lấy từ tên dòng khách sạn: bỏ hạng phòng sau " – " / " · " (vd. "Hoa Sen Hotel – Deluxe" → "Hoa Sen Hotel") */
export const placeFromLine = (name: string) => name.split(/\s+[–·|]\s+|\s+-\s+/)[0].trim();

export interface StayOption {
  /** Giá trị điền vào ô nơi nghỉ */
  value: string;
  /** "Hoa Sen Hotel – Deluxe · đêm 2/3" */
  label: string;
}

/** Các dòng khách sạn phủ đêm của ngày `dayNo` */
export function staysForNight(dayNo: number, lines: HotelLine[]): StayOption[] {
  const out: StayOption[] = [];
  for (const l of lines) {
    if (!isStayLine(l)) continue;
    const nights = Math.max(1, Math.round(l.times || 1));
    const k = dayNo - (l.dayNo as number);
    if (k < 0 || k >= nights) continue;
    const value = placeFromLine(l.name) || l.name;
    out.push({ value, label: nights > 1 ? `${l.name} · đêm ${k + 1}/${nights}` : l.name });
  }
  return out;
}

/** Các nơi đã dùng (gom khác hoa / thường / dấu cách), nơi dùng nhiều xếp trước; mỗi nhóm lấy cách viết hay dùng nhất */
export function usedPlaces(values: (string | undefined | null)[], limit = 300): string[] {
  const groups = new Map<string, { n: number; spell: Map<string, number> }>();
  for (const v of values) {
    const t = v?.trim().replace(/\s+/g, " ");
    if (!t) continue;
    const k = fold(t);
    const g = groups.get(k) ?? { n: 0, spell: new Map() };
    g.n++;
    g.spell.set(t, (g.spell.get(t) ?? 0) + 1);
    groups.set(k, g);
  }
  return [...groups.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((g) => [...g.spell.entries()].sort((a, b) => b[1] - a[1])[0][0]);
}

/** Cách viết đã có của cùng một nơi (khác hoa / thường / dấu cách) — để ghi thống nhất */
export function canonicalPlace(text: string, places: string[]): string {
  const k = fold(text);
  return places.find((p) => fold(p) === k) ?? text.trim().replace(/\s+/g, " ");
}

/**
 * Cảnh báo lệch giữa nơi nghỉ và dòng khách sạn (chỉ khi báo giá có ít nhất 1 dòng khách sạn có ngày):
 * đêm có khách sạn mà chưa ghi nơi nghỉ / có nơi nghỉ mà không có khách sạn phủ. Ngày cuối không tính (không nghỉ đêm).
 */
export function overnightWarnings(days: Pick<QuoteDay, "dayNo" | "overnight">[], lines: HotelLine[]): string[] {
  if (!lines.some(isStayLine)) return [];
  const last = Math.max(0, ...days.map((d) => d.dayNo));
  const missing: number[] = [];
  const orphan: number[] = [];
  for (const d of [...days].sort((a, b) => a.dayNo - b.dayNo)) {
    if (d.dayNo >= last) continue;
    const has = staysForNight(d.dayNo, lines).length > 0;
    const set = !!d.overnight?.trim();
    if (has && !set) missing.push(d.dayNo);
    if (!has && set) orphan.push(d.dayNo);
  }
  const out: string[] = [];
  if (missing.length) out.push(`Ngày ${missing.join(", ")}: có khách sạn nhưng chưa ghi nơi nghỉ đêm`);
  if (orphan.length) out.push(`Ngày ${orphan.join(", ")}: có nơi nghỉ đêm nhưng không có dòng khách sạn phủ đêm đó`);
  return out;
}
