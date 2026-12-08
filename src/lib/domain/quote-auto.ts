import type { Product, ProductCategory, Region } from "./catalog";
import type { QuoteLine } from "./quote";

/**
 * Số lượng tự tính cho dòng báo giá từ danh mục — theo quy tắc của "Bảng tính giá template" (sheet):
 * - xe: loại xe theo số khách (≤3: 7 chỗ, ≤9: 16, ≤17: 29, ≤28: 35, ≤40: 45; 41–50: 2 xe 35; 51–89: 2 xe 45; ≥90: 3 xe 45);
 * - guide: 1 / 2 / 3 guide theo mốc 40 / 90 khách;
 * - tour ghép, vé, bữa, bảo hiểm, eVisa: theo số khách; phòng/đêm: theo số phòng;
 * - nước: số khách × số ngày tour; tips: số khách × số ngày có guide (đón/tiễn bay tính nửa ngày).
 * Đổi số khách / số phòng / số ngày → dòng nào đang đúng bằng số tự tính cũ thì đổi theo, dòng đã sửa tay giữ nguyên.
 */
export interface AutoCtx {
  pax: number;
  rooms: number;
  /** Số ngày tour */
  days: number;
  /** Số ngày có guide (cho tips) */
  guideDays: number;
}

export function vehicleFor(pax: number): { seats: number; count: number } {
  const n = Math.max(1, pax);
  if (n <= 3) return { seats: 7, count: 1 };
  if (n <= 9) return { seats: 16, count: 1 };
  if (n <= 17) return { seats: 29, count: 1 };
  if (n <= 28) return { seats: 35, count: 1 };
  if (n <= 40) return { seats: 45, count: 1 };
  if (n <= 50) return { seats: 35, count: 2 };
  if (n <= 89) return { seats: 45, count: 2 };
  return { seats: 45, count: 3 };
}

export const guideCount = (pax: number) => (pax >= 90 ? 3 : pax > 40 ? 2 : 1);

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

/** Trọng số ngày guide để tính tips: đón/tiễn bay = ½ ngày; ngủ qua đêm / phụ thu = 0; còn lại = 1 ngày */
export function guideDayWeight(name: string): number {
  const n = fold(name);
  if (/ngu qua dem|phu thu/.test(n)) return 0;
  if (/don\s*\/\s*tien|don tien/.test(n)) return 0.5;
  return 1;
}

export function guideDays(lines: Pick<QuoteLine, "category" | "name" | "times">[]): number {
  return lines.filter((l) => l.category === "GUIDE").reduce((t, l) => t + (l.times || 0) * guideDayWeight(l.name), 0);
}

export function autoCtx(q: { adults: number; children: number; rooms: number }, days: number, lines: Pick<QuoteLine, "category" | "name" | "times">[]): AutoCtx {
  return { pax: Math.max(1, q.adults + q.children), rooms: Math.max(1, q.rooms), days: Math.max(1, days), guideDays: guideDays(lines) };
}

/** Số lượng (và số lần, nếu có quy tắc) tự tính cho 1 dòng */
export function autoQty(l: Pick<QuoteLine, "category" | "unit" | "perPax">, c: AutoCtx): { quantity: number; times?: number } {
  // "1 đơn vị / N khách": số lượng theo số khách, số lần vẫn theo quy tắc của nhóm (nước, tips)
  if (l.perPax && l.perPax >= 1) {
    const base = l.category === "WATER" || l.category === "TIPS" ? autoQty({ ...l, perPax: null }, c).times : undefined;
    return { quantity: Math.ceil(c.pax / l.perPax), times: base };
  }
  switch (l.category) {
    case "TRANSPORT":
      return { quantity: l.unit === "VEHICLE_TRIP" ? vehicleFor(c.pax).count : 1 };
    case "GUIDE":
      return { quantity: guideCount(c.pax) };
    case "WATER":
      return { quantity: c.pax, times: c.days };
    case "TIPS":
      return { quantity: c.pax, times: c.guideDays > 0 ? c.guideDays : c.days };
  }
  if (l.unit === "PAX" || l.unit === "TICKET" || l.unit === "MEAL") return { quantity: c.pax };
  if (l.unit === "ROOM_NIGHT") return { quantity: Math.max(1, c.rooms) };
  return { quantity: 1 };
}

/** Áp lại số tự tính khi ngữ cảnh đổi. Trả về chính mảng cũ nếu không có gì đổi. */
export function syncAuto<L extends Pick<QuoteLine, "category" | "unit" | "quantity" | "times" | "perPax">>(lines: L[], before: AutoCtx, after: AutoCtx): L[] {
  let changed = false;
  const out = lines.map((l) => {
    const a0 = autoQty(l, before);
    const a1 = autoQty(l, after);
    const quantity = l.quantity === a0.quantity ? a1.quantity : l.quantity;
    const times = a0.times !== undefined && a1.times !== undefined && l.times === a0.times ? a1.times : l.times;
    if (quantity === l.quantity && times === l.times) return l;
    changed = true;
    return { ...l, quantity, times };
  });
  return changed ? out : lines;
}

// ---------------- Gộp lựa chọn (loại xe / gói) thành 1 dịch vụ ----------------

export interface ProductOption {
  product: Product;
  /** "16 chỗ", "Limousine 9", "2 ngày 1 đêm"… — rỗng nếu dịch vụ chỉ có 1 lựa chọn */
  label: string;
}

