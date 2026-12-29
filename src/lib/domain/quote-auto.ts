import type { Product, ProductCategory, Region, Unit } from "./catalog";
import { serviceBaseName } from "./catalog-grid";
import { bedGuests, singleGuestsOf, type PayingQuote, type QuoteLine } from "./quote";

/**
 * Số lượng tự tính cho dòng báo giá từ danh mục — theo quy tắc của "Bảng tính giá template" (sheet):
 * - xe: loại xe + số xe theo số khách — bảng quy tắc cấu hình ở Thông số kinh doanh (`Settings.vehicleRules`),
 *   mặc định như sheet (≤3: 7 chỗ, ≤9: 16, ≤17: 29, ≤28: 35, ≤40: 45; 41–50: 2 xe 35; 51–89: 2 xe 45; ≥90: 3 xe 45);
 * - guide: 1 / 2 / 3 guide theo mốc 40 / 90 khách;
 * - tour ghép, vé, bữa, bảo hiểm, eVisa: theo số khách; phòng/đêm: theo đầu người, giá phòng ÷ 2 × số khách (`costRooms`), trẻ em trả giá trẻ em ngủ chung nên không tính; sales không nhập số phòng;
 * - nước: số khách × số ngày guide đi cả ngày như sheet (chưa có guide: số ngày tour); tips: số khách × số ngày có guide (đón/tiễn bay tính nửa ngày).
 * Đổi số khách / số ngày → dòng nào đang đúng bằng số tự tính cũ thì đổi theo, dòng đã sửa tay giữ nguyên.
 */
export interface AutoCtx {
  pax: number;
  /** Số khách cần nửa phòng (`bedGuests`: trẻ em ngủ chung không tính); trống = cả đoàn */
  beds?: number;
  /** Số phòng ghép đôi (`defaultRooms`), suy từ số khách */
  rooms: number;
  /** Số khách ở phòng đơn (nửa phòng còn lại do phụ thu trả) */
  singles?: number;
  /** Số ngày tour */
  days: number;
  /** Số ngày có guide (cho tips) */
  guideDays: number;
  /** Quy tắc chọn xe (Thông số kinh doanh); không có = mặc định như sheet */
  vehicles?: VehicleRule[];
}

/** 1 dòng quy tắc chọn xe: đoàn đến `maxPax` khách (null = từ mức trước trở lên) đi `count` xe `seats` chỗ */
export interface VehicleRule {
  maxPax: number | null;
  seats: number;
  count: number;
}

export const DEFAULT_VEHICLE_RULES: VehicleRule[] = [
  { maxPax: 3, seats: 7, count: 1 },
  { maxPax: 9, seats: 16, count: 1 },
  { maxPax: 17, seats: 29, count: 1 },
  { maxPax: 28, seats: 35, count: 1 },
  { maxPax: 40, seats: 45, count: 1 },
  { maxPax: 50, seats: 35, count: 2 },
  { maxPax: 89, seats: 45, count: 2 },
  { maxPax: null, seats: 45, count: 3 },
];

/** Chuẩn hoá bảng quy tắc: bỏ dòng sai, sắp theo số khách, dòng "trở lên" (null) cuối cùng; rỗng → mặc định */
export function normVehicleRules(rules: VehicleRule[] | undefined | null): VehicleRule[] {
  const ok = (rules ?? []).filter((r) => r && r.seats >= 1 && r.count >= 1 && (r.maxPax === null || r.maxPax >= 1));
  if (ok.length === 0) return DEFAULT_VEHICLE_RULES;
  const capped = ok.filter((r) => r.maxPax !== null).sort((a, b) => a.maxPax! - b.maxPax!);
  const open = ok.find((r) => r.maxPax === null);
  const seen = new Set<number>();
  const uniq = capped.filter((r) => (seen.has(r.maxPax!) ? false : (seen.add(r.maxPax!), true)));
  return open ? [...uniq, open] : uniq;
}

