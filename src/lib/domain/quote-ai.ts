import { isPrivateSize } from "./private-tour";
import { cityNorm } from "./city";
import { tourDayCount } from "./tour";
import type { PlanDay } from "./tour-compose";

/**
 * Nút "AI lên chương trình" ở màn soạn báo giá: dựng chữ gửi AI (yêu cầu khách, chương trình đang có, tour mẫu rút gọn)
 * và đọc kế hoạch AI trả về. Tour gửi đi bằng mã ngắn T1, T2… (tiết kiệm token, AI không phải chép id dài).
 * Hàm thuần, test ở tests/quote-ai.test.ts.
 */

export interface QuoteAiTrip {
  pax?: number;
  paxMax?: number;
  days?: number;
  travelStart?: string;
  travelDateText?: string;
  refPackage?: string;
  /** Tour mẫu đang chọn ở Ref package của request */
  refTourId?: string;
  /** Notes của khách (đã che liên hệ) */
  customerNotes?: string;
}

export interface QuoteAiDay { dayNo: number; title?: string; city?: string; /** Điểm đi trong nội dung mà tiêu đề không nhắc (`daySights`) */ sights?: string[] }
export interface QuoteAiTour { id: string; code?: string; name: string; durationDays: number; days: QuoteAiDay[] }

/** Bản AI trả về (chưa kiểm) */
export interface RawQuotePlan {
  days: { from: "current" | "tour" | "blank"; tour: string | null; dayNo: number | null }[];
  baseTour: string | null;
  note: string | null;
}

const NOT_SIGHT = /^(in|on|at|the|a|an|our|your|you|we|after|before|then|today|this|enjoy|visit|explore|arrive|return|upon|free|morning|afternoon|evening|breakfast|lunch|dinner|overnight|note|important|optional|meet|check|transfer|continue|next|from|with|day|for|if|as|by|late|early|later|depart|departure|arrival|pick|drop|board|welcome|begin|start|relax|stop|have|take|see|discover|experience|english|vietnamese|vietnam|private|tour|guide|am|pm|hotel)$/i;
/**
 * Tên riêng (từ 2 chữ viết hoa liền nhau) trong nội dung một ngày, bỏ tên tiêu đề đã có: gửi AI thay cho cả nội dung,
 * ngắn hơn khoảng 10 lần mà vẫn tìm được ngày có đi điểm khách hỏi.
 */
export function daySights(title: string | undefined, text: string | undefined, max = 220): string[] {
  const head = cityNorm(title ?? ""), out: string[] = [], keys: string[] = [];
  let len = 0;
  for (const m of (text ?? "").matchAll(/\p{Lu}[\p{L}'’-]*(?:\s+(?:of|the|and|&)(?=\s+\p{Lu})|\s+\p{Lu}[\p{L}'’-]*)*/gu)) {
    const w = m[0].split(/\s+/);
    while (w.length && NOT_SIGHT.test(w[0])) w.shift();
    while (w.length && NOT_SIGHT.test(w[w.length - 1])) w.pop();
    const s = w.join(" "), k = cityNorm(s);
    if (w.length < 2 || !k || head.includes(k) || keys.some((x) => x.includes(k))) continue;
    if (len + s.length + 2 > max) break;
    keys.push(k); out.push(s); len += s.length + 2;
  }
  return out;
}

/** Nơi nghỉ chỉ ghi khi tiêu đề chưa nhắc tới (phần lớn tiêu đề đã có tên thành phố) */
const dayText = (d: QuoteAiDay, none = "(chưa có tiêu đề)") => {
  const title = d.title?.replace(/\s+/g, " ").trim() || none;
  return `${d.dayNo} ${title}${d.city && !cityNorm(title).includes(cityNorm(d.city)) ? ` [${d.city}]` : ""}${d.sights?.length ? ` | also: ${d.sights.join("; ")}` : ""}`;
};

