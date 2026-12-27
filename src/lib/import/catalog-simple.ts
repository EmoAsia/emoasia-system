/**
 * Ba sheet dịch vụ gọn của mẫu danh mục (CATALOG.md): Phòng & cabin · Dịch vụ khác · Xe — không mã, nhận ra theo tên.
 * Phần thuần: hai sheet đầu dịch thành dòng PRODUCTS / SUPPLIER_PRODUCTS / RATES cho `planTemplateImport`; sheet Xe thành kế hoạch riêng.
 * Ô trống = giữ nguyên, không xoá gì. File xuất có cột ẩn `_goc` ghi các ô lúc xuất: dòng, ô không sửa thì bỏ qua,
 * nên nhập file cũ không trả giá về cũ và không ghi đè chỗ người khác vừa sửa trong app.
 */
import { asksCabinUnit, cabinUnitLabel, roomUnit } from "../domain/cabin-price";
import {
  PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, listPrice, suggestProductCode, suggestServiceCode,
  type DayType, type Product, type ProductCategory, type ProductPrice, type Region, type Season, type Unit,
} from "../domain/catalog";
import { foldText, optionLabelOf, serviceBaseName } from "../domain/catalog-grid";
import { fmtDate } from "../domain/dates";
import { lowPrice } from "../domain/price-edit";
import { serviceName } from "../domain/quote-auto";
import { stdIndex, type StdPrice, type StdRate, type TransportRoute, type VehicleType } from "../domain/transport";
import { NUM_ERROR, readNum, readNumber, showNum, type NumKind } from "../num-text";
import {
  TEMPLATE_COLUMNS, exportTemplateRows, type Existing, type ExportCell, type TabSummary, type TemplateBook, type TemplateColumn, type SimpleTab, type TemplateRow, type TemplateSheet, type TemplateTab,
} from "./catalog-template";
import { plainText } from "./parse";

export const SIMPLE_TABS: readonly SimpleTab[] = ["ROOMS", "SERVICES", "ROUTES"];
export type { SimpleTab };
export const SIMPLE_NAMES: Record<SimpleTab, string> = { ROOMS: "Phòng & cabin", SERVICES: "Dịch vụ khác", ROUTES: "Xe" };
export type SimpleBook = Partial<Record<SimpleTab, TemplateSheet>>;
export interface SimpleIssue { level: "error" | "warning"; tab: SimpleTab; row?: number; message: string }

export const FIXED_SEATS = [7, 16, 29, 35, 45] as const;
const seatCol = (s: number) => `giá trọn ${s} chỗ`;
const SERVICE_CATS = PRODUCT_CATEGORIES.filter((c) => !["HOTEL", "CRUISE", "TRANSPORT"].includes(c));
const PRICE_COLS: { key: string; season: Season; dayType: DayType }[] = [
  { key: "thường", season: "NORMAL", dayType: "ALL" }, { key: "cuối tuần", season: "NORMAL", dayType: "WEEKEND" },
  { key: "cao điểm", season: "PEAK", dayType: "ALL" }, { key: "tết", season: "TET", dayType: "ALL" },
];

const NOTE_COL: TemplateColumn = { key: "ghi chú", help: "Chỉ để đọc: phần giá sửa trên app (USD, theo số khách)" };
/** Các ô lúc xuất + mã dịch vụ (JSON) — cột ẩn, xem đầu file */
const ORIGIN_COL: TemplateColumn = { key: "_goc", hidden: true };

export const SIMPLE_COLUMNS: Record<SimpleTab, TemplateColumn[]> = {
  ROOMS: [
    { key: "ncc", required: true, help: "Tên khách sạn / tàu như trong app (trùng tên thì ghi mã NCC)" }, { key: "loại phòng", required: true, help: "Hạng phòng / loại cabin; chưa có = thêm mới" },
    { key: "tính theo", help: "Tàu trọn chuyến: Khách · Cabin 2 khách · Cabin 3 khách. Trống = giữ nguyên" },
    ...PRICE_COLS.map((c): TemplateColumn => ({ key: c.key, type: "number", help: `Giá ${SEASON_LABEL[c.season].toLowerCase()} (VND), trống = giữ nguyên` })),
    { key: "từ ngày", required: true, type: "date" }, { key: "đến ngày", required: true, type: "date", help: "Sửa ô này = đổi hạn của khung giá đó" },
    NOTE_COL, ORIGIN_COL,
  ],
  SERVICES: [
    { key: "loại", required: true, ref: "loai_dich_vu" as TemplateColumn["ref"] }, { key: "tên", required: true, help: "Chưa có tên này = thêm mới" },
    { key: "vùng", ref: "vung" as TemplateColumn["ref"], help: "Trống = giữ nguyên / mọi vùng" }, { key: "tính theo", help: "Khách · Cả đoàn · Ngày · 2 khách / chiếc" },
    { key: "giá vốn", type: "number", help: "VND, trống = giữ nguyên" }, { key: "ncc", help: "Tên NCC cung cấp, trống = giữ nguyên" },
    { key: "giá từ ngày", type: "date", help: "Giữ nguyên = sửa giá đang có; ghi ngày muộn hơn = giá mới áp dụng từ ngày đó" },
    NOTE_COL, ORIGIN_COL,
  ],
  ROUTES: [
    { key: "tuyến", required: true, help: "Chưa có tên này = thêm mới" }, { key: "vùng", ref: "vung" as TemplateColumn["ref"] }, { key: "km", type: "number", help: "Giá báo = km × đơn giá của miền" },
    { key: "số chỗ tối đa", type: "number", help: "Vd 16 với nội thị Sapa" },
    ...FIXED_SEATS.map((s): TemplateColumn => ({ key: seatCol(s), type: "number", help: "Có giá trọn thì tuyến không tính theo km" })),
    ORIGIN_COL,
  ],
};
export const SIMPLE_LISTS: [string, readonly string[]][] = [["loai_dich_vu", SERVICE_CATS.map((c) => PRODUCT_CATEGORY_LABEL[c])], ["vung", REGIONS.map((r) => REGION_LABEL[r])]];

/** Một tuyến xe cần ghi */
export interface RouteOp { id?: string; name: string; region?: Region; km?: number; maxSeats?: number; /** Tuyến đang ngưng → dùng lại */ active?: true; prices: { vehicleTypeId: string; price: number }[] }
export interface RouteCtx { routes: TransportRoute[]; vehicles: VehicleType[]; rates: StdRate[]; prices: StdPrice[] }

