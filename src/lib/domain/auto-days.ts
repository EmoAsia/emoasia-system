/**
 * Tự gán ngày cho 1 dịch vụ theo chương trình (Overnight + Destinations của từng ngày) — bảng tick gọn.
 * Dòng có ngày đúng bằng kết quả ở đây = "tự gán" (tự đổi theo khi chương trình đổi); khác = "sửa tay".
 */
import type { Product, ProductCategory, Unit } from "./catalog";
import { cityNorm, cityTerms, matchCities, type City } from "./city";
import { guideDayWeight } from "./quote-auto";
import { coverage, gridRows, isNightly, lineDays, mealSet, rowKeyOf, runs, setRowDays, sleepNights, wholeKind, type GridLine } from "./tick-grid";

/** Khoản không phụ thuộc nơi ở dù danh mục có ghi miền (nước, tips, eVisa…) */
const ANYWHERE: ReadonlySet<ProductCategory> = new Set(["WATER", "TIPS", "INSURANCE", "EVISA", "SURCHARGE", "FLIGHT"]);

export interface AutoDay {
  dayNo: number;
  /** Overnight */
  cityId?: string;
  /** Destinations */
  destCityIds?: string[];
  title?: string;
  meals?: string;
}
export interface AutoProduct {
  category: ProductCategory;
  unit: Unit;
  name: string;
  cityIds?: string[];
  /** Các thành phố cùng miền với dịch vụ (guide miền Bắc, xe sân bay Nội Bài); trống = không rõ miền */
  areaIds?: string[];
  /** Tên + địa danh của các thành phố đó, để nhận ra trong tiêu đề ngày ("Ninh Binh day trip" ngủ Hà Nội) */
  terms?: string[];
  /** Chữ trong tên thành phố: không phân biệt được 2 ngày cùng ở Sapa */
  nameWords?: string[];
}

/** Dịch vụ danh mục + miền của nó, dùng cho mọi quy tắc tự gán / cảnh báo sai nơi ở file này */
export function autoProduct(p: Pick<Product, "category" | "unit" | "name" | "cityIds" | "region">, cities: (Pick<City, "id" | "region"> & Partial<Pick<City, "nameEn" | "nameVi" | "aliases" | "active">>)[]): AutoProduct {
  const region = p.region ?? cities.find((c) => p.cityIds?.includes(c.id))?.region;
  const named = cities.filter((c): c is City => !!c.nameEn && !!c.nameVi && !!c.aliases);
  // Danh mục chưa gắn thành phố (vé, tour ghép, bữa ăn): suy từ tên, trong miền của dịch vụ ("Vé Hoa Lư" → Ninh Bình)
  const cityIds = p.cityIds?.length || !p.region || ANYWHERE.has(p.category) ? p.cityIds : matchCities(p.name, named.filter((c) => c.region === p.region));
  const own = named.filter((c) => cityIds?.includes(c.id));
  return { category: p.category, unit: p.unit, name: p.name, cityIds, terms: own.flatMap(cityTerms), nameWords: own.flatMap((c) => [...cityNorm(c.nameEn).split(" "), ...cityNorm(c.nameVi).split(" "), cityNorm(c.nameVi).replace(/ /g, "")]), areaIds: region ? cities.filter((c) => c.region === region).map((c) => c.id) : undefined };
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

/**
 * Các chặng ở miền của dịch vụ: chuỗi đêm liền nhau nghỉ trong miền (đêm chưa chọn nơi nghỉ coi như chưa rời chỗ cũ).
 * Theo miền chứ không theo thành phố: Hà Nội – Hạ Long – Hà Nội đi đường bộ, không ra sân bay giữa tour. [] = không rõ / không tới miền đó.
 */
function areaStays(p: AutoProduct, days: AutoDay[]): [number, number][] {
  const nights = days.filter((d) => d.dayNo < days.length).sort((a, b) => a.dayNo - b.dayNo);
  const here = (id: string) => !!p.areaIds?.includes(id);
  let cur = nights.find((d) => d.cityId)?.cityId;
  return runs(nights.filter((d) => { cur = d.cityId ?? cur; return !!cur && here(cur); }).map((d) => d.dayNo));
}

/** Chữ chung chung, không nói lên ngày nào */
const COMMON = new Set(["tour", "ghep", "ngay", "chieu", "treo", "khach", "nhom", "bao", "trua", "sang", "full", "half", "days", "rieng", "xem", "trong", "truyen", "thong"]);
/** Ngày có tiêu đề nhắc tên dịch vụ: so chữ riêng của dịch vụ trước (Fansipan), không có mới so tên thành phố (Ninh Binh) */
function titleHit(p: AutoProduct, days: AutoDay[]): number | undefined {
  const words = [...new Set(fold(p.name).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMMON.has(w)))];
  const best = (ws: string[]) => {
    let top = 0, at: number | undefined;
    for (const d of days) {
      const t = new Set(fold(d.title ?? "").split(/[^a-z0-9]+/)), k = ws.filter((w) => t.has(w)).length;
      if (k > top) { top = k; at = d.dayNo; }
    }
    return at;
  };
  return best(words.filter((w) => !p.nameWords?.includes(w))) ?? best(words);
}

