/**
 * Bảng tick dạng lưới (hạng mục × ngày) cho báo giá từ danh mục.
 *
 * Dữ liệu không đổi: vẫn là các dòng `quote_line` (mỗi dòng 1 ngày, hoặc cả tour khi dayNo trống; khách sạn / du thuyền
 * theo đêm thì 1 dòng = 1 chuỗi đêm liên tiếp: dayNo = đêm đầu, times = số đêm). Lưới gộp các dòng cùng dịch vụ thành
 * 1 hàng, ô ngày = ngày dòng đó dùng. Tick / bỏ tick ô ngày = thêm / bớt dòng (đêm khách sạn liền nhau gộp lại 1 dòng).
 *
 * Độ phủ theo ngày (hàng tiêu đề mỗi nhóm): suy ra từ chương trình — đêm ở đâu → cần khách sạn; bữa trưa / tối →
 * cần bữa; tour ghép / du thuyền trong ngày → guide, bữa "gồm trong gói". Chỉ là cảnh báo, không chặn lưu.
 */
import { REGIONS, type ProductCategory, type Region } from "./catalog";
import type { QuoteLine } from "./quote";

export type GridLine = Pick<QuoteLine, "dayNo" | "productId" | "category" | "name" | "unit" | "times"> & {
  key: string;
  /** Dòng tự nhập: các dòng cùng hàng (chỉ có trong màn soạn, không lưu) — tên đang gõ không được dùng làm khoá */
  rowId?: string;
};

/** Dòng tính theo đêm, kéo dài nhiều ngày (khách sạn, du thuyền ngủ đêm) */
export const isNightly = (l: Pick<QuoteLine, "category" | "unit">) => l.unit === "ROOM_NIGHT" && (l.category === "HOTEL" || l.category === "CRUISE");

/** Số đêm ghi trong tên: "Junior Suite – 3N2Đ" → 2, "3D2N", "3 days 2 nights", "2 đêm"; có nhiều chỗ thì lấy chỗ cuối (loại cabin đứng sau tên tàu) */
export function nightsInName(name: string): number | undefined {
  const s = name.normalize("NFC");
  const re = /\d{1,2}\s*(?:N|ngày)\s*(\d{1,2})\s*(?:Đ|D|đêm)(?![\p{L}\d])|\d{1,2}\s*(?:D|days?)\s*(\d{1,2})\s*(?:N|nights?)(?![\p{L}\d])|(?<![\p{L}\d])(\d{1,2})\s*(?:đêm|nights?)(?![\p{L}\d])/giu;
  const m = [...s.matchAll(re)].at(-1);
  const n = m ? Number(m[1] ?? m[2] ?? m[3]) : 0;
  return n >= 1 && n <= 30 ? n : undefined;
}

/** Tàu đi trong ngày / ăn tối: không có chỗ ngủ */
export const DAY_CRUISE = /ăn tối|ăn trưa|trong ngày|nửa ngày|dinner|lunch|day cruise|sunset|hoàng hôn/i;

/**
 * Du thuyền giá TRỌN CHUYẾN (đơn vị không phải phòng/đêm): số đêm của chuyến, không ghi trong tên thì coi là 1. Loại khác, tàu đi trong ngày → 0.
 * Giá đã gồm mọi đêm nên mỗi chuyến chỉ 1 dòng ở ngày lên tàu — trước 12/2026 gõ "2 đêm" cho tàu 3N2Đ là nhân đôi giá.
 */
export const tripNights = (l: { category: string; unit: string; name?: string }): number =>
  l.category !== "CRUISE" || l.unit === "ROOM_NIGHT" ? 0 : nightsInName(l.name ?? "") ?? (DAY_CRUISE.test((l.name ?? "").normalize("NFC")) ? 0 : 1);

/** Các đêm đã có chỗ ngủ nhờ dòng này (khách sạn, tàu theo đêm, tàu trọn chuyến) */
export const sleepNights = (l: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times"> & { name?: string }, nDays: number): number[] => {
  const trip = tripNights(l);
  if (!trip) return isNightly(l) ? lineDays(l, nDays) : [];
  return l.dayNo ? Array.from({ length: trip }, (_, i) => l.dayNo! + i).filter((d) => d <= nDays) : [];
};