/** Lỗi khi lưu bảng quy tắc chọn xe (null = hợp lệ) */
export function vehicleRulesError(rules: VehicleRule[]): string | null {
  if (rules.length === 0) return "Cần ít nhất 1 dòng";
  for (const r of rules) {
    if (!Number.isInteger(r.seats) || r.seats < 1 || r.seats > 100) return "Loại xe phải từ 1 đến 100 chỗ";
    if (!Number.isInteger(r.count) || r.count < 1 || r.count > 20) return "Số xe phải từ 1 đến 20";
    if (r.maxPax !== null && (!Number.isInteger(r.maxPax) || r.maxPax < 1)) return "Số khách phải là số nguyên dương";
  }
  if (rules.filter((r) => r.maxPax === null).length > 1) return "Chỉ được 1 dòng “trở lên”";
  const caps = rules.filter((r) => r.maxPax !== null).map((r) => r.maxPax!);
  if (new Set(caps).size !== caps.length) return "Trùng mốc số khách";
  return null;
}

export function vehicleFor(pax: number, rules?: VehicleRule[]): { seats: number; count: number } {
  const n = Math.max(1, pax);
  const rs = normVehicleRules(rules);
  const r = rs.find((x) => x.maxPax === null || n <= x.maxPax) ?? rs[rs.length - 1];
  return { seats: r.seats, count: r.count };
}

/**
 * Số khách tối đa 1 xe `seats` chỗ chở được theo bảng quy tắc (mốc lớn nhất của các dòng 1 xe có số chỗ ≤ `seats`),
 * vd. mặc định 29 chỗ → 17 khách. Không có dòng nào → bằng số chỗ.
 */
export function capacityOf(seats: number, rules?: VehicleRule[]): number {
  const caps = normVehicleRules(rules).filter((r) => r.count === 1 && r.maxPax !== null && r.seats <= seats).map((r) => r.maxPax!);
  return caps.length ? Math.max(...caps) : Math.max(1, seats);
}

/**
 * Số xe cho dòng xe theo xe/chuyến: theo quy tắc; dòng đang dùng xe nhỏ hơn xe gợi ý (danh mục không có loại đó,
 * vd. xe local Sapa chỉ đến 29 chỗ) → đủ số xe để chở hết khách (ceil(khách / sức chở của xe đó)).
 */