export interface ProductGroup {
  key: string;
  category: ProductCategory;
  region?: Region;
  name: string;
  options: ProductOption[];
}

const OPTION_SEP = " — ";
const seatsOf = (label: string) => {
  const m = /^(\d+)\s*chỗ/i.exec(label.trim());
  return m ? Number(m[1]) : null;
};

/**
 * Gộp sản phẩm cùng loại + miền + tên dịch vụ: lựa chọn là loại xe (cột vehicle) hoặc phần sau " — " của tên
 * (cách import "Bảng giá chuẩn" ghép lựa chọn vào tên). Xe theo số chỗ xếp tăng dần, rồi các loại khác.
 */
export function groupProducts(products: Product[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();
  for (const p of products) {
    if (!p.active) continue;
    const i = p.name.indexOf(OPTION_SEP);
    const base = i > 0 ? p.name.slice(0, i) : p.name;
    const suffix = i > 0 ? p.name.slice(i + OPTION_SEP.length) : "";
    const label = [suffix, p.vehicle ?? ""].filter(Boolean).join(" · ");
    const key = `${p.category}|${p.region ?? ""}|${fold(base).replace(/\s+/g, " ").trim()}`;
    const g = map.get(key) ?? { key, category: p.category, region: p.region, name: base, options: [] };
    g.options.push({ product: p, label });
    map.set(key, g);
  }
  for (const g of map.values()) {
    g.options.sort((a, b) => {
      const sa = seatsOf(a.label);
      const sb = seatsOf(b.label);
      if (sa !== null && sb !== null) return sa - sb;
      if (sa !== null) return -1;
      if (sb !== null) return 1;
      return 0;
    });
  }
  return [...map.values()];
}

/** Lựa chọn xe gợi ý theo số khách (khớp "N chỗ"); không có thì undefined */
export function suggestedOption(g: ProductGroup, pax: number): ProductOption | undefined {
  if (g.category !== "TRANSPORT") return undefined;
  const seats = vehicleFor(pax).seats;
  return g.options.find((o) => seatsOf(o.label) === seats);
}

/** Lựa chọn mặc định khi tick: xe theo số khách, còn lại lấy lựa chọn đầu */
export const defaultOption = (g: ProductGroup, pax: number): ProductOption => suggestedOption(g, pax) ?? g.options[0];

/**
 * Đổi số khách: dòng xe đang dùng đúng loại xe gợi ý cũ → chuyển sang loại xe gợi ý mới (cùng dịch vụ).
 * `price` trả giá vốn của sản phẩm mới cho dòng đó (theo ngày + số khách mới). Trả về chính mảng cũ nếu không đổi.
 */
export function swapVehicles<L extends Pick<QuoteLine, "productId" | "category" | "name" | "unitCost">>(
  lines: L[],
  groupOf: (productId: string) => ProductGroup | undefined,
  paxBefore: number,
  paxAfter: number,
  price: (l: L, p: Product) => number | undefined,
): L[] {
  if (vehicleFor(paxBefore).seats === vehicleFor(paxAfter).seats) return lines;
  let changed = false;
  const out = lines.map((l) => {
    if (l.category !== "TRANSPORT" || !l.productId) return l;
    const g = groupOf(l.productId);
    if (!g) return l;
    const was = suggestedOption(g, paxBefore);
    const next = suggestedOption(g, paxAfter);
    if (!was || !next || was.product.id !== l.productId || next.product.id === l.productId) return l;
    changed = true;
    return { ...l, productId: next.product.id, name: lineName(next.product), unitCost: price(l, next.product) ?? l.unitCost };
  });
  return changed ? out : lines;
}

/** Tên dòng báo giá lấy từ sản phẩm (giống khi chọn từ danh mục) */
export const lineName = (p: Pick<Product, "name" | "vehicle">) => (p.vehicle ? `${p.name} · ${p.vehicle}` : p.name);

// ---------------- Kiểm tra ----------------

/**
 * Tổng số đêm nghỉ (khách sạn + du thuyền / tàu ngủ đêm, tính theo phòng/đêm) phải = số ngày − 1
 * (như ô "CHECK AGAIN" của sheet). Chưa có dòng khách sạn / du thuyền → không cảnh báo.
 */
export function hotelNightsWarning(lines: Pick<QuoteLine, "category" | "unit" | "times">[], days: number): string | null {
  const stays = lines.filter((l) => (l.category === "HOTEL" || l.category === "CRUISE") && l.unit === "ROOM_NIGHT");
  if (stays.length === 0) return null;
  const nights = stays.reduce((t, l) => t + (l.times || 0), 0);
  const want = Math.max(0, days - 1);
  const label = stays.some((l) => l.category === "CRUISE") ? "khách sạn + du thuyền" : "khách sạn";
  return nights === want ? null : `Tổng số đêm ${label} là ${nights}, tour ${days} ngày cần ${want} đêm — kiểm tra lại`;
}

/** Dòng lấy từ danh mục có giá vốn khác giá danh mục hiện tại (theo ngày + số khách) */
export function staleLines<L extends Pick<QuoteLine, "productId" | "unitCost">>(lines: L[], current: (l: L) => number | undefined): { line: L; catalog: number }[] {
  const out: { line: L; catalog: number }[] = [];
  for (const l of lines) {
    if (!l.productId) continue;
    const c = current(l);
    if (c !== undefined && c !== l.unitCost) out.push({ line: l, catalog: c });
  }
  return out;
}