const key = (s: string) => foldText(s).replace(/[—–·-]+/g, " ").replace(/\s+/g, " ").trim();
const isRoom = (p: Product) => p.category === "HOTEL" || p.category === "CRUISE";
const roomLabel = (p: Product) => optionLabelOf(p, serviceBaseName(p.name, p.optionLabel)) || p.name;
/** Tên phòng trên sheet; NCC có 2 phòng đang dùng trùng tên thì kèm mã để phân biệt */
function roomNames(products: Product[]): Map<string, string> {
  const groups = new Map<string, Product[]>();
  for (const p of products) if (p.active && isRoom(p) && p.supplierId) { const k = `${p.supplierId}|${key(roomLabel(p))}`; groups.set(k, [...(groups.get(k) ?? []), p]); }
  return new Map([...groups.values()].flatMap((g) => g.map((p) => [p.id, g.length > 1 ? `${roomLabel(p)} [${p.code}]` : roomLabel(p)] as const)));
}
/** Loại xe ứng với cột giá trọn: xe thường (tự chọn theo số khách) đúng số chỗ */
const vehicleOf = (vs: VehicleType[], seats: number) => vs.find((v) => v.active && v.autoPick && v.seats === seats) ?? vs.find((v) => v.active && v.seats === seats);
/**
 * Dòng giá ứng với một cột giá phòng trong cùng khung ngày. Cột “thường”: có giá riêng ngày thường thì là dòng đó (giá đang áp dụng T2–T5), không thì giá mọi ngày.
 * Xuất và nhập phải cùng chọn một dòng — trước đây xuất dòng sau cùng, nhập sửa dòng đầu tiên → file không sửa gì vẫn đổi giá.
 */
function slotRows<T>(rows: T[], c: (typeof PRICE_COLS)[number], of: (x: T) => { season: unknown; dayType: unknown; cost: unknown }): T[] {
  const at = (d: DayType) => rows.filter((x) => of(x).season === c.season && of(x).dayType === d);
  const weekday = c.key === "thường" ? at("WEEKDAY") : [];
  // Trùng giá (nhiều dòng cùng khung): giá cao hơn đứng trước, như lúc báo giá — không theo thứ tự đọc từ DB
  return (weekday.length ? weekday : at(c.dayType)).sort((a, b) => Number(of(b).cost) - Number(of(a).cost));
}
const seasonText = (x: { season: unknown; dayType?: unknown }) => `${SEASON_LABEL[x.season as Season]}${x.dayType === "WEEKEND" ? " cuối tuần" : ""}`;
const plainPrice = (x: ProductPrice) => !x.supplierId && (x.paxType ?? "ALL") === "ALL" && x.minPax == null && x.maxPax == null && (x.currency ?? "VND") === "VND";

function perText(p: Product) {
  if (p.perPax && p.perPax > 1) return `${p.perPax} khách / chiếc`;
  return p.unit === "ITEM" ? "Cả đoàn" : p.unit === "DAY" ? "Ngày" : ["PAX", "TICKET", "MEAL"].includes(p.unit) ? "Khách" : UNIT_LABEL[p.unit];
}
/** Đơn vị giá của phòng / cabin; tàu chưa chọn đơn vị → trống */
const roomPer = (p: Product) => (p.unit === "ROOM_NIGHT" ? (p.category === "CRUISE" ? "Cabin / đêm" : "Phòng / đêm") : asksCabinUnit(p) && p.perPax ? cabinUnitLabel(p.perPax) : "");
/** "Khách" → 1, "Cabin 2 khách" → 2, "Cabin" → 2 */
function parseCabin(t: string): number | undefined {
  const k = key(t), m = k.match(/^cabin(?: (\d+)(?: khach)?)?$/);
  const n = k === "khach" ? 1 : m ? Number(m[1] ?? 2) : 0;
  return n >= 1 && n <= 10 ? n : undefined;
}
function parsePer(t: string, cat: ProductCategory): { unit: Unit; perPax: number | null } | undefined {
  const k = key(t);
  const n = k.match(/^(\d+) khach/);
  if (n && Number(n[1]) >= 1 && Number(n[1]) <= 500) return { unit: "ITEM", perPax: Number(n[1]) };
  if (["khach", "ve", "suat", "bua"].includes(k)) return { unit: cat === "TICKET" ? "TICKET" : cat === "MEAL" ? "MEAL" : "PAX", perPax: null };
  if (["ca doan", "lan", "doan"].includes(k)) return { unit: "ITEM", perPax: null };
  if (k === "ngay") return { unit: "DAY", perPax: null };
  return undefined;
}

/** Chữ của ô như lúc đọc lại từ file */
const cellText = (v: ExportCell | undefined) => (v === null || v === undefined ? "" : typeof v === "number" ? String(v) : plainText(v));
const originCell = (tab: SimpleTab, row: Record<string, ExportCell>, code: string): string =>
  JSON.stringify({ _: code, ...Object.fromEntries(SIMPLE_COLUMNS[tab].filter((c) => c !== NOTE_COL && c !== ORIGIN_COL && cellText(row[c.key])).map((c) => [c.key, cellText(row[c.key])])) });

// ---------------- Xuất ----------------