/**
 * Ngày nên chọn khi thêm dịch vụ, có xét các dòng đã có (`others`, không gồm chính nó):
 * - guide cả ngày: bỏ ngày đã có guide (guide bản địa của 1 nơi thì vẫn lấy ngày ở nơi đó, màn báo trùng guide để bỏ bớt), ngày đi tour ghép / trên tàu (có guide sẵn); có xe riêng thì chỉ lấy ngày có xe riêng;
 * - guide đón / tiễn bay: ngày đầu và ngày cuối; phụ thu guide: tự chọn;
 * - bữa ăn: các ngày chương trình có bữa trưa / tối mà chưa có dịch vụ ăn, ở nơi của dịch vụ.
 */
export function suggestDays(p: AutoProduct, days: AutoDay[], others: GridLine[]): AutoDays {
  const a = autoDaysFor(p, days), n = days.length;
  const none: AutoDays = { days: [], whole: false };
  if (p.category === "GUIDE") {
    const w = guideDayWeight(p.name);
    if (w === 0) return p.cityIds?.length ? a : none;
    if (w < 1) return { days: n > 1 ? [1, n] : [1], whole: false };
    const busy = new Set(others.flatMap((l) => (!p.cityIds?.length && l.category === "GUIDE" && guideDayWeight(l.name) >= 1) || l.category === "JOIN_TOUR" ? lineDays(l, n) : l.category === "CRUISE" ? sleepNights(l, n) : []));
    const cars = new Set(others.flatMap((l) => (l.category === "TRANSPORT" && l.unit !== "PAX" && !AIRPORT_ONLY(l.name) ? lineDays(l, n) : [])));
    const free = a.days.filter((d) => !busy.has(d)), withCar = free.filter((d) => cars.has(d));
    return { days: cars.size ? withCar : free, whole: false };
  }
  if (p.category === "MEAL") {
    if (/\b(sang|breakfast)\b/.test(fold(p.name))) return none;
    const cov = coverage(days, others).meal;
    const here = p.cityIds?.length ? days.filter((d) => citiesOfDay(d).some((c) => p.cityIds!.includes(c))) : days;
    return { days: here.filter((d) => cov[d.dayNo - 1] === "gap").map((d) => d.dayNo), whole: false };
  }
  return a.whole && wholeKind(p.category) === "dated" ? none : a;
}
/** Số bữa chính trong ngày theo chương trình (B/L/D → 2) */
export const mainMeals = (d?: AutoDay): number => { const m = mealSet(d?.meals); return Math.max(1, Number(m.has("L")) + Number(m.has("D"))); };
/** Xe chỉ đón / tiễn sân bay: ngày đó chưa chắc cần guide cả ngày */
const AIRPORT_ONLY = (name: string) => { const f = fold(name); return AIRPORT.test(f) && !/city|tham quan/.test(f); };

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

  // Đón / tiễn sân bay: ngày tới / ngày rời miền có sân bay đó (Nội Bài ở tour Hà Nội – Hội An – Sài Gòn: đón ngày 1, tiễn hôm bay vào Hội An);
  // chưa rõ nơi nghỉ thì ngày đầu / ngày cuối
  if (p.category === "TRANSPORT" && AIRPORT.test(name)) {
    const pick = PICKUP.test(name), drop = DROPOFF.test(name);
    const stays = areaStays(p, days);
    const at = [...(pick ? (stays.length ? stays.map(([a]) => a) : [1]) : []), ...(drop ? (stays.length ? stays.map(([, b]) => b + 1) : [n]) : [])];
    if (at.length) return { days: [...new Set(at)].sort((a, b) => a - b), whole: false };
  }

  const perDay = p.category === "GUIDE" || (p.category === "TRANSPORT" && p.unit === "DAY");

  // Không gắn thành phố
  if (!pc.length) {
    // Guide / xe theo ngày: các ngày ở miền của dịch vụ (ngày chưa ghi nơi nào, ngày về: theo ngày trước đó); không rõ miền → mọi ngày
    if (perDay) {
      const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
      let last = citiesOfDay(sorted.find((d) => citiesOfDay(d).length)); // nơi đang ở, tính tới ngày đang xét
      const here = sorted.filter((d) => { const cs = citiesOfDay(d); const at = cs.length ? cs : last; last = d.cityId ? [d.cityId] : at; return !p.areaIds || !at.length || at.some((c) => p.areaIds!.includes(c)); });
      return { days: here.map((d) => d.dayNo), whole: false };
    }
    if (wholeKind(p.category) === "dated") {
      const at = titleHit(p, p.areaIds ? days.filter((d) => !citiesOfDay(d).length || citiesOfDay(d).some((c) => p.areaIds!.includes(c))) : days);
      if (at) return { days: [at], whole: false };
    }
    // Theo khách / ngày (nước, tips) hoặc 1 lần (visa, bảo hiểm, phụ thu): cả tour
    return { days: [], whole: true };
  }

  // Ngày nghỉ đêm ở đó; không ngủ lại thì ngày có tiêu đề nhắc tới (đi trong ngày)
  const near = days.filter(inCity);
  const cityDays = (near.length ? near : days.filter((d) => { const t = ` ${cityNorm(d.title ?? "")} `; return p.terms?.some((x) => t.includes(` ${x} `)); })).map((d) => d.dayNo);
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

  // Tour, vé, bữa ăn, xe 1 chuyến…: ngày có tiêu đề nhắc tên dịch vụ, không thì ngày đầu ở thành phố đó
  const hit = titleHit(p, days.filter((d) => cityDays.includes(d.dayNo)));
  return { days: [hit ?? cityDays[0]], whole: false };
}

