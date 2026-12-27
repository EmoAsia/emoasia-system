import type { Product, ProductPrice } from "./catalog";
import { addDays } from "./dates";
import { DAY_CRUISE } from "./tick-grid";
import type { ISODate } from "./types";

/** Giá tính trên 1 cabin / phòng: "giá / cabin", "Giá/phòng", "cabin 3 khách". Chỉ nhắc tới cabin ("khách ở cabin đôi", "FIT 1-7 cabin") thì không phải */
const PER_CABIN = /(\/|per|theo|mỗi)\s*(cabin|phòng)|giá\s*(cabin|phòng)|cabin\s*(?:cho\s*|\(\s*)?\d\s*(?:khách|pax)/i;
/** Giá tính trên 1 khách: "/ khách", "Giá/1 khách", "giá mỗi khách", "giá 1 khách", "pp" */
const PER_PERSON = /(\/|per|theo|mỗi)\s*1?\s*(khách|người|person|pax)|giá\s*1\s*(khách|người|pax)|(^|[^\p{L}])pp(?!\p{L})/iu;
const EXTRA_BED = /giường phụ|extra bed/i;
const OTHER = /phụ thu|trẻ|child/i;
/** "cabin 3 khách", "cabin cho 4 khách", "cabin (1 khách)" */
const CABIN_OF = /cabin\s*(?:cho\s*|\(\s*)?(\d)\s*(?:khách|pax)/i;
/** "Single" / "phòng đơn" đứng riêng một đoạn của tên ("Suite – 3N2Đ – Single"), không phải "Double/Single" hay "Grand Single Balcony" */
const SINGLE_PART = /^(cabin |phòng )?(single|đơn)( (cabin|use|room))?$/i;
const DOUBLE = /double|twin|đôi|dbl/i;
const TRIPLE = /triple/i;

const labelOf = (p: Product) => (p.optionLabel ?? p.name).normalize("NFC");
const partsOf = (s: string) => s.split(/[–—|·(),]|\s-\s/).map((x) => x.trim()).filter(Boolean);
const isSingle = (p: Product) => !DOUBLE.test(labelOf(p)) && partsOf(labelOf(p)).some((x) => SINGLE_PART.test(x));
const isSurcharge = (p: Product) => /phụ thu|surcharge|supplement/i.test(labelOf(p));
const liveOf = (prices: ProductPrice[], today: ISODate) => prices.filter((x) => !x.supplierId && x.validTo >= today);
/** Giá đã hết hạn của năm gần nhất: báo giá vẫn dùng khi chưa có giá mới, nên đơn vị phải hiểu theo đúng các dòng đó */
const pastOf = (prices: ProductPrice[], today: ISODate) => {
  const old = prices.filter((x) => !x.supplierId && x.validTo < today);
  const last = old.reduce((m, x) => (x.validTo > m ? x.validTo : m), "");
  return last ? old.filter((x) => x.validTo > addDays(last, -365)) : [];
};
/** Thuê nguyên tàu: không phải giá cabin, cũng không phải giá khách */
const CHARTER = /thuê (nguyên )?tàu|nguyên tàu|charter/i;
const noteOf = (x: ProductPrice) => (x.note ?? "").normalize("NFC");
/** Dòng chỉ là giá giường phụ (nhập chung với giá cabin) — không nói gì về cách tính của cabin */
const bedOnly = (x: ProductPrice) => EXTRA_BED.test(noteOf(x)) && !PER_CABIN.test(noteOf(x));

/**
 * Số khách của 1 giá cabin, suy từ ghi chú giá + loại cabin: 1 = theo khách, undefined = không nói rõ hoặc nói trái nhau.
 * Hợp đồng nhập từ Drive (12/2026) ghi "giá / cabin" cho dịch vụ đơn vị khách: nhân theo khách là đoàn 2 người bị tính vốn gấp đôi.
 * Cần ít nhất một dòng còn hạn ghi giá cabin và không dòng nào nói khác. Dòng trống ghi chú bỏ qua (sửa giá làm mất ghi chú không lật cách tính).
 */
export function cabinPax(p: Product, prices: ProductPrice[], today: ISODate): number | undefined {
  return paxOfNotes(p, liveOf(prices, today));
}

function paxOfNotes(p: Product, rows: ProductPrice[]): number | undefined {
  if (p.category !== "CRUISE" || p.unit !== "PAX") return undefined;
  if (isSurcharge(p) || isSingle(p)) return 1;
  const notes = rows.filter((x) => !bedOnly(x)).map(noteOf);
  const cabin = notes.filter((n) => PER_CABIN.test(n));
  if (notes.some((n) => PER_PERSON.test(n))) return cabin.length ? undefined : 1;
  if (!cabin.length || notes.some((n) => OTHER.test(n) && !PER_CABIN.test(n))) return undefined;
  const said = [...new Set(cabin.flatMap((n) => { const m = n.match(CABIN_OF); return m ? [Number(m[1])] : []; }))];
  if (said.length > 1) return undefined;
  return Math.max(1, said[0] ?? (TRIPLE.test(labelOf(p)) ? 3 : 2));
}

/** Khoá ghép cabin đôi với cabin Single cùng loại, cùng NCC */
const pairKey = (p: Product) => `${p.supplierId ?? ""}|${partsOf(labelOf(p)).filter((x) => !SINGLE_PART.test(x)).join("").replace(/[^\p{L}\d]/gu, "").toLowerCase()}`;

/**
 * Giá cabin đôi so với cabin Single cùng loại, cùng kỳ giá: đắt hơn → là giá cả cabin (giá / khách ở đôi luôn rẻ hơn ở một mình); rẻ hơn → giá / khách.
 * Đối chiếu 12/2026: 218 / 218 cabin đã ghi rõ "/ cabin" mà có Single đều đắt hơn. undefined = không so được / không nhất quán.
 */
function vsSingle(double: ProductPrice[], single: ProductPrice[]): "dearer" | "cheaper" | undefined {
  const adult = (x: ProductPrice) => ["ALL", "ADULT"].includes(x.paxType ?? "ALL");
  const r = double.filter(adult).flatMap((d) => {
    const s = single.find((x) => adult(x) && x.season === d.season && x.dayType === d.dayType && x.validFrom === d.validFrom && (x.currency ?? "VND") === (d.currency ?? "VND") && x.minPax == d.minPax && x.maxPax == d.maxPax);
    return s && s.cost > 0 && d.cost > 0 ? [d.cost / s.cost] : [];
  });
  if (!r.length) return undefined;
  return r.every((x) => x > 1.02) ? "dearer" : r.every((x) => x < 0.98) ? "cheaper" : undefined;
}

/**
 * Điền số khách / cabin suy được vào danh mục vừa đọc (không ghi DB, không đè số người dùng đã chọn).
 * Giá còn hạn không nói gì (hết giá, giá năm sau nhập lại không kèm ghi chú) → đọc tiếp giá vừa hết hạn: không thì qua năm mới cabin tự lật sang tính theo khách.
 * `perPaxAuto` = tự nhận; `perPaxUnclear` = không đủ dấu hiệu hoặc dấu hiệu trái nhau, đang tạm tính theo khách → cần người xem hợp đồng.
 */
export function withCabinPax(products: Product[], prices: ProductPrice[], today: ISODate): Product[] {
  const cruises = products.filter((p) => p.category === "CRUISE" && p.unit === "PAX");
  if (!cruises.some((p) => !p.perPax)) return products;
  const ids = new Set(cruises.map((p) => p.id));
  const all = new Map<string, ProductPrice[]>();
  for (const x of prices) {
    if (!ids.has(x.productId)) continue;
    const xs = all.get(x.productId);
    if (xs) xs.push(x); else all.set(x.productId, [x]);
  }
  const rowsOf = (id: string) => { const xs = all.get(id) ?? []; return { live: liveOf(xs, today), past: pastOf(xs, today) }; };
  const singles = new Map(cruises.filter(isSingle).map((p) => [pairKey(p), rowsOf(p.id)]));
  return products.map((p) => {
    if (!ids.has(p.id) || p.perPax) return p;
    const { live, past } = rowsOf(p.id);
    const speaks = live.some((x) => PER_CABIN.test(noteOf(x)) || PER_PERSON.test(noteOf(x)));
    const said = paxOfNotes(p, live) ?? (speaks ? undefined : paxOfNotes(p, past));
    const single = singles.get(pairKey(p));
    const versus = (rows: ProductPrice[], s: ProductPrice[] = []) => vsSingle(rows.filter((x) => !bedOnly(x)), s);
    const cmp = said === 1 ? undefined : versus(live, single?.live) ?? versus(past, single?.past);
    const denied = [...live, ...(speaks ? [] : past)].some((x) => PER_PERSON.test(noteOf(x)));
    const n = said !== undefined && said > 1 && cmp === "cheaper" ? undefined : said ?? (cmp === "dearer" && !denied ? 2 : undefined);
    if (n === undefined) {
      // Tàu ăn tối / đi trong ngày không có cabin: theo khách, trừ khi là giá thuê nguyên tàu
      const text = [p.name, p.optionLabel ?? "", ...[...live, ...past].map(noteOf)].join(" ").normalize("NFC");
      const day = !speaks && !denied && !PER_CABIN.test(text) && DAY_CRUISE.test(`${p.name} ${p.optionLabel ?? ""}`.normalize("NFC")) && !CHARTER.test(text);
      return p.active && !day ? { ...p, perPaxUnclear: true } : p;
    }
    return n > 1 ? { ...p, perPax: n, perPaxAuto: true } : p;
  });
}

/** Đơn vị giá của tàu: "cabin 2 khách" / "khách" (trọn chuyến), "cabin / đêm"; loại khác → "" (đơn vị đã nói ở chỗ khác) */
export const cabinUnit = (p: Pick<Product, "category" | "unit" | "perPax">): string =>
  p.category !== "CRUISE" ? "" : p.unit === "ROOM_NIGHT" ? "cabin / đêm" : p.unit !== "PAX" ? "" : p.perPax && p.perPax > 1 ? `cabin ${p.perPax} khách` : "khách";

/** Tàu giá trọn chuyến: phải chọn giá / khách hay giá / cabin (tàu theo đêm, khách sạn không cần) */
export const asksCabinUnit = (p: Pick<Product, "category" | "unit">) => p.category === "CRUISE" && p.unit === "PAX";
/** Đơn vị đang dùng để chọn sẵn: 1 = khách, 2… = cabin mấy khách, 0 = chưa rõ */
export const cabinUnitNo = (p: Pick<Product, "perPax" | "perPaxUnclear">) => (p.perPaxUnclear ? 0 : Math.max(1, p.perPax ?? 1));
export const cabinUnitLabel = (n: number) => (n > 1 ? `Cabin ${n} khách` : n === 1 ? "Khách" : "Chưa rõ");
/** Các đơn vị cho chọn (kèm số đang dùng nếu lạ) */
export const cabinUnitOptions = (now = 0) => [...new Set([1, 2, 3, 4, ...(now ? [now] : [])])];

/** Đơn vị của hạng phòng / cabin tạo mới: khách sạn theo phòng/đêm; tàu theo các cabin đã có của tàu, tàu mới thì trọn chuyến */
export const roomUnit = (category: string, like?: Product): { unit: Product["unit"]; perPax: number | null } =>
  category !== "CRUISE" ? { unit: "ROOM_NIGHT", perPax: null } : { unit: like?.unit ?? "PAX", perPax: (like && chosenPerPax(like)) ?? null };

/** Số khách / cabin người dùng thật sự đã chọn (bỏ số tự nhận) — dùng khi ghi DB, xuất / nhập file */
export const chosenPerPax = (p: Pick<Product, "perPax" | "perPaxAuto">): number | undefined => (p.perPaxAuto ? undefined : p.perPax);