/** Các ngày (1-based) dòng dùng; [] = cả tour */
export function lineDays(l: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times">, nDays: number): number[] {
  if (!l.dayNo) return [];
  if (!isNightly(l)) return [l.dayNo];
  const n = Math.max(1, Math.round(l.times || 1));
  const out: number[] = [];
  for (let d = l.dayNo; d < l.dayNo + n && d <= nDays; d++) out.push(d);
  return out.length ? out : [l.dayNo];
}

/** Khoá gộp hàng: cùng sản phẩm danh mục; dòng tự nhập theo `rowId`, không có thì theo nhóm + tên (chưa có tên = hàng riêng) */
export const rowKeyOf = (l: Pick<GridLine, "productId" | "category" | "name" | "key" | "rowId">) =>
  l.productId ? `p:${l.productId}` : l.rowId ? `r:${l.rowId}` : l.name.trim() ? `m:${l.category}:${l.name.trim().toLowerCase()}` : `r:${l.key}`;

/** Phòng nhập tay lưu trong tên dòng như dòng danh mục: "Khách sạn – Hạng phòng" */
const ROOM_SEP = " – ";
export const joinRoom = (hotel: string, room: string) => {
  const clean = (t: string) => t.trim().replace(/ – /g, " - ");
  return clean(room) ? `${clean(hotel)}${ROOM_SEP}${clean(room)}` : clean(hotel);
};
export function splitRoom(name: string): { hotel: string; room: string } {
  // Mới ghi hạng phòng, chưa có tên khách sạn (server cắt dấu cách đầu)
  if (name.startsWith("– ")) return { hotel: "", room: name.slice(2) };
  const i = name.lastIndexOf(ROOM_SEP);
  return i < 0 ? { hotel: name, room: "" } : { hotel: name.slice(0, i), room: name.slice(i + ROOM_SEP.length) };
}

export interface GridRow<L extends GridLine = GridLine> {
  key: string;
  lines: L[];
  /** Ngày đang dùng (đã sắp xếp) */
  days: number[];
  /** Có dòng cả tour */
  whole: boolean;
}

/** Gộp dòng thành hàng, giữ thứ tự xuất hiện đầu tiên */
export function gridRows<L extends GridLine>(lines: L[], nDays: number): GridRow<L>[] {
  const map = new Map<string, GridRow<L>>();
  for (const l of lines) {
    const k = rowKeyOf(l);
    let r = map.get(k);
    if (!r) map.set(k, (r = { key: k, lines: [], days: [], whole: false }));
    r.lines.push(l);
    const ds = lineDays(l, nDays);
    if (ds.length === 0) r.whole = true;
    for (const d of ds) if (!r.days.includes(d)) r.days.push(d);
  }
  for (const r of map.values()) r.days.sort((a, b) => a - b);
  return [...map.values()];
}

/**
 * Dòng không gắn ngày nghĩa là gì, theo loại dịch vụ:
 * - `daily`: nước, tips — tính mỗi ngày, `times` = số ngày;
 * - `once`: bảo hiểm, eVisa, phụ thu, vé máy bay, tour nước ngoài — thu 1 lần;
 * - `dated`: còn lại — phải có ngày, chưa gắn là chưa chọn xong.
 */
export type WholeKind = "daily" | "once" | "dated";
const ONCE: ReadonlySet<ProductCategory> = new Set(["INSURANCE", "EVISA", "SURCHARGE", "FLIGHT", "OVERSEAS_TOUR"]);
export const wholeKind = (c: ProductCategory): WholeKind => (c === "WATER" || c === "TIPS" ? "daily" : ONCE.has(c) ? "once" : "dated");

/** Chia `k` bữa cho `days` ngày: đều nhau, dư thì các ngày đầu thêm 1 */
export const spreadTimes = (k: number, days: number): number[] => Array.from({ length: days }, (_, i) => Math.floor(k / days) + (i < k % days ? 1 : 0));

