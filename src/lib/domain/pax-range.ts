/** Số khách của request: khách hay nói một khoảng ("4-6 người") → pax = số ít nhất, paxMax = số nhiều nhất */
export interface PaxRange {
  pax?: number;
  paxMax?: number;
}

/** "4" · "4-6" · "4 – 6" · "4 to 6" · "4 đến 6"; trống → {}; không hiểu → null */
export function parsePaxRange(text: string | undefined | null): PaxRange | null {
  const s = (text ?? "").trim();
  if (!s) return {};
  const m = /^(\d{1,4})(?:\s*(?:-|–|—|~|to|or|đến|hoặc)\s*(\d{1,4}))?$/i.exec(s);
  if (!m) return null;
  const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
  const [pax, max] = a <= b ? [a, b] : [b, a];
  return max > pax ? { pax, paxMax: max } : { pax };
}

/** Số người tính ra từ ô đang gõ (code tour, giá…): khoảng thì lấy số ít nhất */
export const paxOf = (text: string): number => parsePaxRange(text)?.pax ?? 0;

/** "4–6", "4", "" */
export const paxText = (r: { pax?: number | null; paxMax?: number | null }): string => (r.pax ? (r.paxMax ? `${r.pax}–${r.paxMax}` : String(r.pax)) : "");