export function vehicleCount(pax: number, seatsOfLine: number | null, rules?: VehicleRule[]): number {
  const v = vehicleFor(pax, rules);
  if (seatsOfLine === null || seatsOfLine >= v.seats) return v.count;
  return Math.max(v.count, Math.ceil(Math.max(1, pax) / capacityOf(seatsOfLine, rules)));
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

/** Số ngày có guide (tips): ngày có 2 dịch vụ guide vẫn là 1 ngày */
export function guideDays(lines: (Pick<QuoteLine, "category" | "name" | "times"> & { dayNo?: number | null })[]): number {
  const byDay = new Map<number, number>();
  let loose = 0;
  for (const l of lines) {
    if (l.category !== "GUIDE") continue;
    const w = guideDayWeight(l.name);
    // Dòng ghi "từ ngày 2, × 3" = ngày 2, 3, 4
    if (l.dayNo) for (let left = l.times || 0, d = l.dayNo; left > 0; left--, d++) byDay.set(d, Math.max(byDay.get(d) ?? 0, Math.min(1, left) * w));
    else loose += (l.times || 0) * w;
  }
  return [...byDay.values()].reduce((t, w) => t + w, loose);
}

export function autoCtx(q: PayingQuote & { singleGuests?: number }, days: number, lines: Parameters<typeof guideDays>[0], vehicles?: VehicleRule[]): AutoCtx {
  return { pax: Math.max(1, q.adults + q.children), beds: bedGuests(q), rooms: defaultRooms(q), singles: singleGuestsOf(q) || undefined, days: Math.max(1, days), guideDays: guideDays(lines), vehicles };
}

/**
 * Số phòng để tính giá vốn. Đoàn lẻ ở phòng đôi (3 khách / 2 phòng) → 1,5 phòng như sheet: giá / khách là giá ở ghép đôi,
 * nửa phòng còn lại thu của khách ở một mình bằng phụ thu phòng đơn. Đi 1 khách, hoặc nhiều trẻ ngủ chung phải thêm phòng (tối đa 3 người / phòng) → đủ phòng.
 * Thêm phòng vì trẻ mà có khách ở phòng đơn (`singles`): trừ nửa phòng / khách đó, không tính trùng với phụ thu.
 */
export function costRooms(pax: number, rooms: number, singles = 0): number {
  const r = Math.max(1, rooms);
  if (singles > 0 && pax > 1 && r !== Math.ceil(pax / 2)) return Math.max(0.5, r - singles / 2);
  return pax > 1 && pax % 2 === 1 && r === Math.ceil(pax / 2) ? pax / 2 : r;
}

/** Số phòng ghép đôi: 2 khách / phòng, trẻ em ngủ chung nhưng mỗi phòng tối đa 3 người */
export const defaultRooms = (q: PayingQuote): number => Math.max(1, Math.ceil(bedGuests(q) / 2), Math.ceil((q.adults + q.children) / 3));

/** Số cabin đôi để tính giá vốn: như khách sạn (nửa cabin khi đoàn lẻ), ít nhất 1 cabin / 2 khách cần giường vì cabin không ở 3–4 người như phòng gia đình */
export const costCabins = (pax: number, rooms: number, singles = 0): number => costRooms(pax, Math.max(rooms, Math.ceil(pax / 2)), singles);

/** Dòng tính tiền theo phòng / cabin đôi: khách sạn, tàu giá phòng/đêm, tàu giá 1 cabin / 2 khách */
export const byGuest = (l: Pick<QuoteLine, "category" | "unit" | "perPax">) =>
  (l.unit === "ROOM_NIGHT" && (l.category === "HOTEL" || l.category === "CRUISE")) || (l.category === "CRUISE" && l.perPax === 2);

/**
 * Số khách ứng với 1 đơn vị số lượng, để màn báo giá hiện và nhập theo đầu người như sheet: phòng / cabin đôi = 2 khách
 * (DB vẫn lưu số phòng, 3 khách = 1,5). Đi 1 khách trả đủ phòng nên 1 phòng = 1 khách. Loại khác = 1.
 */
export const guestsPerUnit = (l: Pick<QuoteLine, "category" | "unit" | "perPax">, c: Pick<AutoCtx, "pax" | "beds">): number => (byGuest(l) && (c.beds ?? c.pax) > 1 ? 2 : 1);

/** Đơn vị của dòng tự nhập: phòng / đêm; vé máy bay, tour ghép, tour nước ngoài theo khách (đổi số khách / cỡ nhóm thì tính lại); còn lại 1 lần */
export function manualUnit(category: ProductCategory): Unit {
  if (category === "HOTEL" || category === "CRUISE") return "ROOM_NIGHT";
  return category === "FLIGHT" || category === "JOIN_TOUR" || category === "OVERSEAS_TOUR" ? "PAX" : "ITEM";
}

/** Số lượng (và số lần, nếu có quy tắc) tự tính cho 1 dòng */
export function autoQty(l: Pick<QuoteLine, "category" | "unit" | "perPax"> & { name?: string }, c: AutoCtx): { quantity: number; times?: number } {
  // "1 đơn vị / N khách": số lượng theo số khách, số lần vẫn theo quy tắc của nhóm (nước, tips)
  if (l.perPax && l.perPax >= 1) {
    const base = l.category === "WATER" || l.category === "TIPS" ? autoQty({ ...l, perPax: null }, c).times : undefined;
    if (l.category === "CRUISE" && l.perPax === 2) return { quantity: costCabins(c.beds ?? c.pax, c.rooms, c.singles) };
    return { quantity: Math.ceil(c.pax / l.perPax), times: base };
  }
  switch (l.category) {
    case "TRANSPORT":
      // Xe riêng: số xe theo quy tắc; vé xe giường nằm / tàu… tính theo khách → số khách
      return { quantity: l.unit === "VEHICLE_TRIP" ? vehicleCount(c.pax, l.name ? seatsInName(l.name) : null, c.vehicles) : l.unit === "PAX" || l.unit === "TICKET" ? c.pax : 1 };
    case "GUIDE":
      return { quantity: guideCount(c.pax) };
    case "WATER":
      return { quantity: c.pax, times: Math.floor(c.guideDays) || c.days };
    case "TIPS":
      return { quantity: c.pax, times: c.guideDays > 0 ? c.guideDays : c.days };
  }
  if (l.unit === "PAX" || l.unit === "TICKET" || l.unit === "MEAL") return { quantity: c.pax };
  if (l.unit === "ROOM_NIGHT") return { quantity: costRooms(c.beds ?? c.pax, c.rooms, c.singles) };
  return { quantity: 1 };
}

/** Áp lại số tự tính khi ngữ cảnh đổi. Trả về chính mảng cũ nếu không có gì đổi. */
export function syncAuto<L extends Pick<QuoteLine, "category" | "unit" | "quantity" | "times" | "perPax"> & { name?: string; dayNo?: number | null }>(lines: L[], before: AutoCtx, after: AutoCtx): L[] {
  let changed = false;
  const out = lines.map((l) => {
    const a0 = autoQty(l, before);
    const a1 = autoQty(l, after);
    const quantity = l.quantity === a0.quantity ? a1.quantity : l.quantity;
    // Nước, tips: số ngày chỉ đi theo tour ở dòng Cả tour; dòng gắn 1 ngày luôn tính 1 ngày
    const times = !l.dayNo && a0.times !== undefined && a1.times !== undefined && l.times === a0.times ? a1.times : l.times;
    if (quantity === l.quantity && times === l.times) return l;
    changed = true;
    return { ...l, quantity, times };
  });
  return changed ? out : lines;
}

// ---------------- Gộp hạng phòng theo khách sạn, loại xe theo tuyến ----------------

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
/** Số chỗ của lựa chọn xe: cột vehicle_seats (D22), không có thì đoán từ nhãn "N chỗ" */
const optionSeats = (o: ProductOption) => o.product.vehicleSeats ?? seatsOf(o.label);

/** Dịch vụ có loại xe (tuyến × số chỗ) — loại xe tự chọn theo số khách, không phải "lựa chọn" */
const hasVehicle = (p: Product) => p.category === "TRANSPORT" && (p.unit === "VEHICLE_TRIP" || !!(p.transportRouteId || p.vehicleTypeId || p.vehicleSeats || p.vehicle));
const isRoom = (p: Product) => p.category === "HOTEL" || p.category === "CRUISE";

/**
 * Danh mục 2 cấp (CATALOG.md): mỗi sản phẩm là một dịch vụ. Chỉ gộp hai chỗ để chọn cho gọn:
 * - khách sạn / tàu: gộp theo NCC, mỗi lựa chọn là 1 hạng phòng / cabin;
 * - xe: gộp theo tuyến, mỗi lựa chọn là 1 loại xe (xếp theo số chỗ).
 * Loại khác: mỗi dịch vụ 1 nhóm, không có lựa chọn.
 */
export function groupProducts(products: Product[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();
  const baseOf = (p: Product) => {
    const i = p.name.indexOf(OPTION_SEP);
    return i > 0 ? p.name.slice(0, i) : p.name;
  };
  const nameKey = (p: Product) => `${p.category}|${p.region ?? ""}|${fold(baseOf(p)).replace(/\s+/g, " ").trim()}`;
  // Sản phẩm chưa có mã dịch vụ nhưng trùng tên với nhóm đã có mã → vào nhóm đó
  const codeByName = new Map<string, string>();
  for (const p of products) if (p.active && p.serviceCode?.trim() && !codeByName.has(nameKey(p))) codeByName.set(nameKey(p), p.serviceCode.trim().toUpperCase());
  for (const p of products) {
    if (!p.active) continue;
    if (!hasVehicle(p) && !isRoom(p)) {
      map.set(p.id, { key: p.id, category: p.category, region: p.region, name: serviceName(p), options: [{ product: p, label: "" }] });
      continue;
    }
    const i = p.name.indexOf(OPTION_SEP);
    const suffix = i > 0 ? p.name.slice(i + OPTION_SEP.length) : "";
    const label = p.optionLabel?.trim() ? [p.optionLabel.trim(), p.vehicle && !p.optionLabel.includes(p.vehicle) ? p.vehicle : ""].filter(Boolean).join(" · ") : [suffix, p.vehicle ?? ""].filter(Boolean).join(" · ");
    const svc = p.serviceCode?.trim().toUpperCase() || codeByName.get(nameKey(p));
    const key = isRoom(p) && p.supplierId ? `${p.category}|ncc:${p.supplierId}` : svc ? `${p.category}|svc:${svc}` : nameKey(p);
    const g = map.get(key) ?? { key, category: p.category, region: p.region, name: isRoom(p) ? serviceBaseName(p.name, p.optionLabel).split(OPTION_SEP)[0] : baseOf(p), options: [] };
    g.options.push({ product: p, label });
    map.set(key, g);
  }
  for (const g of map.values()) {
    g.options.sort((a, b) => {
      const sa = optionSeats(a);
      const sb = optionSeats(b);
      if (sa !== null && sb !== null) return sa - sb;
      if (sa !== null) return -1;
      if (sb !== null) return 1;
      return 0;
    });
  }
  return [...map.values()];
}

/**
 * Lựa chọn xe gợi ý theo số khách (khớp "N chỗ"). Danh mục không có đúng loại đó → xe nhỏ nhất lớn hơn,
 * không có thì xe lớn nhất (số xe tự tăng cho đủ chỗ — `vehicleCount`). Không có lựa chọn "N chỗ" nào → undefined.
 */
export function suggestedOption(g: ProductGroup, pax: number, rules?: VehicleRule[]): ProductOption | undefined {
  if (g.category !== "TRANSPORT") return undefined;
  const seats = vehicleFor(pax, rules).seats;
  const sized = g.options.map((o) => ({ o, s: optionSeats(o) })).filter((x): x is { o: ProductOption; s: number } => x.s !== null);
  if (!sized.length) return undefined;
  const exact = sized.find((x) => x.s === seats);
  if (exact) return exact.o;
  const bigger = sized.filter((x) => x.s > seats).sort((a, b) => a.s - b.s)[0];
  // Không có xe đủ lớn: xe chở được nhiều nhất, bằng nhau thì xe nhỏ hơn (18 chỗ chở như 16 chỗ theo quy tắc)
  return (bigger ?? sized.sort((a, b) => capacityOf(b.s, rules) - capacityOf(a.s, rules) || a.s - b.s)[0]).o;
}

const VARIANT_SEP = " · ";
/**
 * Bảng tính giá: các dịch vụ cùng tên, khác loại ("Tour ghép tàu Hạ Long · Symphony", "… · Cozy") gom thành 1 dòng có ô chọn loại như sheet.
 * Chỉ là cách hiện — danh mục vẫn mỗi loại 1 dịch vụ. Tên chung = phần trước " · " đầu tiên; xe theo tuyến, khách sạn, tàu ngủ đêm giữ nguyên.
 */
export function variantGroups(groups: ProductGroup[]): ProductGroup[] {
  const baseOf = (g: ProductGroup) => {
    const p = g.options.length === 1 ? g.options[0].product : undefined;
    const i = p && !isRoom(p) && !hasVehicle(p) ? p.name.indexOf(VARIANT_SEP) : -1;
    return i > 0 ? p!.name.slice(0, i).trim() : undefined;
  };
  const keyOf = (g: ProductGroup) => { const b = baseOf(g); return b && `var:${g.category}|${g.region ?? ""}|${fold(b).replace(/\s+/g, " ")}`; };
  const by = new Map<string, ProductGroup[]>();
  for (const g of groups) { const k = keyOf(g); if (k) by.set(k, [...(by.get(k) ?? []), g]); }
  const seen = new Set<string>();
  return groups.flatMap((g) => {
    const k = keyOf(g), all = k ? by.get(k)! : [];
    if (!k || all.length < 2) return [g];
    if (seen.has(k)) return [];
    seen.add(k);
    const name = baseOf(g)!;
    return [{ ...g, key: k, name, options: all.map((x) => ({ product: x.options[0].product, label: x.options[0].product.name.slice(name.length).replace(/^\s*·\s*/, "") })) }];
  });
}
/** Dòng gom nhiều loại (`variantGroups`): phải chọn loại, không tự lấy loại đầu */
export const isVariantGroup = (g: Pick<ProductGroup, "key" | "options">): boolean => g.key.startsWith("var:") && g.options.length > 1;

/** Lựa chọn mặc định khi tick: xe theo số khách, còn lại lấy lựa chọn đầu */
export const defaultOption = (g: ProductGroup, pax: number, rules?: VehicleRule[]): ProductOption => suggestedOption(g, pax, rules) ?? g.options[0];

/**
 * Đổi số khách: dòng xe đang dùng đúng loại xe gợi ý cũ → chuyển sang loại xe gợi ý mới (cùng dịch vụ).
 * `price` trả giá vốn của xe mới cho dòng đó (theo ngày + số khách mới); xe mới chưa có giá → 0 để màn báo thiếu giá,
 * không giữ giá xe nhỏ. `base` = giá danh mục của xe đang dùng: dòng sales đã cộng / bớt (dịp lễ, mặc cả) giữ tỉ lệ đó ở xe mới.
 * Trả về chính mảng cũ nếu không đổi.
 */
export function swapVehicles<L extends Pick<QuoteLine, "productId" | "category" | "name" | "unitCost" | "costManual">>(
  lines: L[],
  groupOf: (productId: string) => ProductGroup | undefined,
  paxBefore: number,
  paxAfter: number,
  price: (l: L, p: Product) => number | undefined,
  rules?: VehicleRule[],
  base?: (l: L) => number | undefined,
): L[] {
  if (vehicleFor(paxBefore, rules).seats === vehicleFor(paxAfter, rules).seats) return lines;
  let changed = false;
  const out = lines.map((l) => {
    if (l.category !== "TRANSPORT" || !l.productId) return l;
    const g = groupOf(l.productId);
    if (!g) return l;
    const was = suggestedOption(g, paxBefore, rules);
    const next = suggestedOption(g, paxAfter, rules);
    if (!was || !next || was.product.id !== l.productId || next.product.id === l.productId) return l;
    changed = true;
    const name = lineName(next.product);
    // Số xe đang đúng số tự tính cho loại cũ → tính lại cho loại mới
    const q = (l as { quantity?: number }).quantity;
    // (trước hoặc sau syncAuto: số tự tính của xe cũ theo số khách cũ / mới)
    const old = seatsInName(l.name);
    const auto = q === vehicleCount(paxBefore, old, rules) || q === vehicleCount(paxAfter, old, rules);
    const quantity = auto ? vehicleCount(paxAfter, seatsInName(name), rules) : q;
    const cost = price(l, next.product) ?? 0, before = l.costManual ? base?.(l) : undefined;
    const unitCost = before ? Math.round((cost * l.unitCost) / before) : cost;
    return { ...l, productId: next.product.id, name, unitCost, costManual: unitCost !== cost || undefined, ...(q === undefined ? {} : { quantity }) };
  });
  return changed ? out : lines;
}

/** Tên dịch vụ để hiện: "Tour — lựa chọn cũ" → "Tour · lựa chọn cũ", kèm loại xe nếu tên chưa có */
export function serviceName(p: Pick<Product, "name" | "vehicle" | "optionLabel">): string {
  const extra = [p.optionLabel, p.vehicle].filter((x): x is string => !!x && !p.name.includes(x));
  return [p.name.replace(OPTION_SEP, " · "), ...new Set(extra)].join(" · ");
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

/** Số chỗ của xe đọc từ tên dòng / loại xe ("… · 16 chỗ"); không đọc được → null */
export function seatsInName(name: string): number | null {
  const m = /(\d+)\s*chỗ/i.exec(name);
  return m ? Number(m[1]) : null;
}

/**
 * Dòng xe (theo xe/chuyến) có tổng số chỗ (số chỗ × số xe) nhỏ hơn xe gợi ý theo quy tắc cho số khách —
 * thường do danh mục chưa có loại xe gợi ý nên dòng vẫn giữ xe nhỏ. Chỉ cảnh báo, không tự đổi.
 */
export function vehicleWarnings<L extends Pick<QuoteLine, "category" | "unit" | "name" | "quantity">>(lines: L[], pax: number, rules?: VehicleRule[]): { line: L; text: string }[] {
  const want = vehicleFor(pax, rules);
  const wantSeats = want.seats * want.count;
  const fmt = (count: number, seats: number) => `${count > 1 ? `${count} xe ` : ""}${seats} chỗ`;
  const out: { line: L; text: string }[] = [];
  for (const l of lines) {
    if (l.category !== "TRANSPORT" || l.unit !== "VEHICLE_TRIP") continue;
    const seats = seatsInName(l.name);
    const count = l.quantity || 0;
    if (seats === null || count <= 0 || seats * count >= wantSeats) continue;
    out.push({ line: l, text: `${pax} khách đang chọn ${fmt(count, seats)}, quy tắc gợi ý ${fmt(want.count, want.seats)}` });
  }
  return out;
}

/** 1 đơn vị giá dùng cho mấy khách; trống và 1 đều là theo khách */
const paxPerUnit = (x: { perPax?: number | null }) => (x.perPax && x.perPax > 1 ? x.perPax : 1);

/**
 * Đổi dịch vụ của dòng: đơn vị (cabin / khách / chiếc) luôn theo dịch vụ MỚI — đổi tàu qua lại từng giữ đơn vị của tàu cũ.
 * Khác đơn vị → số lượng tính lại; cùng đơn vị → giữ số đang ghi (xe đang tự tính thì tính lại theo loại xe mới).
 */
export function swapUnits(l: Pick<QuoteLine, "category" | "unit" | "quantity" | "perPax" | "name">, p: Product, c: AutoCtx): { perPax: number | null; quantity: number } {
  const perPax = p.perPax ?? null;
  const same = paxPerUnit(l) === paxPerUnit(p) && l.unit === p.unit && !(p.category === "TRANSPORT" && l.quantity === autoQty(l, c).quantity);
  return { perPax, quantity: same ? l.quantity : autoQty({ ...p, name: lineName(p), perPax }, c).quantity };
}

/**
 * Dòng du thuyền đang tính khác đơn vị giá của danh mục (soạn trước khi chọn đơn vị, hoặc danh mục vừa đổi cabin ↔ khách) → `perPax` cần áp (null = theo khách).
 * undefined = đã đúng, danh mục chưa rõ đơn vị, hoặc số lượng người dùng tự sửa.
 */
export function cabinPerPaxFor(l: Pick<QuoteLine, "category" | "unit" | "quantity" | "perPax">, p: Pick<Product, "category" | "unit" | "perPax" | "perPaxUnclear"> | undefined, c: AutoCtx): number | null | undefined {
  if (!p || p.perPaxUnclear || l.category !== "CRUISE" || p.category !== "CRUISE" || l.unit !== "PAX" || p.unit !== "PAX") return undefined;
  return paxPerUnit(l) !== paxPerUnit(p) && l.quantity === autoQty(l, c).quantity ? p.perPax ?? null : undefined;
}

// ---------------- Xe tính theo km ----------------

/**
 * Giá vốn danh mục của xe tính theo km (sản phẩm có số km định mức, giá = km × đơn giá/km như sheet):
 * dòng ghi số km khác (đi thêm ngày "+200 km", chạy đêm +30 km…) → giá × km của dòng / km định mức.
 */
export function kmCost(cost: number | undefined, productKm: number | null | undefined, lineKm: number | null | undefined): number | undefined {
  if (cost === undefined || !productKm || !lineKm || lineKm === productKm) return cost;
  return Math.round((cost * lineKm) / productKm);
}

/** Đổi số km của dòng: giá vốn đổi theo tỉ lệ (giữ đơn giá / km, kể cả giá đã sửa tay) */
export function withKm(l: Pick<QuoteLine, "unitCost"> & { km?: number | null }, km: number, baseKm?: number | null): { km: number; unitCost: number } {
  const old = l.km || baseKm || 0;
  return { km, unitCost: old > 0 ? Math.round((l.unitCost * km) / old) : l.unitCost };
}