export function exportSimpleRows(ex: Existing, rc: RouteCtx, today: string): Record<SimpleTab, Record<string, ExportCell>[]> {
  const count = new Map<string, number>();
  for (const s of ex.suppliers) count.set(key(s.name), (count.get(key(s.name)) ?? 0) + 1);
  const sup = new Map(ex.suppliers.map((s) => [s.id, count.get(key(s.name))! > 1 ? s.code : s.name]));
  const byProduct = new Map<string, ProductPrice[]>();
  for (const x of ex.prices) if (plainPrice(x)) byProduct.set(x.productId, [...(byProduct.get(x.productId) ?? []), x]);
  const linked = new Map(ex.links.filter((l) => l.active && l.preferred).map((l) => [l.productId, sup.get(l.supplierId)]));
  const names = roomNames(ex.products);
  const vi = (a: string, b: string) => a.localeCompare(b, "vi");
  const usd = new Map<string, ProductPrice[]>(), byPax = new Map<string, ProductPrice[]>();
  for (const x of ex.prices) if (!x.supplierId && x.validTo >= today) {
    if (x.currency === "USD") usd.set(x.productId, [...(usd.get(x.productId) ?? []), x]);
    else if (x.minPax != null || x.maxPax != null) byPax.set(x.productId, [...(byPax.get(x.productId) ?? []), x]);
  }
  const few = (xs: string[]) => { const u = [...new Set(xs)]; return u.slice(0, 4).join(", ") + (u.length > 4 ? "…" : ""); };
  const usdNote = (id: string, from: string, to: string) => { const xs = (usd.get(id) ?? []).filter((x) => x.validFrom <= to && x.validTo >= from); return xs.length ? `Giá USD ${few(xs.map((x) => showNum(Number(x.cost), "USD")))}: sửa ở hồ sơ NCC` : null; };
  const ROOMS = ex.products.filter((p) => p.active && isRoom(p) && p.supplierId && sup.has(p.supplierId)).flatMap((p) => {
    const groups = new Map<string, ProductPrice[]>();
    for (const x of byProduct.get(p.id) ?? []) if (x.validTo >= today) { const k = `${x.validFrom}|${x.validTo}`; groups.set(k, [...(groups.get(k) ?? []), x]); }
    const spans = new Map<string, Record<string, ExportCell>>();
    for (const [k, xs] of groups) {
      const costs = PRICE_COLS.flatMap((c) => { const x = slotRows(xs, c, (y) => y)[0]; return x ? [[c.key, Number(x.cost)] as const] : []; });
      if (costs.length) spans.set(k, { ncc: sup.get(p.supplierId!)!, "loại phòng": names.get(p.id)!, "tính theo": roomPer(p) || null, "từ ngày": xs[0].validFrom, "đến ngày": xs[0].validTo, ...Object.fromEntries(costs) });
    }
    const y = today.slice(0, 4);
    const rows: Record<string, ExportCell>[] = spans.size ? [...spans.values()].sort((a, b) => String(a["từ ngày"]).localeCompare(String(b["từ ngày"]))) : [{ ncc: sup.get(p.supplierId!)!, "loại phòng": names.get(p.id)!, "tính theo": roomPer(p) || null, "từ ngày": `${y}-01-01`, "đến ngày": `${y}-12-31` }];
    return rows.map((x): Record<string, ExportCell> => ({ ...x, "ghi chú": usdNote(p.id, String(x["từ ngày"]), String(x["đến ngày"])), _goc: originCell("ROOMS", x, p.code ?? "") }));
  }).sort((a, b) => vi(String(a.ncc), String(b.ncc)) || vi(String(a["loại phòng"]), String(b["loại phòng"])));
  const SERVICES = ex.products.filter((p) => p.active && SERVICE_CATS.includes(p.category)).map((p) => ({ p, now: listPrice(byProduct.get(p.id) ?? [], p.unit, today) })).map(({ p, now }) => ({
    loại: PRODUCT_CATEGORY_LABEL[p.category], tên: serviceName(p), vùng: p.region ? REGION_LABEL[p.region] : null, "tính theo": perText(p),
    "giá vốn": now ? Number(now.cost) : null,
    ncc: (p.supplierId ? sup.get(p.supplierId) : linked.get(p.id)) ?? null,
    "giá từ ngày": now?.validFrom ?? null,
    "ghi chú": byPax.has(p.id) ? `Theo số khách: ${few(byPax.get(p.id)!.map((x) => `${x.maxPax == null ? `từ ${x.minPax}` : `${x.minPax ?? 1}–${x.maxPax}`} khách ${showNum(Number(x.cost), "VND")}`))}, sửa trên app` : usdNote(p.id, today, "9999-12-31"),
    code: p.code ?? "",
  })).map(({ code, ...x }): Record<string, ExportCell> & { loại: string; tên: string } => ({ ...x, _goc: originCell("SERVICES", x, code) })).sort((a, b) => vi(a.loại, b.loại) || vi(a.tên, b.tên));
  const ROUTES = rc.routes.filter((r) => r.active).map((r) => {
    const row: Record<string, ExportCell> & { tuyến: string } = {
      tuyến: r.name, vùng: r.region ? REGION_LABEL[r.region] : null, km: r.km ?? null, "số chỗ tối đa": r.maxSeats ?? null,
      ...Object.fromEntries(FIXED_SEATS.map((s) => [seatCol(s), rc.prices.find((x) => x.routeId === r.id && x.price && x.vehicleTypeId === vehicleOf(rc.vehicles, s)?.id)?.price ?? null])),
    };
    return Object.assign(row, { _goc: originCell("ROUTES", row, r.code) });
  }).sort((a, b) => vi(String(a.vùng), String(b.vùng)) || vi(a.tuyến, b.tuyến));
  return { ROOMS, SERVICES, ROUTES };
}

// ---------------- Nhập ----------------

export interface SimpleExpand { book: TemplateBook; issues: SimpleIssue[]; routes: RouteOp[]; routeTab?: TabSummary; /** Số dòng đã đọc của từng sheet */ read: Partial<Record<SimpleTab, number>> }