export function quoteAiInput(o: { trip: QuoteAiTrip; adults: number; children: number; current: QuoteAiDay[]; tours: QuoteAiTour[] }): { text: string; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const tours = o.tours.map((t, i) => {
    const ref = `T${i + 1}`;
    refs.set(ref, t.id);
    return [`${ref} ${t.name} (${tourDayCount(t.durationDays)} days)${t.id === o.trip.refTourId ? " — chosen by the sales person" : ""}`, ...t.days.map((d) => dayText(d))].join("\n");
  });
  const trip = o.trip;
  const pax = trip.pax ? (trip.paxMax ? `${trip.pax}-${trip.paxMax}` : String(trip.pax)) : `${o.adults + o.children}`;
  const text = [
    "<sample_tours>",
    tours.join("\n") || "(none)",
    "</sample_tours>",
    "<request>",
    `Travellers: ${pax}${o.children ? ` (${o.children} children)` : ""}`,
    isPrivateSize(trip.pax ?? o.adults + o.children) ? "This group is large enough for a private tour: prefer days of private tours. A day of a group tour is still fine when it is the only one for that place; the app changes its services and wording. Day cruises on Ha Long Bay stay shared." : "",
    trip.days ? `Trip length asked: ${trip.days} days` : "",
    trip.travelStart ? `Arrival: ${trip.travelStart}` : trip.travelDateText ? `Dates: ${trip.travelDateText}` : "",
    trip.refPackage ? `Ref package: ${trip.refPackage}` : "",
    trip.customerNotes?.trim() ? `Customer wishes:\n${trip.customerNotes.trim()}` : "",
    "</request>",
    "<current_program>",
    hasProgram(o.current) ? o.current.map((d) => dayText(d)).join("\n") : "(empty)",
    "</current_program>",
  ].filter((x) => x !== "").join("\n");
  return { text, refs };
}

const hasProgram = (days: QuoteAiDay[]) => days.some((d) => d.title?.trim() || d.city);

/**
 * Việc không cần hỏi AI (0 token): chương trình trống + đã chọn tour mẫu ở Ref package + khách không có yêu cầu gì khác
 * → lấy nguyên tour đó. `"nothing"`: chưa biết gì về khách, chưa có chương trình → AI chỉ có thể đoán bừa.
 */
export function planWithoutAi(o: { trip: QuoteAiTrip; current: QuoteAiDay[]; tours: QuoteAiTour[] }): { plan: PlanDay[]; baseTourId: string } | "nothing" | undefined {
  if (o.trip.customerNotes?.trim()) return undefined;
  if (hasProgram(o.current)) return undefined;
  const ref = o.trip.refTourId ? o.tours.find((t) => t.id === o.trip.refTourId) : undefined;
  if (ref) {
    const n = tourDayCount(ref.durationDays);
    if (o.trip.days && o.trip.days !== n) return undefined;
    return { plan: Array.from({ length: n }, (_, i) => ({ from: "tour" as const, tourId: ref.id, dayNo: i + 1 })), baseTourId: ref.id };
  }
  return o.trip.days || o.trip.refPackage?.trim() ? undefined : "nothing";
}

/** Kế hoạch AI → các bước có id thật; bước sai dạng bỏ đi (cleanPlan kiểm tiếp số ngày) */
export function readQuotePlan(raw: RawQuotePlan, refs: Map<string, string>, names?: Map<string, string>): { plan: PlanDay[]; baseTourId?: string; note?: string } {
  const plan: PlanDay[] = [];
  for (const d of raw.days ?? []) {
    if (d.from === "current" && d.dayNo) plan.push({ from: "current", dayNo: d.dayNo });
    else if (d.from === "tour" && d.dayNo && d.tour && refs.has(d.tour.trim())) plan.push({ from: "tour", tourId: refs.get(d.tour.trim())!, dayNo: d.dayNo });
    else if (d.from === "blank") plan.push({ from: "blank" });
  }
  const base = raw.baseTour?.trim();
  // Mã ngắn chỉ AI hiểu ("ngày 2 của T18") → tên tour
  const note = raw.note?.replace(/\bT\d+\b/g, (m) => (names?.get(refs.get(m) ?? "") ? `“${names.get(refs.get(m)!)}”` : m));
  return { plan, baseTourId: base && refs.has(base) ? refs.get(base) : undefined, note: note?.trim().slice(0, 400) || undefined };
}