/**
 * Ngày dùng dịch vụ mà chương trình không ở nơi đó. Khách sạn / tàu phải đúng thành phố; dịch vụ đi trong ngày chỉ xét khác miền,
 * và tính cả nơi nghỉ đêm trước (ngày chuyển chặng còn dùng dịch vụ ở nơi cũ).
 */
export function offPlaceDays(p: AutoProduct, used: number[], days: AutoDay[]): number[] {
  const nightly = isNightlyP(p);
  const ok = [...(p.cityIds ?? []), ...(nightly ? [] : p.areaIds ?? [])];
  if (!ok.length || (nightly && !p.cityIds?.length) || ANYWHERE.has(p.category)) return [];
  return used.filter((d) => {
    const at = (x: number) => days.find((y) => y.dayNo === x);
    const cs = [...citiesOfDay(at(d)), ...(nightly ? [] : citiesOfDay(at(d - 1)).slice(-1))];
    return cs.length > 0 && !cs.some((c) => ok.includes(c));
  });
}

/** Ngày đang tính từ 2 dịch vụ guide cả ngày trở lên (guide miền Bắc + guide miền Trung cùng gán mọi ngày) */
export function doubleGuideDays(lines: Pick<GridLine, "category" | "name" | "productId" | "dayNo">[]): { days: number[]; names: string[] } | undefined {
  const by = new Map<number, Set<string>>();
  for (const l of lines) if (l.category === "GUIDE" && l.dayNo && guideDayWeight(l.name) >= 1) by.set(l.dayNo, (by.get(l.dayNo) ?? new Set()).add(l.name));
  const hit = [...by].filter(([, s]) => s.size > 1).sort((a, b) => a[0] - b[0]);
  return hit.length ? { days: hit.map(([d]) => d), names: [...new Set(hit.flatMap(([, s]) => [...s]))] } : undefined;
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
 * - thêm: ngày cuối cũ lấy lại Overnight từ thành phố cuối trong Destinations của nó.
 * Dòng đang "tự gán" tự tính lại ngày ở `syncAutoDays` (chạy khi chương trình đổi).
 */
export function resizeProgram<D extends AutoDay, L extends GridLine>(
  days: D[],
  lines: L[],
  n: number,
  max = 60,
  productOf?: (id: string) => AutoProduct | undefined,
): { days: D[]; lines: L[]; removedDays: number; removedLines: number; lost: number; trimmed: number } {
  const target = Math.min(max, Math.max(1, Math.round(n) || 1));
  const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
  if (target === sorted.length) return { days: sorted, lines, removedDays: 0, removedLines: 0, lost: 0, trimmed: 0 };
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
  // Dịch vụ: bỏ ngày ngoài tour; đêm (khách sạn / du thuyền) phải < ngày cuối
  const kept: L[] = [];
  let trimmed = 0, lost = 0;
  // Dòng tự gán tự tính lại → không đếm vào câu hỏi
  const auto = productOf ? autoLineKeys(lines, sorted, productOf) : new Set<string>();
  for (const l of lines) {
    if (!l.dayNo) { kept.push(l); continue; }
    if (l.dayNo > target) { if (!auto.has(l.key)) lost++; continue; }
    if (isNightly(l)) {
      const room = target - l.dayNo;
      if (room <= 0) { if (target > 1) { if (!auto.has(l.key)) lost++; continue; } kept.push(l); continue; }
      const t = Math.max(1, Math.round(l.times || 1));
      if (t > room && !auto.has(l.key)) trimmed++;
      kept.push(t > room ? { ...l, times: room } : l);
      continue;
    }
    kept.push(l);
  }
  return { days: out, lines: kept, removedDays: Math.max(0, sorted.length - target), removedLines: lines.length - kept.length, lost, trimmed };
}

/** Hàng đang "tự gán" (ngày trùng quy tắc) theo chương trình `days` — trả về key các dòng của hàng đó */
function autoLineKeys<L extends GridLine>(lines: L[], days: AutoDay[], productOf: (id: string) => AutoProduct | undefined): Set<string> {
  const keys = new Set<string>();
  for (const r of gridRows(lines, days.length)) {
    const id = r.lines[0].productId;
    const p = id ? productOf(id) : undefined;
    if (!p) continue;
    const a = autoDaysFor(p, days);
    if ((a.whole || a.days.length) && sameAutoDays({ days: r.days, whole: r.whole }, a)) r.lines.forEach((l) => keys.add(l.key));
  }
  return keys;
}

/** Sau khi chèn / xoá ngày: hàng đang tự gán (theo chương trình cũ) tính lại theo chương trình mới */
function reapplyAuto<L extends GridLine>(lines: L[], auto: Set<string>, days: AutoDay[], productOf: (id: string) => AutoProduct | undefined, make: (base: L, dayNo: number | null, times?: number) => L): L[] {
  const out: L[] = [];
  for (const r of gridRows(lines, days.length)) {
    const id = r.lines[0].productId;
    const p = id ? productOf(id) : undefined;
    const a = p && r.lines.some((l) => auto.has(l.key)) ? autoDaysFor(p, days) : undefined;
    if (!a || (!a.whole && !a.days.length) || sameAutoDays({ days: r.days, whole: r.whole }, a)) { out.push(...r.lines); continue; }
    out.push(...setRowDays(r, a.days, a.whole, (dayNo, times) => make(r.lines[0], dayNo, times)));
  }
  // giữ thứ tự dòng gốc cho dòng không đổi
  const order = new Map(lines.map((l, i) => [l.key, i]));
  return out.sort((x, y) => (order.get(x.key) ?? 1e9) - (order.get(y.key) ?? 1e9));
}

/**
 * Chèn cả đoạn ngày của tour mẫu: `shifted` = dòng cũ đã dời số ngày. Hàng đang tự gán (theo chương trình cũ) tính lại
 * theo chương trình mới, hàng đặt tay giữ đúng ngày đã dời.
 */
export function realignAfterInsert<D extends AutoDay, L extends GridLine>(
  before: D[], lines: L[], after: D[], shifted: L[],
  productOf: (id: string) => AutoProduct | undefined, make: (base: L, dayNo: number | null, times?: number) => L,
): L[] {
  const sorted = [...before].sort((a, b) => a.dayNo - b.dayNo);
  return reapplyAuto(shifted, autoLineKeys(lines, sorted, productOf), after, productOf, make);
}

/**
 * Chèn 1 ngày sau ngày `after` (tab Chương trình):
 * - ngày phía sau dời số, dịch vụ dời theo;
 * - chèn giữa 2 ngày cùng Overnight → ngày mới cùng Overnight, khách sạn / du thuyền đang ở qua đêm đó thêm 1 đêm;
 * - chèn sau ngày cuối → ngày cuối cũ chưa có Overnight lấy lại từ Destinations (như `resizeProgram`);
 * - hàng đang tự gán tính lại theo chương trình mới.
 */
export function insertProgramDay<D extends AutoDay, L extends GridLine>(
  days: D[], lines: L[], after: number,
  productOf: (id: string) => AutoProduct | undefined, make: (base: L, dayNo: number | null, times?: number) => L,
): { days: D[]; lines: L[] } {
  const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
  const n = sorted.length;
  const auto = autoLineKeys(lines, sorted, productOf);
  const prev = sorted.find((d) => d.dayNo === after);
  const next = sorted.find((d) => d.dayNo === after + 1);
  const same = prev?.cityId && next?.cityId === prev.cityId ? prev.cityId : undefined;
  const fresh = { dayNo: after + 1, ...(same ? { cityId: same } : {}) } as D;
  let out = [...sorted.map((d) => (d.dayNo > after ? { ...d, dayNo: d.dayNo + 1 } : d)), fresh].sort((a, b) => a.dayNo - b.dayNo);
  if (after === n && prev && !prev.cityId && prev.destCityIds?.length) {
    const c = prev.destCityIds[prev.destCityIds.length - 1];
    out = out.map((d) => (d.dayNo === after ? { ...d, cityId: c, destCityIds: d.destCityIds!.filter((x) => x !== c) } : d));
  }
  const shifted = lines.map((l) => {
    if (!l.dayNo) return l;
    if (l.dayNo > after) return { ...l, dayNo: l.dayNo + 1 };
    // Đêm `after` và đêm sau đó cùng 1 dòng → ở thêm đêm ngày mới
    const t = Math.max(1, Math.round(l.times || 1));
    if (isNightly(l) && same && l.dayNo + t - 1 > after) return { ...l, times: t + 1 };
    return l;
  });
  return { days: out, lines: reapplyAuto(shifted, auto, out, productOf, make) };
}

/**
 * Xoá ngày `dayNo` (tab Chương trình): ngày sau dồn lên, dịch vụ riêng ngày đó bị xoá,
 * khách sạn / du thuyền ở qua đêm đó bớt 1 đêm; hàng đang tự gán tính lại theo chương trình mới.
 */
export function removeProgramDay<D extends AutoDay, L extends GridLine>(
  days: D[], lines: L[], dayNo: number,
  productOf: (id: string) => AutoProduct | undefined, make: (base: L, dayNo: number | null, times?: number) => L,
): { days: D[]; lines: L[]; lost: number; trimmed: number } {
  const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
  const auto = autoLineKeys(lines, sorted, productOf);
  const out = sorted.filter((d) => d.dayNo !== dayNo).map((d) => (d.dayNo > dayNo ? { ...d, dayNo: d.dayNo - 1 } : d));
  const n = out.length;
  const kept: L[] = [];
  // Chỉ đếm dòng không tự gán (dòng tự gán tự tính lại)
  let lost = 0, trimmed = 0;
  for (const l of lines) {
    if (!l.dayNo) { kept.push(l); continue; }
    if (!isNightly(l)) {
      if (l.dayNo === dayNo) { if (!auto.has(l.key)) lost++; continue; }
      kept.push(l.dayNo > dayNo ? { ...l, dayNo: l.dayNo - 1 } : l);
      continue;
    }
    const t = Math.max(1, Math.round(l.times || 1));
    let start = l.dayNo, times = t;
    if (start > dayNo) start--;
    else if (start + t - 1 >= dayNo) times--; // đêm bị xoá nằm trong chuỗi
    times = Math.min(times, n - start); // đêm phải trước ngày cuối
    if (times <= 0) { if (!auto.has(l.key)) lost++; continue; }
    if (times < t && !auto.has(l.key)) trimmed++;
    kept.push(start === l.dayNo && times === t ? l : { ...l, dayNo: start, times });
  }
  return { days: out, lines: reapplyAuto(kept, auto, out, productOf, make), lost, trimmed };
}

/** Vị trí mới của từng ngày khi chuyển ngày `from` tới vị trí `to` (chỉ số = số ngày cũ) */
export function movedDayNo(n: number, from: number, to: number): (dayNo: number) => number {
  const order = Array.from({ length: n }, (_, i) => i + 1).filter((d) => d !== from);
  order.splice(to - 1, 0, from);
  return (d) => { const i = order.indexOf(d); return i < 0 ? d : i + 1; };
}

/**
 * Chuyển ngày `from` tới vị trí `to` (kéo thả ở tab Chương trình): nội dung và dịch vụ đi theo ngày, ngày tháng giữ theo vị trí.
 * - khách sạn / du thuyền theo đêm: đêm đi theo ngày, hết liền nhau thì tách dòng, đêm rơi vào ngày cuối thì bỏ;
 * - khách sạn đang tự gán và xe đón / tiễn sân bay tự gán: tính lại theo chương trình mới (đón ở ngày đầu, tiễn ở ngày cuối);
 * - ngày cuối cũ chưa có Overnight mà vào giữa tour → lấy lại từ Destinations.
 */
export function moveProgramDay<D extends AutoDay, L extends GridLine>(
  days: D[], lines: L[], from: number, to: number,
  productOf: (id: string) => AutoProduct | undefined, make: (base: L, dayNo: number | null, times?: number) => L,
): { days: D[]; lines: L[]; trimmed: number } {
  const sorted = [...days].sort((a, b) => a.dayNo - b.dayNo);
  const n = sorted.length;
  if (from === to || from < 1 || to < 1 || from > n || to > n) return { days, lines, trimmed: 0 };
  const at = movedDayNo(n, from, to);
  const out = sorted.map((d) => {
    const dayNo = at(d.dayNo);
    if (d.dayNo !== n || dayNo === n || d.cityId || !d.destCityIds?.length) return { ...d, dayNo };
    const c = d.destCityIds[d.destCityIds.length - 1];
    return { ...d, dayNo, cityId: c, destCityIds: d.destCityIds.filter((x) => x !== c) };
  }).sort((a, b) => a.dayNo - b.dayNo);
  // Dịch vụ thường đi theo ngày kể cả khi đang tự gán; chỉ khách sạn / tàu theo đêm và đón / tiễn sân bay tính lại theo vị trí
  const auto = autoLineKeys(lines, sorted, productOf);
  for (const l of lines) {
    const name = fold(l.name);
    if (!isNightly(l) && !(l.category === "TRANSPORT" && AIRPORT.test(name) && (PICKUP.test(name) || DROPOFF.test(name)))) auto.delete(l.key);
  }
  let trimmed = 0;
  const moved = lines.flatMap((l) => {
    if (!l.dayNo) return [l];
    if (!isNightly(l)) return [{ ...l, dayNo: at(l.dayNo) }];
    const t = Math.max(1, Math.round(l.times || 1));
    const nights = Array.from({ length: t }, (_, i) => at(l.dayNo! + i)).filter((d) => d < n).sort((a, b) => a - b);
    if (nights.length < t && !auto.has(l.key)) trimmed++;
    // Dòng tự gán giữ ít nhất 1 dòng để tính lại
    if (!nights.length) return auto.has(l.key) ? [l] : [];
    return runs(nights).map(([a, b], i) => (i ? make(l, a, b - a + 1) : { ...l, dayNo: a, times: b - a + 1 }));
  });
  // Hai đoạn đêm của cùng phòng nay liền nhau → gộp lại 1 dòng (kéo đi rồi kéo về không để lại dòng thừa)
  const same = (a: L, b: L) => { const [x, y] = [a, b] as { unitCost?: number; quantity?: number }[]; return rowKeyOf(a) === rowKeyOf(b) && x.unitCost === y.unitCost && x.quantity === y.quantity; };
  const merged: L[] = [];
  for (const l of [...moved].sort((a, b) => (a.dayNo ?? 0) - (b.dayNo ?? 0))) {
    const p = isNightly(l) && l.dayNo ? merged.find((x) => isNightly(x) && !!x.dayNo && same(x, l) && x.dayNo + x.times === l.dayNo) : undefined;
    if (p) { merged[merged.indexOf(p)] = { ...p, times: p.times + l.times }; if (auto.has(l.key)) auto.add(p.key); } else merged.push(l);
  }
  const pos = new Map(moved.map((l, i) => [l.key, i]));
  merged.sort((a, b) => pos.get(a.key)! - pos.get(b.key)!);
  return { days: out, lines: reapplyAuto(merged, auto, out, productOf, make), trimmed };
}
