/**
 * "Tạo và báo giá bằng AI" (docs/AI.md): phần thuần — kiểm thông tin trước khi chạy, chia khách theo tuổi, so số tiền trong tin với báo giá.
 * Test ở tests/ai-quote.test.ts.
 */

export const AI_QUOTE_STEPS = ["Tạo request", "Lên chương trình", "Tính giá", "Soạn tin"] as const;

export type AiQuoteStatus = "RUNNING" | "DONE" | "FAILED" | "STOPPED";

/** "8, 5" → [8, 5]; trống → []; có chữ khác số hoặc tuổi vô lý → null */
export function parseAges(text: string | undefined): number[] | null {
  const parts = (text ?? "").split(/[,;/\s]+/).filter(Boolean);
  const ages = parts.map(Number);
  return ages.length <= 30 && ages.every((x) => Number.isInteger(x) && x >= 0 && x <= 17) ? ages : null;
}

/** Số khách của request gồm cả trẻ em; chia theo mốc tuổi ở Thông số kinh doanh */
export function splitGuests(pax: number, ages: number[], childFrom = 4, adultFrom = 10): { adults: number; children: number; infants: number } | null {
  const infants = ages.filter((x) => x < childFrom).length, children = ages.filter((x) => x >= childFrom && x < adultFrom).length;
  const adults = pax - infants - children;
  return adults >= 1 ? { adults, children, infants } : null;
}

/** Thiếu gì thì chưa báo giá được: AI đoán sai ngày hay số khách là sai cả chương trình lẫn giá */
export function missingForQuote(r: { travelStart?: string; pax?: number; days?: number; tourProductId?: string; customerNotes?: string; refPackage?: string }): string[] {
  return [
    r.travelStart ? "" : "ngày đến",
    r.pax ? "" : "số khách",
    r.days || r.tourProductId ? "" : "số ngày hoặc tour mẫu",
    r.tourProductId || r.customerNotes?.trim() || r.refPackage?.trim() ? "" : "nơi muốn đi",
  ].filter(Boolean);
}

/** Ghi chú nội bộ của AI "… Cần hỏi: ngày đến, vé máy bay; hạn 5/1" → từng điều cần hỏi */
export function unclearItems(note: string | undefined): string[] {
  const m = /cần hỏi:?\s*([^\n]+)/i.exec(note ?? "");
  return m ? m[1].split(/[,;]|\.\s/).map((x) => x.trim().replace(/\.$/, "")).filter((x) => x.length > 1).slice(0, 6) : [];
}

/** Thêm tuổi trẻ em vào Notes của khách nếu chưa có, để người soạn sau vẫn thấy */
export function notesWithAges(notes: string, ages: number[]): string {
  if (!ages.length) return notes;
  const line = `- Children ages: ${ages.join(", ")}`;
  return notes.includes(line) ? notes : [notes.trim(), line].filter(Boolean).join("\n");
}

/** Tuổi đã ghi trong Notes (`notesWithAges`) — chạy lại, hoặc báo giá từ trang request */
export const agesInNotes = (notes: string | undefined): number[] => parseAges(/^- Children ages: ([\d, ]+)$/m.exec(notes ?? "")?.[1]) ?? [];

/** Notes nhắc tới trẻ em mà không có dòng tuổi: AI đang tính mọi khách như người lớn, phải báo sales */
export const kidsWithoutAges = (notes: string | undefined): boolean =>
  !agesInNotes(notes).length && /(^|[^\p{L}])(kids?|child(ren)?|toddlers?|infants?|bab(y|ies)|sons?|daughters?|boys?|girls?|years? old|y\/?o|trẻ em|em bé|bé)(?![\p{L}])/iu.test(notes ?? "");

/** Giá gửi khách của báo giá, theo tiền tệ của báo giá */
export interface AiQuotePrice { currency: "USD" | "VND"; adult: number; child?: number; total: number }
export const samePrice = (a: AiQuotePrice | undefined, b: AiQuotePrice | undefined) =>
  !!a && !!b && a.currency === b.currency && a.adult === b.adult && (a.child ?? 0) === (b.child ?? 0) && a.total === b.total;

