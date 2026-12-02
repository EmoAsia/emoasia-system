/**
 * Gợi ý nối booking ↔ request khi dữ liệu cũ chưa nối (code khác nhau, import thiếu…).
 * Hàm thuần, có test (tests/link.test.ts).
 */
import { emailKey, phoneKey } from "./customer";
import { addDays } from "./dates";
import type { Booking, Lead } from "./types";

export const nameKey = (v?: string | null) =>
  (v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr)\.?\s+/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface LinkMatch {
  requestId: string;
  bookingId: string;
  score: number;
  reasons: string[];
}

type B = Pick<Booking, "id" | "code" | "customerName" | "phone" | "email" | "salesId" | "closedAt">;
type R = Pick<Lead, "id" | "code" | "customerName" | "phone" | "email" | "salesId" | "receivedAt">;

/** Điểm khớp 1 cặp (0 = không khớp). Request phải nhận trước ngày chốt (cho phép trễ 3 ngày) và không quá 1 năm. */
export function matchScore(b: B, r: R): LinkMatch | null {
  if (r.receivedAt > addDays(b.closedAt, 3) || r.receivedAt < addDays(b.closedAt, -365)) return null;
  const reasons: string[] = [];
  let score = 0;
  if (b.code && r.code && b.code.toUpperCase() === r.code.toUpperCase()) { score += 100; reasons.push("cùng code"); }
  const pb = phoneKey(b.phone);
  if (pb && pb === phoneKey(r.phone)) { score += 60; reasons.push("cùng SĐT"); }
  const eb = emailKey(b.email);
  if (eb && eb === emailKey(r.email)) { score += 60; reasons.push("cùng email"); }
  const nb = nameKey(b.customerName);
  if (nb && nb === nameKey(r.customerName)) { score += 40; reasons.push("cùng tên"); }
  if (score === 0) return null;
  if (b.salesId && b.salesId === r.salesId) { score += 15; reasons.push("cùng sales"); }
  return { requestId: r.id, bookingId: b.id, score, reasons };
}

/** Ứng viên request cho mỗi booking chưa nối (tối đa `limit`, điểm cao trước) */
export function suggestLinks(bookings: B[], requests: R[], limit = 3): Map<string, LinkMatch[]> {
  const out = new Map<string, LinkMatch[]>();
  for (const b of bookings) {
    const m = requests.map((r) => matchScore(b, r)).filter((x): x is LinkMatch => !!x);
    m.sort((x, y) => y.score - x.score);
    out.set(b.id, m.slice(0, limit));
  }
  return out;
}
