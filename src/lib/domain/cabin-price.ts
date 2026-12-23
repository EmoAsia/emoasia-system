import type { Product, ProductPrice } from "./catalog";
import type { ISODate } from "./types";

const PER_PERSON = /(\/|per|theo)\s*(khách|người|person|pax)/i;
/** Giá giường phụ nhập chung với giá cabin — không nói gì về cách tính của cabin */
const EXTRA_BED = /giường phụ|extra bed/i;
const OTHER = /phụ thu|trẻ|child/i;
/** "cabin 3 khách", "cabin cho 4 khách", "cabin (1 khách)" */
const CABIN_OF = /cabin\s*(?:cho\s*|\(\s*)?(\d)\s*(?:khách|pax)/i;
const SINGLE = /single|(^|\P{L})đơn(?!\p{L})/iu;
const TRIPLE = /triple/i;

const PER_CABIN = /cabin|(\/|theo)\s*phòng/i;

const labelOf = (p: Product) => `${p.name} ${p.optionLabel ?? ""}`.normalize("NFC");
const liveOf = (prices: ProductPrice[], today: ISODate) => prices.filter((x) => !x.supplierId && x.validTo >= today);
const noteOf = (x: ProductPrice) => (x.note ?? "").normalize("NFC");

/**
 * Số khách của 1 giá cabin, suy từ ghi chú giá + loại cabin: 1 = theo khách, undefined = ghi chú không nói rõ.
 * Hợp đồng nhập từ Drive (12/2026) ghi "giá / cabin" cho dịch vụ đơn vị khách: nhân theo khách là đoàn 2 người bị tính vốn gấp đôi.
 * Cần ít nhất một dòng còn hạn ghi giá cabin và không dòng nào nói khác. Dòng trống ghi chú bỏ qua (sửa giá làm mất ghi chú không lật cách tính).
 */
export function cabinPax(p: Product, prices: ProductPrice[], today: ISODate): number | undefined {
  if (p.category !== "CRUISE" || p.unit !== "PAX") return undefined;
  const notes = liveOf(prices, today).map(noteOf);
  const cabin = notes.filter((n) => PER_CABIN.test(n) && !EXTRA_BED.test(n));
  if (notes.some((n) => PER_PERSON.test(n))) return cabin.length ? undefined : 1;
  if (SINGLE.test(labelOf(p))) return 1;
  if (!cabin.length || notes.some((n) => OTHER.test(n))) return undefined;
  const said = [...new Set(cabin.flatMap((n) => { const m = n.match(CABIN_OF); return m ? [Number(m[1])] : []; }))];
  if (said.length > 1) return undefined;
  return Math.max(1, said[0] ?? (TRIPLE.test(labelOf(p)) ? 3 : 2));
}

/** Khoá ghép cabin đôi với cabin Single cùng loại, cùng NCC */
const pairKey = (p: Product) => `${p.supplierId ?? ""}|${(p.optionLabel ?? p.name).normalize("NFC").replace(SINGLE, "").replace(/[^\p{L}\d]/gu, "").toLowerCase()}`;

/**
 * Cabin đôi đắt hơn cabin Single cùng loại, cùng kỳ giá → là giá cả cabin (giá / khách ở đôi luôn rẻ hơn ở một mình).
 * Đối chiếu 12/2026: 218 / 218 cabin đã ghi rõ "/ cabin" mà có Single đều đúng dấu hiệu này.
 */
function dearerThanSingle(double: ProductPrice[], single: ProductPrice[]): boolean {
  const pairs = double.flatMap((d) => {
    const s = single.find((x) => x.season === d.season && x.dayType === d.dayType && x.validFrom === d.validFrom && (x.currency ?? "VND") === (d.currency ?? "VND"));
    return s && s.cost > 0 && d.cost > 0 ? [d.cost / s.cost] : [];
  });
  return pairs.length > 0 && pairs.every((r) => r > 1.02);
}

/**
 * Điền số khách / cabin suy được vào danh mục vừa đọc (không ghi DB, không đè số người dùng đã chọn).
 * `perPaxAuto` = tự nhận; `perPaxUnclear` = không đủ dấu hiệu, đang tạm tính theo khách → cần người xem hợp đồng.
 */
export function withCabinPax(products: Product[], prices: ProductPrice[], today: ISODate): Product[] {
  const cruises = products.filter((p) => p.category === "CRUISE" && p.unit === "PAX");
  if (!cruises.some((p) => !p.perPax)) return products;
  const ids = new Set(cruises.map((p) => p.id));
  const by = new Map<string, ProductPrice[]>();
  for (const x of liveOf(prices, today)) if (ids.has(x.productId) && !EXTRA_BED.test(noteOf(x))) by.set(x.productId, [...(by.get(x.productId) ?? []), x]);
  const singles = new Map(cruises.filter((p) => SINGLE.test(labelOf(p))).map((p) => [pairKey(p), by.get(p.id) ?? []]));
  return products.map((p) => {
    const own = by.get(p.id);
    if (!ids.has(p.id) || p.perPax || !own?.length) return p;
    const contradicts = own.some((x) => PER_PERSON.test(noteOf(x)));
    const n = cabinPax(p, own, today) ?? (!contradicts && dearerThanSingle(own, singles.get(pairKey(p)) ?? []) ? 2 : undefined);
    if (n === undefined) return p.active ? { ...p, perPaxUnclear: true } : p;
    return n > 1 ? { ...p, perPax: n, perPaxAuto: true } : p;
  });
}