const digits = (s: string) => s.replace(/\D/g, "");
/** Số tiền trong tin không phải giá của báo giá (AI tính nhẩm, sales gõ nhầm, báo giá đã đổi). `known`: chữ của khách (ngân sách khách nói) */
export function amountsOff(text: string, p: AiQuotePrice | undefined, known = ""): string[] {
  const ok = new Set([p?.adult, p?.child, p?.total].filter((x): x is number => !!x).map(String));
  for (const n of known.match(/\d[\d.,]*/g) ?? []) ok.add(digits(n));
  const money = /(?:(?:US)?\$|USD|VND)\s?\d[\d.,]*|\d[\d.,]*\s?(?:USD|VND|dollars?|đ(?!\p{L}))/giu;
  return [...new Set((text.match(money) ?? []).map((x) => x.replace(/[.,]+$/, "")).filter((x) => !ok.has(digits(x))))];
}

/** Phần của dòng giá mà hai hàm dưới cần */
interface PricedLine { name: string; category: string; dayNo?: number | null; times?: number; productId?: string | null; unitCost: number }
const unpriced = (l: PricedLine) => !l.productId && !(l.unitCost > 0);

/** Dòng tự nhập có giá của tour mẫu bị AI bỏ trong khi cùng ngày có dòng chưa có giá: nhắc AI dùng lại trước khi coi là thiếu giá */
export function swappedOut(before: PricedLine[], after: PricedLine[]): string[] {
  const kept = new Set(after.map((l) => l.name)), open = after.filter(unpriced);
  return before.filter((l) => !l.productId && l.unitCost > 0 && !kept.has(l.name) && open.some((x) => x.dayNo && x.dayNo === l.dayNo))
    .map((l) => `Ngày ${l.dayNo}: tour mẫu có sẵn "${l.name}" giá ${Math.round(l.unitCost)}, đã bị bỏ trong khi ${open.filter((x) => x.dayNo === l.dayNo).map((x) => `"${x.name}"`).join(", ")} chưa có giá. Nếu gói này gồm dịch vụ đó thì thêm lại bằng custom (category ${l.category}, unitCost ${Math.round(l.unitCost)}), bỏ dòng chưa có giá và các dòng gói đã gồm`);
}

/** Nhóm có thể là hoạt động phụ; khách sạn, xe, guide, bữa ăn, vé máy bay không bao giờ tự bỏ */
const EXTRA_CATEGORIES = new Set(["TICKET", "SURCHARGE"]);
/**
 * Hoạt động AI đề nghị bỏ vì chưa có giá và khách không yêu cầu → dòng được phép bỏ.
 * Ngày không còn vé / tour nào khác thì giữ: hoạt động đó là điểm chính của ngày.
 */
export function droppableExtras<L extends PricedLine>(lines: L[], names: string[]): L[] {
  const want = new Set(names.map((x) => x.trim())), out = lines.filter((l) => want.has(l.name.trim()) && unpriced(l) && !!l.dayNo && (l.times ?? 1) === 1 && EXTRA_CATEGORIES.has(l.category));
  return out.filter((l) => lines.some((x) => x.dayNo === l.dayNo && !out.includes(x) && (x.category === "TICKET" || x.category === "JOIN_TOUR")));
}

/**
 * Nơi nghỉ của ngày chép từ tour mẫu có khi khác khách sạn AI chọn (ngày ghi Hội An, phòng tính ở Đà Nẵng): theo khách sạn đang tính giá.
 * Ngày chép từ ngày cuối của tour mẫu không có nơi nghỉ: điền theo khách sạn. Chỉ đổi khi khách sạn nằm ở đúng 1 thành phố và đêm đó không có khách sạn ở nơi khác.
 */
export function nightsByHotel<D extends { dayNo: number; cityId?: string | null }>(days: D[], lines: (PricedLine & { unit: string })[], citiesOf: (productId: string) => string[]): { days: D[]; moved: { dayNo: number; from?: string; to: string }[] } {
  const at = new Map<number, Set<string>>();
  for (const l of lines) {
    if (l.category !== "HOTEL" || l.unit !== "ROOM_NIGHT" || !l.dayNo) continue;
    const ids = l.productId ? citiesOf(l.productId) : [], to = ids.length === 1 ? ids[0] : "?";
    for (let d = l.dayNo; d < l.dayNo + Math.max(1, Math.round(l.times ?? 1)); d++) at.set(d, (at.get(d) ?? new Set()).add(to));
  }
  const last = Math.max(0, ...days.map((x) => x.dayNo)), moved: { dayNo: number; from?: string; to: string }[] = [];
  const out = days.map((x) => {
    const [to, ...more] = at.get(x.dayNo) ?? [];
    if (!to || to === "?" || more.length || x.dayNo === last || x.cityId === to) return x;
    moved.push({ dayNo: x.dayNo, from: x.cityId ?? undefined, to });
    return { ...x, cityId: to };
  });
  return { days: out, moved };
}