/** Dịch vụ danh mục đã có trong ngày đó (hoặc đã tính Cả tour) — thêm nữa là tính tiền 2 lần */
export function hasOnDay(lines: Pick<QuoteLine, "dayNo" | "productId" | "category" | "unit" | "times">[], productId: string | null | undefined, dayNo: number | null | undefined, nDays: number): "day" | "whole" | false {
  const same = productId ? lines.filter((l) => l.productId === productId) : [];
  if (same.some((l) => !l.dayNo)) return "whole";
  return dayNo && same.some((l) => lineDays(l, nDays).includes(dayNo)) ? "day" : false;
}

/** Chuỗi ngày liên tiếp: [1,2,3,6] → [[1,3],[6,6]] */
export function runs(days: number[]): [number, number][] {
  const s = [...new Set(days)].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const d of s) {
    const last = out.at(-1);
    if (last && d === last[1] + 1) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

/**
 * Đặt lại các ngày của 1 hàng. Giữ nguyên dòng cũ (key, giá, số lượng đã sửa) ở ngày vẫn dùng; ngày mới tạo dòng
 * bằng `make(dayNo, times)`. Dòng theo đêm: mỗi chuỗi đêm liền nhau = 1 dòng (times = số đêm).
 * `whole` = true → 1 dòng cả tour (bỏ hết dòng theo ngày).
 */
export function setRowDays<L extends GridLine>(row: GridRow<L>, days: number[], whole: boolean, make: (dayNo: number | null, times?: number) => L): L[] {
  const nightly = row.lines.length > 0 && isNightly(row.lines[0]);
  if (whole) {
    const keep = row.lines.find((l) => !l.dayNo);
    return [keep ?? make(null)];
  }
  const want = [...new Set(days)].sort((a, b) => a - b);
  if (nightly) {
    return runs(want).map(([a, b]) => {
      const n = b - a + 1;
      const same = row.lines.find((l) => l.dayNo === a);
      return same ? { ...same, times: n } : make(a, n);
    });
  }
  // Tàu trọn chuyến: "3-4" / "3-5" là một chuyến, tính tiền 1 lần ở ngày lên tàu
  const trip = row.lines.length > 0 ? tripNights(row.lines[0]) : 0;
  const starts = trip ? want.reduce<number[]>((s, d) => (s.length && d <= s[s.length - 1] + trip ? s : [...s, d]), []) : want;
  return starts.map((d) => row.lines.find((l) => l.dayNo === d) ?? make(d));
}

// ---------------- Độ phủ theo ngày ----------------

export type Cover = "ok" | "inc" | "gap" | "skip" | "none";

/** Ô thiếu đã quyết "không cần" (lưu trên báo giá, quote.coverage_skips): nhóm (hoặc chuyến xe local "SAPA:catcat" — vehicle-zones.ts) + ngày + ghi chú + người ghi */
export interface CoverageSkip {
  s: string;
  d: number;
  note?: string;
  by?: string;
}

/** Tour ghép nhiều ngày trọn gói ("Sapa 2 days", "2N1Đ", "3 ngày"): số ngày; đã gồm phòng các đêm giữa và bữa trong tour. 1 ngày / không ghi = 1 */
export function packageDays(name: string): number {
  const f = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  const m = /(?:^|[^\d/.,-])(\d{1,2})\s*(?:n\s*\d{1,2}\s*d\b|days?\b|ngay\b)/.exec(f);
  const n = m ? Number(m[1]) : 1;
  return n >= 2 && n <= 10 ? n : 1;
}

/** Nhóm của lưới (thứ tự hiển thị) */
export const GRID_SECTIONS: { key: string; title: string; cats: ProductCategory[]; add: ProductCategory; addLabel: string }[] = [
  { key: "transport", title: "Vận chuyển, tour ghép & du thuyền", cats: ["TRANSPORT", "JOIN_TOUR", "CRUISE"], add: "TRANSPORT", addLabel: "Tự nhập xe" },
  { key: "hotel", title: "Khách sạn", cats: ["HOTEL"], add: "HOTEL", addLabel: "Tự nhập khách sạn" },
  { key: "guide", title: "Hướng dẫn viên", cats: ["GUIDE"], add: "GUIDE", addLabel: "Tự nhập guide" },
  { key: "meal", title: "Bữa ăn", cats: ["MEAL"], add: "MEAL", addLabel: "Tự nhập bữa ăn" },
  { key: "ticket", title: "Vé thắng cảnh", cats: ["TICKET"], add: "TICKET", addLabel: "Tự nhập vé" },
  { key: "misc", title: "Nước, bảo hiểm, eVisa, tips, phụ thu", cats: ["WATER", "INSURANCE", "EVISA", "TIPS", "SURCHARGE"], add: "SURCHARGE", addLabel: "Tự nhập phụ thu / khác" },
  { key: "flight", title: "Vé máy bay / tàu", cats: ["FLIGHT"], add: "FLIGHT", addLabel: "Tự nhập chặng bay / tàu" },
  { key: "overseas", title: "Tour nước ngoài", cats: ["OVERSEAS_TOUR"], add: "OVERSEAS_TOUR", addLabel: "Tự nhập tour nước ngoài" },
];

/** Bữa trong chương trình: "B/L/D" → {B,L,D} */
export function mealSet(meals?: string): Set<string> {
  return new Set((meals ?? "").toUpperCase().split(/[^BLD]+/).flatMap((x) => x.split("")).filter((x) => x === "B" || x === "L" || x === "D"));
}

/** "B, L", "B,L" → "B/L": dạng lưu chung; chữ khác (Brunch) giữ nguyên */
export const normMeals = (meals: string): string => (/^[BLD\s,/+&]*$/i.test(meals) ? ["B", "L", "D"].filter((x) => mealSet(meals).has(x)).join("/") : meals);

/** Vé đã kèm bữa: "Ba Na Hills (with buffet lunch)", "Dinner cruise" */
export const mealTicket = (name: string): boolean => /dinner|lunch|buffet|ăn (trưa|tối)/i.test(name) && !/ngắm cảnh|(không|k)( gồm)? (buffet|ăn)/i.test(name);

type CovDay = { dayNo: number; cityId?: string; meals?: string };
type CovLine = Pick<QuoteLine, "dayNo" | "category" | "unit" | "times"> & { name?: string };

/**
 * Độ phủ từng ngày cho mỗi nhóm (key của GRID_SECTIONS). Mảng dài nDays + 1: phần tử cuối = cột "Cả tour".
 * - Khách sạn: đêm 1…N−1 cần chỗ ngủ, kể cả đêm chưa chọn nơi nghỉ (chương trình trống tinh, chưa ngày nào có thành phố, thì chưa nhắc)
 *   — khách sạn → ok, du thuyền ngủ đêm → inc, không có → gap.
 * - Bữa ăn: bữa trưa / tối trong chương trình cần dịch vụ ăn — dòng bữa → ok, tour ghép / du thuyền → inc, không có → gap.
 *   Chỉ có bữa sáng: theo khách sạn đêm trước → inc.
 * - Guide: dòng guide → ok, tour ghép / du thuyền → inc.
 * - Các nhóm khác: có dòng → ok.
 */
export function coverage(days: CovDay[], lines: CovLine[], skips: CoverageSkip[] = []): Record<string, Cover[]> {
  const n = days.length;
  const on = (cats: ProductCategory[], d: number, pred?: (l: CovLine) => boolean) =>
    lines.some((l) => cats.includes(l.category) && (!pred || pred(l)) && lineDays(l, n).includes(d));
  const wholeOf = (cats: ProductCategory[]) => lines.some((l) => cats.includes(l.category) && !l.dayNo);
  const packs = lines.filter((l) => l.category === "JOIN_TOUR" && l.dayNo).map((l) => ({ from: l.dayNo!, days: packageDays(l.name ?? "") })).filter((x) => x.days > 1);
  const inPack = (d: number) => packs.some((x) => d >= x.from && d < x.from + x.days), packNight = (d: number) => packs.some((x) => d >= x.from && d < x.from + x.days - 1);
  const out: Record<string, Cover[]> = {};
  const placed = days.some((x) => x.cityId);
  for (const s of GRID_SECTIONS) {
    const arr: Cover[] = [];
    for (const day of days) {
      const d = day.dayNo;
      let c: Cover = "none";
      const aboard = (x: number) => lines.some((l) => l.category === "CRUISE" && sleepNights(l, n).includes(x));
      const pkg = on(["JOIN_TOUR", "CRUISE"], d) || aboard(d) || inPack(d);
      if (s.key === "hotel") {
        const needNight = d < n && placed;
        if (on(["HOTEL"], d, isNightly)) c = "ok";
        else if (aboard(d) || packNight(d)) c = "inc";
        else if (needNight) c = "gap";
      } else if (s.key === "meal") {
        const m = mealSet(day.meals);
        const main = m.has("L") || m.has("D");
        if (on(["MEAL"], d)) c = "ok";
        // Sáng xuống tàu: bữa trưa / brunch trên tàu đã nằm trong giá cabin
        else if (main && (lines.some((l) => l.category === "TICKET" && l.dayNo === d && mealTicket(l.name ?? "")) || pkg || (aboard(d - 1) && !m.has("D")))) c = "inc";
        else if (main) c = "gap";
        else if (m.has("B")) c = d > 1 && (on(["HOTEL"], d - 1, isNightly) || aboard(d - 1) || packNight(d - 1)) ? "inc" : "none";
      } else if (s.key === "guide") {
        if (on(["GUIDE"], d)) c = "ok";
        else if (pkg) c = "inc";
      } else if (on(s.cats, d)) c = "ok";
      if (c === "gap" && skips.some((x) => x.s === s.key && x.d === d)) c = "skip";
      arr.push(c);
    }
    arr.push(wholeOf(s.cats) ? "ok" : "none");
    out[s.key] = arr;
  }
  return out;
}

/** `noStay`: đêm thiếu khách sạn vì chương trình chưa chọn nơi nghỉ (Overnight) */
export interface CoverageGap {
  section: string;
  dayNo: number;
  noStay?: boolean;
}

/** Ngày còn thiếu (để hiện "KS đêm 14", "bữa ngày 1") */
export function coverageGaps(cov: Record<string, Cover[]>, days: Pick<CovDay, "dayNo" | "cityId">[]): CoverageGap[] {
  const out: CoverageGap[] = [];
  const noStay = new Set(days.filter((d) => !d.cityId).map((d) => d.dayNo));
  for (const [k, arr] of Object.entries(cov)) arr.forEach((c, i) => c === "gap" && i < arr.length - 1 && out.push({ section: k, dayNo: i + 1, ...(k === "hotel" && noStay.has(i + 1) ? { noStay: true } : {}) }));
  return out;
}

/** Ngày vừa thêm, hoặc đêm trước vừa chọn khách sạn (`fresh`), sau một đêm khách sạn / tàu: bữa sáng đã nằm trong giá phòng → chọn sẵn B, sales bỏ được */
export const withBreakfast = <D extends { dayNo: number; meals?: string }>(days: D[], lines: Parameters<typeof sleepNights>[0][], fresh: number[]): D[] =>
  days.map((d) => (fresh.includes(d.dayNo) && !d.meals && lines.some((l) => sleepNights(l, days.length).includes(d.dayNo - 1)) ? { ...d, meals: "B" } : d));
/** Ngày có bữa sáng khách sạn vừa thêm: sáng sau những đêm `after` có chỗ ngủ mà `before` chưa có */
export function freshMornings(before: Parameters<typeof sleepNights>[0][], after: Parameters<typeof sleepNights>[0][], nDays: number): number[] {
  const was = new Set(before.flatMap((l) => sleepNights(l, nDays)));
  return [...new Set(after.flatMap((l) => sleepNights(l, nDays)))].filter((d) => !was.has(d)).map((d) => d + 1);
}
/** Chèn `n` ngày sau ngày `after` / xoá 1 ngày: ô "không cần" đi theo ngày của nó */
export const skipsAfterInsert = (skips: CoverageSkip[], after: number, n = 1) => skips.map((x) => (x.d > after ? { ...x, d: x.d + n } : x));
export const skipsAfterRemove = (skips: CoverageSkip[], dayNo: number) => skips.filter((x) => x.d !== dayNo).map((x) => (x.d > dayNo ? { ...x, d: x.d - 1 } : x));
/** Bỏ ô "không cần" không còn ứng với ngày nào (đổi số ngày) */
export const cleanSkips = (skips: CoverageSkip[], nDays: number) => skips.filter((x) => x.d >= 1 && x.d <= nDays && (GRID_SECTIONS.some((s) => s.key === x.s) || /^[A-Z_]+:[a-z]+$/.test(x.s)));

export const SECTION_SHORT: Record<string, string> = { transport: "xe", hotel: "khách sạn", guide: "guide", meal: "bữa", ticket: "vé", misc: "khoản khác", flight: "vé máy bay", overseas: "tour nước ngoài" };

/** "khách sạn đêm ngày 3, bữa ngày 1" — tóm tắt ô thiếu cho cảnh báo gửi khách */
export function gapSummary(gaps: CoverageGap[]): string {
  return gaps.map((g) => (g.noStay ? `đêm ngày ${g.dayNo} chưa chọn nơi nghỉ` : g.section === "hotel" ? `khách sạn đêm ngày ${g.dayNo}` : `${SECTION_SHORT[g.section] ?? g.section} ngày ${g.dayNo}`)).join(", ");
}

/** Thành phố nghỉ đêm mà 1 hàng khách sạn đang phục vụ (thành phố của đa số đêm) */
export function rowCity(days: number[], dayCity: (d: number) => string | undefined): string | undefined {
  const count = new Map<string, number>();
  for (const d of days) {
    const c = dayCity(d);
    if (c) count.set(c, (count.get(c) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Các đêm cần chỗ ngủ ở 1 thành phố (ngày có nơi nghỉ = thành phố, trừ ngày cuối) */
export const cityNights = (days: { dayNo: number; cityId?: string }[], cityId: string) =>
  days.filter((d) => d.cityId === cityId && d.dayNo < days.length).map((d) => d.dayNo);

// ---------------- Tìm & lọc dịch vụ ở bảng tính giá ----------------

const foldText = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
const words = (s: string) => foldText(s).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Khớp ô tìm: mọi từ gõ vào có trong chữ (không dấu, không cần đúng thứ tự), hoặc là chữ viết tắt đầu từ của phần đầu
 * (`main`, vd. "lcbh" = La Casa Boutique Hotel). Ô trống = khớp hết.
 */
export function matchSearch(q: string, main: string, ...rest: string[]): boolean {
  const terms = words(q);
  if (!terms.length) return true;
  const text = words([main, ...rest].join(" ")).join(" ");
  if (terms.every((t) => text.includes(t))) return true;
  const initials = words(main).map((w) => w[0]).join("");
  return terms.every((t) => text.includes(t) || (t.length >= 3 && initials.includes(t)));
}

/** Miền tự bật ở bảng tính giá: nơi nghỉ đêm + dịch vụ đã chọn; chưa có gì → 4 miền trong nước */
export function autoRegions(nights: (Region | undefined)[], chosen: (Region | undefined)[]): Region[] {
  const set = new Set([...nights, ...chosen].filter((r): r is Region => !!r));
  return set.size ? REGIONS.filter((r) => set.has(r)) : REGIONS.slice(0, 4);
}

/** Thứ tự của dịch vụ ở bảng tính giá (số nhỏ nhất trong các lựa chọn); undefined = không hiện sẵn */
export function quoteSortOf(options: { product: { quoteSort?: number } }[]): number | undefined {
  const xs = options.flatMap((o) => (o.product.quoteSort ? [o.product.quoteSort] : []));
  return xs.length ? Math.min(...xs) : undefined;
}