export function expandSimple(simple: SimpleBook, base: TemplateBook, ex: Existing, rc: RouteCtx, today: string): SimpleExpand {
  const issues: SimpleIssue[] = [];
  const book: TemplateBook = { ...base };
  const read: SimpleExpand["read"] = {};
  if (SIMPLE_TABS.some((t) => simple[t]) && (base.PRODUCTS || base.RATES || base.SUPPLIER_PRODUCTS)) {
    issues.push({ level: "error", tab: "ROOMS", message: "File trộn mẫu cũ (PRODUCTS / RATES) với mẫu mới, chỉ dùng một loại" });
    return { book, issues, routes: [], read };
  }
  const rowsOf = (tab: SimpleTab) => {
    const sh = simple[tab];
    if (!sh) return [];
    read[tab] = sh.rows.length;
    const missing = SIMPLE_COLUMNS[tab].filter((c) => c.required && !sh.headers.includes(c.key)).map((c) => c.key);
    if (missing.length) { issues.push({ level: "error", tab, row: 1, message: `Thiếu cột: ${missing.join(", ")}` }); return []; }
    return sh.rows;
  };
  const fail = (tab: SimpleTab, r: TemplateRow, message: string) => { issues.push({ level: "error", tab, row: Number(r.__row), message }); return undefined; };
  const warn = (tab: SimpleTab, r: TemplateRow, message: string) => { issues.push({ level: "warning", tab, row: Number(r.__row), message }); };
  /** Trống → null; sai / ngoài khoảng → undefined + lỗi. Chỉ giá nhận 0 (miễn phí) */
  const num = (tab: SimpleTab, r: TemplateRow, k: string, kind: NumKind = "VND", max = 1e12): number | null | undefined => {
    const t = (r[k] ?? "").trim(), raw = readNumber(t);
    // Tiền tính bằng công thức có thể ra số lẻ: làm tròn 2 số như cột trong DB (nhập lại không báo đổi)
    const v = kind === "VND" && typeof raw === "number" ? Math.round(raw * 100) / 100 : readNum(t, kind);
    if (v === null) return null;
    if (v === undefined || v > max || (kind !== "VND" && v <= 0)) return fail(tab, r, `${k} “${t}” không hợp lệ. ${v === undefined ? NUM_ERROR[kind] : `Từ ${kind === "INT" ? 1 : "trên 0"} đến ${max.toLocaleString("vi-VN")}`}`);
    const low = kind === "VND" ? lowPrice(v) : undefined;
    return low ? fail(tab, r, `${k}: ${low}`) : v;
  };
  const regionOf = (tab: SimpleTab, r: TemplateRow): Region | null | undefined => {
    const t = (r["vùng"] ?? "").trim();
    if (!t) return null;
    return REGIONS.find((x) => x === t.toUpperCase() || key(REGION_LABEL[x]) === key(t)) ?? fail(tab, r, `Vùng “${t}” không có (${REGIONS.map((x) => REGION_LABEL[x]).join(" · ")})`);
  };
  /** Ô lúc xuất của dòng (cột ẩn). Dòng gõ thêm, mẫu trống, file cũ → undefined: chạy theo giá trị trong ô */
  const originOf = (tab: SimpleTab, r: TemplateRow) => {
    if (!r._goc) return undefined;
    let o: Record<string, string>;
    try { o = JSON.parse(r._goc); } catch { return undefined; }
    if (!o || typeof o !== "object" || !o._) return undefined;
    const same = (k: string) => {
      const [a, b] = [r[k] ?? "", o[k] ?? ""].map((x) => String(x).trim());
      return a === b || (SIMPLE_COLUMNS[tab].find((c) => c.key === k)?.type === "number" ? !!a && !!b && readNumber(a) === readNumber(b) : plainText(a) === plainText(b));
    };
    return { code: o._, cells: o, same, untouched: SIMPLE_COLUMNS[tab].every((c) => c === NOTE_COL || c === ORIGIN_COL || same(c.key)) };
  };
  const okDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

  // NCC trong app + NCC mới ở tab SUPPLIERS của cùng file
  const sups = new Map<string, { code: string; id?: string; cityCode?: string; region?: string }[]>();
  const cityCode = new Map(ex.cities.map((c) => [c.id, c.code]));
  const codes = new Set(ex.suppliers.map((s) => s.code.toUpperCase()));
  const addSup = (name: string, x: { code: string; id?: string; cityCode?: string; region?: string }) => { for (const k of new Set([key(name), key(x.code)])) sups.set(k, [...(sups.get(k) ?? []), x]); };
  for (const s of ex.suppliers) addSup(s.name, { code: s.code, id: s.id, cityCode: s.cityId ? cityCode.get(s.cityId) : undefined, region: s.region });
  for (const r of base.SUPPLIERS?.rows ?? []) if (r.code && r.name && !codes.has(r.code.toUpperCase())) addSup(r.name, { code: r.code.toUpperCase(), cityCode: r.city_code, region: r.region });
  const supplierOf = (tab: SimpleTab, r: TemplateRow) => {
    const t = (r.ncc ?? "").trim();
    const hit = sups.get(key(t)) ?? [];
    if (hit.length === 1) return hit[0];
    return fail(tab, r, hit.length ? `Có ${hit.length} NCC tên “${t}”, ghi mã NCC thay cho tên` : `Chưa có NCC “${t}”`);
  };

  const products: TemplateRow[] = [], links: TemplateRow[] = [];
  const rates = new Map<string, Record<string, ExportCell>[]>();
  /** Mã dịch vụ → sheet của nó: bảng chênh lệch hiện theo sheet người dùng mở */
  const tabOf = new Map<string, SimpleTab>();
  const byCode = new Map(ex.products.map((p) => [p.code ?? "", p]));
  const taken = ex.products.map((p) => p.code ?? "");
  const svcTaken = ex.products.map((p) => p.serviceCode ?? "");
  const old = exportTemplateRows({ ...ex, prices: ex.prices.filter((x) => !x.supplierId) }).RATES;
  const oldRates = new Map<string, Record<string, ExportCell>[]>();
  for (const r of old) oldRates.set(String(r.product_code), [...(oldRates.get(String(r.product_code)) ?? []), r]);
  /** Dòng giá của dịch vụ (chép để sửa) — chỉ đưa vào RATES khi thực sự đổi */
  const editRates = (code: string) => rates.get(code) ?? (oldRates.get(code) ?? []).map((x) => ({ ...x }));
  const plain = (x: Record<string, ExportCell>) => x.pax_type === "ALL" && x.min_pax === null && x.max_pax === null && x.currency === "VND";
  /** Dịch vụ đang ngưng mà file ghi tới → dùng lại (không thì báo đã nhập mà dịch vụ vẫn không hiện) */
  const revive = (tab: SimpleTab, r: TemplateRow, p: Product) => {
    if (p.active || !p.code || products.some((x) => x.code === p.code)) return;
    products.push({
      __row: r.__row, __tab: tab, code: p.code, service_code: p.serviceCode ?? p.code, category: p.category, name_vi: serviceBaseName(p.name, p.optionLabel), option_label: p.optionLabel ?? "", unit: p.unit,
      ...(p.supplierId ? { supplier_code: ex.suppliers.find((s) => s.id === p.supplierId)?.code ?? "" } : {}), active: "TRUE",
    } as TemplateRow);
  };
  const staleNote = (was: string, now: number) => `app vừa được sửa thành ${showNum(now, "VND")} (lúc xuất file: ${showNum(readNumber(was), "VND") || "trống"}), file sẽ ghi đè`;

  // ---- Phòng & cabin ----
  const rooms = new Map<string, { code: string; p?: Product }>();
  // Tên trơn mà NCC có nhiều phòng đang dùng cùng tên (file xuất kèm [mã]) → không biết phòng nào, không được tạo thêm phòng nữa
  const roomDup = new Map<string, number>();
  for (const p of ex.products) if (p.active && isRoom(p) && p.supplierId) { const k = `${p.supplierId}|${key(roomLabel(p))}`; roomDup.set(k, (roomDup.get(k) ?? 0) + 1); }
  const names = roomNames(ex.products);
  const roomsBySup = new Map<string, Product[]>();
  for (const p of ex.products) if (isRoom(p) && p.supplierId) {
    roomsBySup.set(p.supplierId, [...(roomsBySup.get(p.supplierId) ?? []), p]);
    const k = `${p.supplierId}|${key(names.get(p.id) ?? roomLabel(p))}`;
    if (p.code && (p.active || !rooms.has(k))) rooms.set(k, { code: p.code, p });
  }
  const newSvc = new Map<string, string>();
  const seenRoom = new Set<string>();
  const roomPers = new Map<string, number>();
  const roomRows = rowsOf("ROOMS");
  const spanKey = (ncc: string, label: string, from: string, to: string) => `${key(ncc)}|${key(label)}|${from}|${to}`;
  const spansInFile = new Set(roomRows.map((r) => spanKey(r.ncc ?? "", r["loại phòng"] ?? "", (r["từ ngày"] ?? "").trim(), (r["đến ngày"] ?? "").trim())));
  for (const r of roomRows) {
    const was = originOf("ROOMS", r);
    if (was?.untouched) continue;
    const s = supplierOf("ROOMS", r);
    const label = (r["loại phòng"] ?? "").trim();
    if (!label) fail("ROOMS", r, "Thiếu loại phòng");
    const from = (r["từ ngày"] ?? "").trim(), to = (r["đến ngày"] ?? "").trim();
    const dated = okDate(from) && okDate(to);
    if (!dated) fail("ROOMS", r, "Từ ngày / đến ngày phải là ngày (yyyy-mm-dd)");
    else if (to < from) fail("ROOMS", r, "Đến ngày trước từ ngày");
    // Vẫn là phòng lúc xuất. Khung ngày khác lúc xuất mà khung cũ còn dòng riêng trong file → dòng chép thêm, tính như dòng mới
    const [gf, gt] = [was?.cells["từ ngày"] ?? "", was?.cells["đến ngày"] ?? ""];
    const own = !!was && was.same("ncc") && was.same("loại phòng");
    const kept = own && was.same("từ ngày") && was.same("đến ngày");
    const moved = own && !kept && dated && gf <= to && gt >= from && !spansInFile.has(spanKey(r.ncc, label, gf, gt));
    const costs = PRICE_COLS.map((c) => ((kept || moved) && was!.same(c.key) ? null : num("ROOMS", r, c.key)));
    if (!s || !label || !dated || to < from || costs.includes(undefined)) continue;
    const rk = `${s.id ?? s.code}|${key(label)}`;
    if (seenRoom.has(`${rk}|${from}|${to}`)) { fail("ROOMS", r, `“${label}” lặp lại cùng giai đoạn`); continue; }
    seenRoom.add(`${rk}|${from}|${to}`);
    const known = own ? byCode.get(was.code) : undefined;
    let room = known?.code && isRoom(known) ? { code: known.code, p: known } : rooms.get(rk);
    if (!known && (roomDup.get(rk) ?? 0) > 1) { fail("ROOMS", r, `Có ${roomDup.get(rk)} phòng tên “${label}” của NCC này — xuất lại file để có mã đi kèm tên`); continue; }
    if (!room) {
      const like = s.id ? roomsBySup.get(s.id)?.[0] : undefined;
      const types = ex.suppliers.find((x) => x.id === s.id)?.types ?? (base.SUPPLIERS?.rows.find((x) => x.code?.toUpperCase() === s.code)?.types ?? "").split(",");
      const cat: ProductCategory = like?.category ?? (types.some((t) => t.trim() === "CRUISE") && !types.some((t) => t.trim() === "HOTEL") ? "CRUISE" : "HOTEL");
      const baseName = like ? serviceBaseName(like.name, like.optionLabel) : (ex.suppliers.find((x) => x.id === s.id)?.name ?? base.SUPPLIERS?.rows.find((x) => x.code?.toUpperCase() === s.code)?.name ?? s.code);
      let svc = like?.serviceCode ?? newSvc.get(s.code);
      if (!svc) { svc = suggestServiceCode(cat, baseName, svcTaken); svcTaken.push(svc); newSvc.set(s.code, svc); }
      const code = suggestProductCode(svc, label, undefined, taken);
      taken.push(code);
      room = { code };
      rooms.set(rk, room);
      const fresh = roomUnit(cat, like);
      const cities = like?.cityIds?.map((id) => cityCode.get(id)).filter(Boolean).join(",") || s.cityCode || "";
      products.push({ __row: r.__row, __tab: "ROOMS", code, service_code: svc, category: cat, name_vi: baseName, option_label: label, unit: fresh.unit, per_pax: fresh.perPax ? String(fresh.perPax) : "", city_codes: cities, region: like?.region ?? s.region ?? "", supplier_code: s.code } as TemplateRow);
    }
    const p = room.p, filled = PRICE_COLS.filter((_, i) => costs[i] !== null);
    if (p && !own) revive("ROOMS", r, p);
    else if (p && !p.active) warn("ROOMS", r, `“${label}” đang ngưng trong app, sửa giá không làm phòng dùng lại`);
    const usd = p ? ex.prices.find((x) => x.productId === p.id && !x.supplierId && x.currency === "USD" && x.validFrom <= to && x.validTo >= from && filled.some((c) => c.season === x.season)) : undefined;
    if (usd) { fail("ROOMS", r, `“${label}” đang có giá USD ${showNum(Number(usd.cost), "USD")} trong khung ngày này, sửa ở hồ sơ NCC`); continue; }
    // Đơn vị giá của tàu: một loại cabin một đơn vị, dòng không sửa ô này thì bỏ qua
    const perRaw = own && was.same("tính theo") ? "" : (r["tính theo"] ?? "").trim();
    if (perRaw && !(p && key(perRaw) === key(roomPer(p)))) {
      const code = room.code, target = products.find((x) => x.code === code), n = parseCabin(perRaw);
      const cruise = (p?.category ?? target?.category) === "CRUISE", nightly = /^(phong|cabin)\s*\/?\s*dem$/.test(key(perRaw));
      if (!cruise ? !nightly : !n || (p && !asksCabinUnit(p))) { fail("ROOMS", r, cruise && p && !asksCabinUnit(p) ? `“${label}” đang tính giá theo đêm, đổi cách tính ở trang dịch vụ` : `Tính theo “${perRaw}” không rõ (${cruise ? "Khách · Cabin 2 khách" : "khách sạn luôn là Phòng / đêm"})`); continue; }
      if (cruise && n) {
        if ((roomPers.get(code) ?? n) !== n) { fail("ROOMS", r, `“${label}” ghi hai cách tính giá khác nhau trong file`); continue; }
        roomPers.set(code, n);
        if (target) Object.assign(target, { unit: "PAX", per_pax: String(n) });
        else if (p) products.push({ __row: r.__row, __tab: "ROOMS", code, service_code: p.serviceCode ?? code, category: p.category, name_vi: serviceBaseName(p.name, p.optionLabel), option_label: p.optionLabel ?? "", unit: p.unit, per_pax: String(n), supplier_code: s.code } as TemplateRow);
      }
    }
    const list = editRates(room.code);
    const at = (f: string, t: string) => list.filter((x) => plain(x) && x.valid_from === f && x.valid_to === t);
    let changed = false;
    // Chỉ sửa vài ô mà khung lúc xuất đã bị đổi / xoá trong app: ghi tiếp sẽ ra khung giá thiếu ô
    if (kept && !at(from, to).length && PRICE_COLS.some((c) => was!.cells[c.key])) { fail("ROOMS", r, `“${label}”: khung giá ${fmtDate(from)} – ${fmtDate(to)} không còn trong app, xuất lại file mới`); continue; }
    if (!at(from, to).length) {
      // Khung mới trong file: đổi ngày của khung đang có (khung cũ không còn trong file), hay là khung thêm vào?
      const same = (x: Record<string, ExportCell>) => plain(x) && x.valid_from === from && filled.some((c) => c.season === x.season && (x.day_type === c.dayType || (c.key === "thường" && x.day_type === "WEEKDAY")));
      const others = [...new Set(list.filter(same).map((x) => String(x.valid_to)))];
      const target = moved && at(gf, gt).length ? [gf, gt] : !own && others.length === 1 && !spansInFile.has(spanKey(r.ncc, label, from, others[0])) ? [from, others[0]] : undefined;
      if (target) {
        for (const x of at(target[0], target[1])) Object.assign(x, { valid_from: from, valid_to: to, __was: `${target[0]}|${target[1]}`, __row: r.__row });
        changed = true;
      } else if (others.length) { fail("ROOMS", r, `“${label}” đã có khung giá bắt đầu ${fmtDate(from)} (đến ${others.map((d) => fmtDate(d)).join(", ")}), hai khung cùng ngày bắt đầu thì app lấy giá cao hơn`); continue; }
    }
    PRICE_COLS.forEach((c, i) => {
      const cost = costs[i];
      if (cost === null || cost === undefined) return;
      const hits = slotRows(at(from, to), c, (x) => ({ season: x.season, dayType: x.day_type, cost: x.cost })), hit = hits[0];
      if (!hit) list.push({ product_code: room!.code, season: c.season, valid_from: from, valid_to: to, day_type: c.dayType, pax_type: "ALL", min_pax: null, max_pax: null, currency: "VND", cost, __row: r.__row });
      else if (hits.some((x) => Number(x.cost) === cost)) return; // trùng giá: ghi đúng một trong các giá đang có = không đổi
      else {
        const was0 = was?.cells[c.key];
        if (kept && Number(hit.cost) !== (readNumber(was0 ?? "") ?? NaN)) warn("ROOMS", r, `“${label}” ${c.key}: ${staleNote(was0 ?? "", Number(hit.cost))}`);
        Object.assign(hit, { cost, __row: r.__row });
        // Trùng giá mà người dùng ghi số khác hẳn: chỉ giữ số mới, không thì app vẫn lấy dòng cao hơn
        for (const x of hits.slice(1)) list.splice(list.indexOf(x), 1);
      }
      changed = true;
    });
    if (changed) { rates.set(room.code, list); tabOf.set(room.code, "ROOMS"); }
  }

  // ---- Dịch vụ khác ----
  // Cùng tên ở nhiều vùng (guide miền Bắc / miền Trung) là các dịch vụ khác nhau; trùng hẳn tên + vùng thì ghép theo thứ tự xuất
  const services = new Map<string, Product[]>();
  const svcKey = (c: string, name: string, region?: string | null) => `${c}|${key(name)}|${region ?? ""}`;
  for (const p of [...ex.products].sort((a, b) => Number(b.active) - Number(a.active))) if (SERVICE_CATS.includes(p.category)) {
    const k = svcKey(p.category, serviceName(p), p.region);
    const l = services.get(k) ?? [];
    if (p.active || !l.length) services.set(k, [...l, p]);
  }
  const usedSvc = new Set<Product>();
  const seenSvc = new Set<string>();
  const svcRows = new Map<string, number>();
  const catOf = (t: string) => SERVICE_CATS.find((c) => c === t.toUpperCase() || key(PRODUCT_CATEGORY_LABEL[c]) === key(t));
  const exact = (cat: string, name: string, region: string) => `${cat}|${name}|${key(region)}`;
  const serviceRows = rowsOf("SERVICES").map((r) => ({ r, was: originOf("SERVICES", r) }));
  /** Dòng của file xuất, tên không đổi → đúng dịch vụ lúc xuất, không phải dò theo tên */
  const exported = new Map<TemplateRow, Product>();
  for (const { r, was } of serviceRows) {
    const p = was && ["loại", "tên", "vùng"].every(was.same) ? byCode.get(was.code) : undefined;
    if (p && !usedSvc.has(p)) { exported.set(r, p); usedSvc.add(p); }
    const k = exact(catOf((r["loại"] ?? "").trim()) ?? "", (r["tên"] ?? "").trim(), (r["vùng"] ?? "").trim());
    svcRows.set(k, (svcRows.get(k) ?? 0) + 1);
  }
  for (const { r, was } of serviceRows) {
    if (was?.untouched) continue;
    const catText = (r["loại"] ?? "").trim(), name = (r["tên"] ?? "").trim(), found = exported.get(r);
    const cat = catOf(catText);
    if (!cat) fail("SERVICES", r, `Loại “${catText}” không có`);
    if (!name) fail("SERVICES", r, "Thiếu tên");
    const span = (r["giá từ ngày"] ?? "").trim(), newSpan = !found || !was!.same("giá từ ngày");
    const region = regionOf("SERVICES", r), cost = found && !newSpan && was!.same("giá vốn") ? null : num("SERVICES", r, "giá vốn");
    const sup = (r.ncc ?? "").trim() && !(found && was!.same("ncc")) ? supplierOf("SERVICES", r) : null;
    if (!cat || !name || region === undefined || cost === undefined || sup === undefined) continue;
    if (span && !okDate(span)) { fail("SERVICES", r, `Giá từ ngày “${span}” không phải ngày (yyyy-mm-dd)`); continue; }
    let p = found;
    if (!p) {
      // Không ghi vùng: nhận theo tên nếu chỉ có một dịch vụ tên đó
      const sameName = region ? [] : REGIONS.flatMap((x) => (services.has(svcKey(cat, name, x)) ? [svcKey(cat, name, x)] : []));
      let k = svcKey(cat, name, region);
      if (!services.has(k)) {
        if (sameName.length > 1) { fail("SERVICES", r, `Có ${sameName.length} dịch vụ tên “${name}” ở nhiều vùng, ghi thêm vùng`); continue; }
        if (sameName.length === 1) k = sameName[0];
        else if (region && services.has(svcKey(cat, name))) k = svcKey(cat, name);
      }
      const group = services.get(k) ?? [];
      const free = group.filter((x) => !usedSvc.has(x));
      if (group.length ? !free.length : seenSvc.has(k)) { fail("SERVICES", r, `“${name}” lặp lại trong sheet`); continue; }
      seenSvc.add(k);
      // Vài dịch vụ gần trùng tên (khác hoa thường / dấu): lấy đúng dịch vụ mang tên y như file
      const twins = free.filter((x) => plainText(serviceName(x)) === name);
      // Trùng hẳn tên + vùng: ghép theo thứ tự xuất — chỉ đúng khi file còn đủ các dòng đó
      const same = group.filter((x) => plainText(serviceName(x)) === name).length;
      if (same > 1 && (svcRows.get(exact(cat, name, (r["vùng"] ?? "").trim())) ?? 0) !== same) { fail("SERVICES", r, `App có ${same} dịch vụ cùng tên “${name}”, file không đủ ${same} dòng nên không biết dòng nào — đổi tên trong app hoặc xuất lại file`); continue; }
      p = twins[0] ?? free[0];
      if (p) { usedSvc.add(p); revive("SERVICES", r, p); }
    } else if (!p.active) warn("SERVICES", r, `“${name}” đang ngưng trong app, sửa giá không làm dịch vụ dùng lại`);
    const perRaw = found && was!.same("tính theo") ? "" : (r["tính theo"] ?? "").trim();
    const per = !perRaw || (p && key(perRaw) === key(perText(p))) ? null : parsePer(perRaw, cat);
    if (per === undefined) { fail("SERVICES", r, `Tính theo “${perRaw}” không rõ (Khách · Cả đoàn · Ngày · 2 khách / chiếc)`); continue; }
    if (p && !p.code) { fail("SERVICES", r, `“${name}” chưa có mã trong app, mở dịch vụ bấm Sửa rồi Lưu một lần`); continue; }
    let code = p?.code ?? "";
    if (!p) {
      code = suggestServiceCode(cat, name, [...svcTaken, ...taken]);
      svcTaken.push(code); taken.push(code);
      const u = per ?? parsePer(cat === "GUIDE" ? "ngày" : "khách", cat)!;
      products.push({ __row: r.__row, __tab: "SERVICES", code, service_code: code, category: cat, name_vi: name, unit: u.unit, region: region ?? "", per_pax: u.perPax ? String(u.perPax) : "" } as TemplateRow);
    } else if (per || (region && region !== p.region)) {
      const row = products.find((x) => x.code === code) ?? ({ __row: r.__row, __tab: "SERVICES", code, service_code: p.serviceCode ?? code, category: cat, name_vi: serviceBaseName(p.name, p.optionLabel), option_label: p.optionLabel ?? "" } as TemplateRow);
      Object.assign(row, { unit: per?.unit ?? p.unit, region: region ?? p.region ?? "", ...(per ? { per_pax: per.perPax ? String(per.perPax) : "" } : {}) });
      if (!products.includes(row)) products.push(row);
    }
    if (cost !== null) {
      const list = editRates(code), edited = () => { rates.set(code, list); tabOf.set(code, "SERVICES"); };
      const add = (from: string, to: string) => { list.push({ product_code: code, season: "NORMAL", valid_from: from, valid_to: to, day_type: "ALL", pax_type: "ALL", min_pax: null, max_pax: null, currency: "VND", cost, __row: r.__row }); edited(); };
      // File ghi khung giá lúc xuất → so với đúng khung đó (nhập lại sau ngày đổi giá không ghi giá cũ lên khung mới)
      const std = p ? ex.prices.filter((x) => x.productId === p.id && !x.supplierId) : [], own = std.filter(plainPrice);
      const y = Number(today.slice(0, 4));
      // Vài giá cùng ngày bắt đầu (khác ngày kết thúc / mùa): ưu tiên đúng dòng đang xuất hôm nay
      const cur = p ? listPrice(own, p.unit, today) : undefined;
      const now = !p || !span || cur?.validFrom === span ? cur : listPrice(own.filter((x) => x.validFrom === span), p.unit, span);
      const usd = std.find((x) => x.currency === "USD" && x.validTo >= today);
      if (usd && !own.length) { fail("SERVICES", r, `“${name}” đang có giá USD ${showNum(Number(usd.cost), "USD")}, sửa trên app`); continue; }
      if (std.some((x) => (x.minPax != null || x.maxPax != null) && x.validTo >= today)) warn("SERVICES", r, `“${name}” có giá theo số khách: file chỉ sửa giá chung, giá theo số khách sửa trên app`);
      if (now) {
        if (Number(now.cost) !== cost) {
          const at = (x: Record<string, ExportCell>) => plain(x) && x.season === now.season && x.day_type === now.dayType && x.valid_from === now.validFrom && x.valid_to === now.validTo;
          const hits = list.filter(at).sort((a, b) => Number(b.cost) - Number(a.cost)), hit = hits[0];
          if (hit && !hits.some((x) => Number(x.cost) === cost)) {
            const was0 = was?.cells["giá vốn"];
            if (found && !newSpan && Number(hit.cost) !== (readNumber(was0 ?? "") ?? NaN)) warn("SERVICES", r, `“${name}”: ${staleNote(was0 ?? "", Number(hit.cost))}`);
            Object.assign(hit, { cost, __row: r.__row });
            for (const x of hits.slice(1)) list.splice(list.indexOf(x), 1);
            edited();
          }
        }
      } else if (!own.length) add(span || `${y}-01-01`, `${Math.max(y + 1, Number((span || today).slice(0, 4)))}-12-31`);
      else if (found && newSpan && span > (was!.cells["giá từ ngày"] ?? "")) {
        // Ghi ngày muộn hơn = giá mới từ ngày đó; dòng cũ giữ nguyên, dòng bắt đầu muộn hơn tự thắng
        const cover = listPrice(own, p!.unit, span);
        if (Number(cover?.cost) !== cost) add(span, cover && cover.validFrom <= span && cover.validTo >= span ? cover.validTo : `${span.slice(0, 4)}-12-31`);
      } else { fail("SERVICES", r, found && newSpan ? `“${name}”: giá từ ngày sớm hơn giá đang có, sửa trên app` : `“${name}”: khung giá từ ${span} không còn trong app — xuất lại file mới hoặc xoá ô “giá từ ngày” để sửa giá hiện tại`); continue; }
    }
    if (sup && !p?.supplierId) {
      const l = p && sup.id ? ex.links.find((x) => x.productId === p.id && x.supplierId === sup.id) : undefined;
      if (!l?.active || !l.preferred) links.push({ __row: r.__row, __tab: "SERVICES", supplier_code: sup.code, product_code: code, preferred: "TRUE", active: "TRUE" } as TemplateRow);
    } else if (sup && p?.supplierId && sup.id !== p.supplierId) warn("SERVICES", r, `“${name}” là dịch vụ riêng của NCC khác, không đổi NCC`);
  }

  const sheet = (tab: TemplateTab, rows: TemplateRow[]) => { if (rows.length) book[tab] = { headers: TEMPLATE_COLUMNS[tab].map((c) => c.key), rows }; };
  sheet("PRODUCTS", products);
  sheet("SUPPLIER_PRODUCTS", links);
  sheet("RATES", [...rates.values()].flat().map((x) => Object.fromEntries(Object.entries({ __row: "0", __tab: tabOf.get(String(x.product_code))!, ...x }).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)])) as TemplateRow));

  // ---- Xe ----
  const routes: RouteOp[] = [];
  let routeTab: TabSummary | undefined;
  if (simple.ROUTES) {
    routeTab = { create: 0, update: 0, unchanged: 0, deactivate: 0, changes: [] };
    const byName = new Map<string, TransportRoute>();
    // Thứ tự ưu tiên thấp → cao: tên khác, tên chính của tuyến ngưng, tên chính của tuyến đang dùng
    for (const r of rc.routes) for (const n of r.aliases) if (!byName.has(key(n)) || r.active) byName.set(key(n), r);
    for (const r of rc.routes) if (!r.active && !byName.get(key(r.name))?.active) byName.set(key(r.name), r);
    for (const r of rc.routes) if (r.active) byName.set(key(r.name), r);
    const std = stdIndex(rc.rates, rc.prices);
    const seen = new Set<string>();
    for (const r of rowsOf("ROUTES")) {
      const was = originOf("ROUTES", r), own = !!was?.same("tuyến"), name = (r["tuyến"] ?? "").trim();
      const hit = (own ? rc.routes.find((x) => x.code === was!.code) : undefined) ?? byName.get(key(name));
      const id = hit?.id ?? key(name);
      if (name && seen.has(id)) { fail("ROUTES", r, `Tuyến “${name}” lặp lại trong sheet`); continue; }
      seen.add(id);
      if (was?.untouched) { routeTab.unchanged++; continue; }
      if (!name) { fail("ROUTES", r, "Thiếu tên tuyến"); continue; }
      /** Ô không sửa so với lúc xuất = giữ nguyên */
      const cell = (k: string, kind?: NumKind, max?: number) => (own && was!.same(k) ? null : num("ROUTES", r, k, kind, max));
      const region = own && was!.same("vùng") ? null : regionOf("ROUTES", r), km = cell("km", "KM", 20_000), max = cell("số chỗ tối đa", "INT", 100);
      const costs = FIXED_SEATS.map((s) => cell(seatCol(s)));
      if (region === undefined || km === undefined || max === undefined || costs.includes(undefined)) continue;
      if (!hit && !region) { fail("ROUTES", r, `Tuyến mới “${name}” phải ghi vùng`); continue; }
      const op: RouteOp = { id: hit?.id, name: hit?.name ?? name, prices: [] };
      const fields: { field: string; from: string; to: string }[] = [];
      const set = (field: string, from: unknown, to: unknown) => fields.push({ field, from: from == null ? "" : String(from), to: String(to) });
      const vnd = (n?: number) => (n === undefined ? "" : showNum(n, "VND"));
      if (region && region !== hit?.region) { op.region = region; set("vùng", hit?.region ? REGION_LABEL[hit.region] : "", REGION_LABEL[region]); }
      if (km !== null && km !== (hit?.km ?? null)) { op.km = km; set("km", showNum(hit?.km, "KM"), showNum(km, "KM")); }
      if (max !== null && max !== (hit?.maxSeats ?? null)) { op.maxSeats = max; set("số chỗ tối đa", hit?.maxSeats, max); }
      FIXED_SEATS.forEach((s, i) => {
        const cost = costs[i];
        if (cost === null || cost === undefined) return;
        const v = vehicleOf(rc.vehicles, s);
        if (!v) { fail("ROUTES", r, `App chưa có loại xe ${s} chỗ`); return; }
        const cur = hit ? rc.prices.find((x) => x.routeId === hit.id && x.vehicleTypeId === v.id)?.price : undefined, was0 = was?.cells[seatCol(s)];
        if (Number(cur) === cost) return;
        if (own && cur !== undefined && cur !== readNumber(was0 ?? "")) warn("ROUTES", r, `“${name}” ${seatCol(s)}: ${staleNote(was0 ?? "", cur)}`);
        op.prices.push({ vehicleTypeId: v.id, price: cost });
        set(seatCol(s), vnd(cur), vnd(cost));
      });
      // Tuyến đang tính theo km mà file ghi giá trọn cho vài loại xe: các loại xe còn lại chép giá đang tính, không thì chúng rơi về giá nhà xe
      if (hit && op.prices.length && !std.isFixed(hit.id)) {
        const after = { ...hit, km: op.km ?? hit.km, region: op.region ?? hit.region, maxSeats: op.maxSeats ?? hit.maxSeats };
        const rest = rc.vehicles.flatMap((v) => { const price = v.active && !op.prices.some((x) => x.vehicleTypeId === v.id) ? std.price(after, v) : undefined; return price === undefined ? [] : [{ v, price }]; });
        for (const x of rest) op.prices.push({ vehicleTypeId: x.v.id, price: x.price });
        set("cách tính", "theo km", `giá trọn${rest.length ? `, giữ ${rest.map((x) => `${x.v.name} ${vnd(x.price)}`).join(" · ")}` : ""}`);
      }
      if (hit && !hit.active && !own) { op.active = true; set("trạng thái", "Ngưng", "Đang dùng"); }
      if (hit && !fields.length) { routeTab.unchanged++; continue; }
      routes.push(op);
      routeTab[hit ? "update" : "create"]++;
      if (routeTab.changes.length < 50) routeTab.changes.push({ row: Number(r.__row), key: op.name, kind: hit ? "update" : "create", fields });
    }
  }
  return { book, issues, routes, routeTab, read };
}
