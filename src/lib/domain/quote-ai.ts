import { tourDayCount } from "./tour";
import type { PlanDay } from "./tour-compose";

/**
 * Nút "Dùng AI" ở màn soạn báo giá: dựng chữ gửi AI (yêu cầu khách, chương trình đang có, tour mẫu rút gọn)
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

export interface QuoteAiDay { dayNo: number; title?: string; city?: string }
export interface QuoteAiTour { id: string; code?: string; name: string; durationDays: number; days: QuoteAiDay[] }

/** Bản AI trả về (chưa kiểm) */
export interface RawQuotePlan {
  days: { from: "current" | "tour" | "new"; tour: string | null; dayNo: number | null; title: string | null }[];
  baseTour: string | null;
  note: string | null;
}

const dayLine = (d: QuoteAiDay) => `${d.dayNo}. ${d.title?.trim() || "(chưa có tiêu đề)"}${d.city ? ` [${d.city}]` : ""}`;

export function quoteAiInput(o: { today: string; trip: QuoteAiTrip; adults: number; children: number; current: QuoteAiDay[]; tours: QuoteAiTour[] }): { text: string; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const tourText = o.tours.map((t, i) => {
    const ref = `T${i + 1}`;
    refs.set(ref, t.id);
    const head = `${ref} | ${t.code ? `${t.code} · ` : ""}${t.name} | ${tourDayCount(t.durationDays)} days${t.id === o.trip.refTourId ? " | chosen in Ref package" : ""}`;
    return [head, ...t.days.map((d) => `  ${dayLine(d)}`)].join("\n");
  });
  const trip = o.trip;
  const pax = trip.pax ? (trip.paxMax ? `${trip.pax}-${trip.paxMax}` : String(trip.pax)) : `${o.adults + o.children}`;
  const hasCurrent = o.current.some((d) => d.title?.trim() || d.city);
  const text = [
    `Today in Vietnam: ${o.today}`,
    "",
    "<request>",
    `Travellers: ${pax} (quote set for ${o.adults} adults, ${o.children} children)`,
    trip.days ? `Trip length asked: ${trip.days} days` : "",
    trip.travelStart ? `Arrival: ${trip.travelStart}` : trip.travelDateText ? `Dates: ${trip.travelDateText}` : "",
    trip.refPackage ? `Ref package: ${trip.refPackage}` : "",
    trip.customerNotes?.trim() ? `Customer wishes:\n${trip.customerNotes.trim()}` : "",
    "</request>",
    "",
    "<current_program>",
    hasCurrent ? o.current.map(dayLine).join("\n") : "(empty)",
    "</current_program>",
    "",
    "<sample_tours>",
    tourText.join("\n") || "(none)",
    "</sample_tours>",
  ].filter((x) => x !== "").join("\n");
  return { text, refs };
}

/** Kế hoạch AI → các bước có id thật; bước sai dạng bỏ đi (cleanPlan kiểm tiếp số ngày) */
export function readQuotePlan(raw: RawQuotePlan, refs: Map<string, string>): { plan: PlanDay[]; baseTourId?: string; note?: string } {
  const plan: PlanDay[] = [];
  for (const d of raw.days ?? []) {
    if (d.from === "current" && d.dayNo) plan.push({ from: "current", dayNo: d.dayNo });
    else if (d.from === "tour" && d.dayNo && d.tour && refs.has(d.tour.trim())) plan.push({ from: "tour", tourId: refs.get(d.tour.trim())!, dayNo: d.dayNo });
    else if (d.from === "new" && d.title?.trim()) plan.push({ from: "new", title: d.title.trim().slice(0, 200) });
  }
  const base = raw.baseTour?.trim();
  return { plan, baseTourId: base && refs.has(base) ? refs.get(base) : undefined, note: raw.note?.trim().slice(0, 400) || undefined };
}
