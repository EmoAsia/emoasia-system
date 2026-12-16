/**
 * Tự gán ngày cho 1 dịch vụ theo chương trình (Overnight + Destinations của từng ngày) — bảng tick gọn.
 * Dòng có ngày đúng bằng kết quả ở đây = "tự gán" (tự đổi theo khi chương trình đổi); khác = "sửa tay".
 */
import type { ProductCategory, Unit } from "./catalog";
import { gridRows, isNightly, rowKeyOf, setRowDays, type GridLine } from "./tick-grid";

export interface AutoDay {
  dayNo: number;
  /** Overnight */
  cityId?: string;
  /** Destinations */
  destCityIds?: string[];
  title?: string;
  route?: string;
}
export interface AutoProduct {
  category: ProductCategory;
  unit: Unit;
  name: string;
  cityIds?: string[];
}
export interface AutoDays {
  /** Ngày (với khách sạn / du thuyền: đêm) — rỗng khi `whole` */
  days: number[];
  /** Cả tour (1 dòng không gắn ngày) */
  whole: boolean;
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
const isNightlyP = (p: Pick<AutoProduct, "category" | "unit">) => p.unit === "ROOM_NIGHT" && (p.category === "HOTEL" || p.category === "CRUISE");

/** Thành phố của 1 ngày: Destinations + Overnight */
export const citiesOfDay = (d?: AutoDay) => (d ? [...(d.destCityIds ?? []), ...(d.cityId ? [d.cityId] : [])] : []);

/** Từ khoá nhận ra đón / tiễn sân bay trong tên dịch vụ */
const PICKUP = /\b(don|pick ?up|arrival)\b/;
const DROPOFF = /\b(tien|drop ?off|departure|see ?off)\b/;
const AIRPORT = /(san bay|airport|\bsb\b)/;

export function autoDaysFor(p: AutoProduct, days: AutoDay[]): AutoDays {
  const n = days.length;
  if (!n) return { days: [], whole: true };
  const pc = p.cityIds ?? [];
  const inCity = (d: AutoDay) => pc.length > 0 && citiesOfDay(d).some((c) => pc.includes(c));
  const name = fold(p.name);

  // Khách sạn / du thuyền ngủ đêm: các đêm nghỉ ở thành phố của dịch vụ
  if (isNightlyP(p)) {
    const nights = days.filter((d) => d.dayNo < n && d.cityId && pc.includes(d.cityId)).map((d) => d.dayNo);
    return { days: nights, whole: false };
  }

  // Đón / tiễn sân bay: ngày đầu / ngày cuối
  if (p.category === "TRANSPORT" && AIRPORT.test(name)) {
    const pick = PICKUP.test(name), drop = DROPOFF.test(name);
    if (pick && drop) return { days: n > 1 ? [1, n] : [1], whole: false };
    if (pick) return { days: [1], whole: false };
    if (drop) return { days: [n], whole: false };
  }

  const perDay = p.category === "GUIDE" || (p.category === "TRANSPORT" && p.unit === "DAY");

  // Không gắn thành phố
  if (!pc.length) {
    // Guide / xe theo ngày: mọi ngày (gán lại được từng ngày)
    if (perDay) return { days: days.map((d) => d.dayNo), whole: false };
    // Theo khách / ngày (nước, tips) hoặc 1 lần (visa, bảo hiểm, phụ thu): cả tour
    return { days: [], whole: true };
  }

  const cityDays = days.filter(inCity).map((d) => d.dayNo);
  if (!cityDays.length) return { days: [], whole: false };

  // Xe liên tỉnh "A – B" (thành phố của dịch vụ có ≥ 2): ngày chuyển chặng — hôm trước ở 1 thành phố của dịch vụ, hôm nay nghỉ đêm ở thành phố khác của dịch vụ
  if (p.category === "TRANSPORT" && pc.length >= 2) {
    const move = days.find((d) => {
      const prev = days.find((x) => x.dayNo === d.dayNo - 1);
      return !!prev && !!d.cityId && pc.includes(d.cityId) && citiesOfDay(prev).some((c) => pc.includes(c) && c !== d.cityId);
    });
    if (move) return { days: [move.dayNo], whole: false };
  }

  // Guide / xe theo ngày: mọi ngày ở thành phố đó
  if (perDay) return { days: cityDays, whole: false };

  // Tour, vé, bữa ăn, xe 1 chuyến…: ngày lộ trình / tiêu đề có nhắc tên dịch vụ, không thì ngày đầu ở thành phố đó
  const words = name.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const hit = cityDays.find((dn) => {
    const d = days.find((x) => x.dayNo === dn);
    const text = fold(`${d?.title ?? ""} ${d?.route ?? ""}`);
    return words.length > 0 && words.some((w) => text.includes(w));
  });
  return { days: [hit ?? cityDays[0]], whole: false };
}

/** So ngày của 1 dòng với kết quả tự gán */
export const sameAutoDays = (cur: AutoDays, auto: AutoDays) =>
  cur.whole === auto.whole && cur.days.length === auto.days.length && [...cur.days].sort((a, b) => a - b).every((d, i) => d === [...auto.days].sort((a, b) => a - b)[i]);

/**
 * Chương trình đổi (Overnight / Destinations, cùng số ngày): hàng đang đúng ngày tự gán theo chương trình cũ → chuyển sang ngày tự gán mới.
 * Hàng sửa tay giữ nguyên. Trả về chính mảng cũ nếu không có gì đổi.
 */
export function syncAutoDays<L extends GridLine>(
  lines: L[],
  before: AutoDay[],
  after: AutoDay[],
  productOf: (id: string) => AutoProduct | undefined,
  make: (base: L, dayNo: number | null, times?: number) => L,
): L[] {
  const n = after.length;
  let changed = false;
  const out: L[] = [];
  const done = new Set<string>();
  const rows = new Map(gridRows(lines, n).map((r) => [r.key, r]));
  for (const l of lines) {
    const r = rows.get(rowKeyOf(l));
    if (!r || done.has(r.key)) continue;
    done.add(r.key);
    const p = l.productId ? productOf(l.productId) : undefined;
    const full = p ? autoDaysFor(p, before) : undefined;
    // Bớt ngày: ngày / đêm ngoài tour đã bị bỏ trước khi so → so với phần còn trong tour
    const lim = isNightly(l) ? n - 1 : n;
    const a0 = full && !full.whole && before.length > n ? { ...full, days: full.days.filter((d) => d <= lim) } : full;
    const a1 = p ? autoDaysFor(p, after) : undefined;
    if (!a0 || !a1 || !sameAutoDays({ days: r.days, whole: r.whole }, a0) || sameAutoDays(a0, a1) || (!a1.whole && !a1.days.length)) {
      out.push(...r.lines);
      continue;
    }
    changed = true;
    out.push(...setRowDays(r, a1.days, a1.whole, (dayNo, times) => make(r.lines[0], dayNo, times)));
  }
  return changed ? out : lines;
}

/**
 * Đổi số ngày của chương trình (thêm / bớt ở cuối):
 * - bớt: xoá ngày cuối + dịch vụ gắn các ngày đó; khách sạn / du thuyền liền đêm cắt bớt đêm cho vừa tour;
 * - ngày cuối mới không có Overnight (thành phố chuyển sang Destinations);
 * - thêm: ngày cuối cũ lấy lại Overnight từ thành phố cuối trong Destinations của nó.
 * Dòng đang "tự gán" tự tính lại ngày ở `syncAutoDays` (chạy khi chương trình đổi).
 */
export function resizeProgram<D extends AutoDay & { overnight?: string }, L extends GridLine>(
  days: D[],
  lines: L[],
  n: number,
  max = 60,
): { days: D[]; lines: L[]; removedDays: number; removedLines: number; trimmed: number } {
  const target = Math.min(max, Math.max(1, Math.round(n) || 1));
  const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
  if (target === sorted.length) return { days: sorted, lines, removedDays: 0, removedLines: 0, trimmed: 0 };
  let out: D[];
  if (target > sorted.length) {
    out = [...sorted, ...Array.from({ length: target - sorted.length }, (_, k) => ({ dayNo: sorted.length + k + 1 }) as D)];
    // Ngày cuối cũ: không còn là ngày cuối → lấy lại Overnight
    const i = sorted.length - 1;
    const old = out[i];
    if (old && !old.cityId && old.destCityIds?.length) {
      const c = old.destCityIds[old.destCityIds.length - 1];
      out[i] = { ...old, cityId: c, destCityIds: old.destCityIds.filter((x) => x !== c) };
    }
  } else {
    out = sorted.slice(0, target);
  }
  // Ngày cuối mới: không Overnight
  const last = out[out.length - 1];
  if (last?.cityId) out[out.length - 1] = { ...last, cityId: undefined, overnight: undefined, destCityIds: [...new Set([...(last.destCityIds ?? []), last.cityId])] };
  // Dịch vụ: bỏ ngày ngoài tour; đêm (khách sạn / du thuyền) phải < ngày cuối
  const kept: L[] = [];
  let trimmed = 0;
  for (const l of lines) {
    if (!l.dayNo) { kept.push(l); continue; }
    if (l.dayNo > target) continue;
    if (isNightly(l)) {
      const room = target - l.dayNo;
      if (room <= 0) { if (target > 1) continue; kept.push(l); continue; }
      const t = Math.max(1, Math.round(l.times || 1));
      if (t > room) trimmed++;
      kept.push(t > room ? { ...l, times: room } : l);
      continue;
    }
    kept.push(l);
  }
  return { days: out, lines: kept, removedDays: Math.max(0, sorted.length - target), removedLines: lines.length - kept.length, trimmed };
}
