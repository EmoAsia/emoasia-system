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

/**
 * Số khách của 1 giá cabin, suy từ ghi chú giá + loại cabin; undefined = tính theo khách (cabin đơn, giá / khách, hoặc không rõ).
 * Hợp đồng nhập từ Drive (12/2026) ghi "giá / cabin" cho dịch vụ đơn vị khách: nhân theo khách là đoàn 2 người bị tính vốn gấp đôi.
 * Cần ít nhất một dòng còn hạn ghi giá cabin và không dòng nào nói khác. Dòng trống ghi chú bỏ qua (sửa giá làm mất ghi chú không lật cách tính).
 */
export function cabinPax(p: Product, prices: ProductPrice[], today: ISODate): number | undefined {
  if (p.category !== "CRUISE" || p.unit !== "PAX") return undefined;
  const notes = prices.filter((x) => !x.supplierId && x.validTo >= today).map((x) => (x.note ?? "").normalize("NFC"));
  if (notes.some((n) => PER_PERSON.test(n) || OTHER.test(n))) return undefined;
  const cabin = notes.filter((n) => /cabin/i.test(n) && !EXTRA_BED.test(n));
  if (!cabin.length) return undefined;
  const label = `${p.name} ${p.optionLabel ?? ""}`.normalize("NFC");
  const said = [...new Set(cabin.flatMap((n) => { const m = n.match(CABIN_OF); return m ? [Number(m[1])] : []; }))];
  if (said.length > 1) return undefined;
  const n = said[0] ?? (SINGLE.test(label) ? 1 : TRIPLE.test(label) ? 3 : 2);
  return n > 1 ? n : undefined;
}

/** Điền số khách / cabin suy được vào danh mục vừa đọc (không ghi DB, không đè số người dùng đã chọn); `perPaxAuto` để màn hình nói rõ là tự nhận */
export function withCabinPax(products: Product[], prices: ProductPrice[], today: ISODate): Product[] {
  const need = new Set(products.filter((p) => p.category === "CRUISE" && p.unit === "PAX" && !p.perPax).map((p) => p.id));
  if (!need.size) return products;
  const by = new Map<string, ProductPrice[]>();
  for (const x of prices) if (need.has(x.productId)) by.set(x.productId, [...(by.get(x.productId) ?? []), x]);
  return products.map((p) => {
    const n = need.has(p.id) ? cabinPax(p, by.get(p.id) ?? [], today) : undefined;
    return n ? { ...p, perPax: n, perPaxAuto: true } : p;
  });
}
