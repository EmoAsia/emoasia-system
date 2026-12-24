/**
 * Ba sheet dịch vụ gọn của mẫu danh mục (CATALOG.md): Phòng & cabin · Dịch vụ khác · Xe — không mã, nhận ra theo tên.
 * Phần thuần: hai sheet đầu dịch thành dòng PRODUCTS / SUPPLIER_PRODUCTS / RATES cho `planTemplateImport`; sheet Xe thành kế hoạch riêng.
 * Ô trống = giữ nguyên, không xoá gì.
 */
import {
  PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, listPrice, suggestProductCode, suggestServiceCode,
  type DayType, type Product, type ProductCategory, type ProductPrice, type Region, type Season, type Unit,
} from "../domain/catalog";
import { foldText, optionLabelOf, serviceBaseName } from "../domain/catalog-grid";
import { serviceName } from "../domain/quote-auto";
import { type StdPrice, type TransportRoute, type VehicleType } from "../domain/transport";
import {
  TEMPLATE_COLUMNS, exportTemplateRows, type Existing, type ExportCell, type TabSummary, type TemplateBook, type TemplateColumn, type TemplateRow, type TemplateSheet, type TemplateTab,
} from "./catalog-template";
import { plainText } from "./parse";

export const SIMPLE_TABS = ["ROOMS", "SERVICES", "ROUTES"] as const;
export type SimpleTab = (typeof SIMPLE_TABS)[number];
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

export const SIMPLE_COLUMNS: Record<SimpleTab, TemplateColumn[]> = {
  ROOMS: [
    { key: "ncc", required: true, help: "Tên khách sạn / tàu như trong app (trùng tên thì ghi mã NCC)" }, { key: "loại phòng", required: true, help: "Hạng phòng / loại cabin; chưa có = thêm mới" },
    ...PRICE_COLS.map((c): TemplateColumn => ({ key: c.key, type: "number", help: `Giá ${SEASON_LABEL[c.season].toLowerCase()} / phòng / đêm (VND), trống = giữ nguyên` })),
    { key: "từ ngày", required: true, type: "date" }, { key: "đến ngày", required: true, type: "date" },
  ],
  SERVICES: [
    { key: "loại", required: true, ref: "loai_dich_vu" as TemplateColumn["ref"] }, { key: "tên", required: true, help: "Chưa có tên này = thêm mới" },
    { key: "vùng", ref: "vung" as TemplateColumn["ref"], help: "Trống = giữ nguyên / mọi vùng" }, { key: "tính theo", help: "Khách · Cả đoàn · Ngày · 2 khách / chiếc" },
    { key: "giá vốn", type: "number", help: "VND, trống = giữ nguyên" }, { key: "ncc", help: "Tên NCC cung cấp, trống = giữ nguyên" },
    { key: "giá từ ngày", type: "date", help: "Khung giá đang xuất bắt đầu từ ngày này — giữ nguyên để sửa đúng khung giá đó" },
  ],
  ROUTES: [
    { key: "tuyến", required: true, help: "Chưa có tên này = thêm mới" }, { key: "vùng", ref: "vung" as TemplateColumn["ref"] }, { key: "km", type: "number", help: "Giá báo = km × đơn giá của miền" },
    { key: "số chỗ tối đa", type: "number", help: "Vd 16 với nội thị Sapa" },
    ...FIXED_SEATS.map((s): TemplateColumn => ({ key: seatCol(s), type: "number", help: "Có giá trọn thì tuyến không tính theo km" })),
  ],
};
export const SIMPLE_LISTS: [string, readonly string[]][] = [["loai_dich_vu", SERVICE_CATS.map((c) => PRODUCT_CATEGORY_LABEL[c])], ["vung", REGIONS.map((r) => REGION_LABEL[r])]];

/** Một tuyến xe cần ghi */
export interface RouteOp { id?: string; name: string; region?: Region; km?: number; maxSeats?: number; prices: { vehicleTypeId: string; price: number }[] }
export interface RouteCtx { routes: TransportRoute[]; vehicles: VehicleType[]; prices: StdPrice[] }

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
function slotPrice<T>(rows: T[], c: (typeof PRICE_COLS)[number], of: (x: T) => { season: unknown; dayType: unknown }): T | undefined {
  const at = (d: DayType) => rows.find((x) => of(x).season === c.season && of(x).dayType === d);
  return (c.key === "thường" ? at("WEEKDAY") : undefined) ?? at(c.dayType);
}
const plainPrice = (x: ProductPrice) => !x.supplierId && (x.paxType ?? "ALL") === "ALL" && x.minPax == null && x.maxPax == null && (x.currency ?? "VND") === "VND";

function perText(p: Product) {
  if (p.perPax && p.perPax > 1) return `${p.perPax} khách / chiếc`;
  return p.unit === "ITEM" ? "Cả đoàn" : p.unit === "DAY" ? "Ngày" : ["PAX", "TICKET", "MEAL"].includes(p.unit) ? "Khách" : UNIT_LABEL[p.unit];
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
  const ROOMS = ex.products.filter((p) => p.active && isRoom(p) && p.supplierId && sup.has(p.supplierId)).flatMap((p) => {
    const groups = new Map<string, ProductPrice[]>();
    for (const x of byProduct.get(p.id) ?? []) if (x.validTo >= today) { const k = `${x.validFrom}|${x.validTo}`; groups.set(k, [...(groups.get(k) ?? []), x]); }
    const spans = new Map<string, Record<string, ExportCell>>();
    for (const [k, xs] of groups) {
      const costs = PRICE_COLS.flatMap((c) => { const x = slotPrice(xs, c, (y) => y); return x ? [[c.key, Number(x.cost)] as const] : []; });
      if (costs.length) spans.set(k, { ncc: sup.get(p.supplierId!)!, "loại phòng": names.get(p.id)!, "từ ngày": xs[0].validFrom, "đến ngày": xs[0].validTo, ...Object.fromEntries(costs) });
    }
    const y = today.slice(0, 4);
    return spans.size ? [...spans.values()].sort((a, b) => String(a["từ ngày"]).localeCompare(String(b["từ ngày"]))) : [{ ncc: sup.get(p.supplierId!)!, "loại phòng": names.get(p.id)!, "từ ngày": `${y}-01-01`, "đến ngày": `${y}-12-31` }];
  }).sort((a, b) => vi(String(a.ncc), String(b.ncc)) || vi(String(a["loại phòng"]), String(b["loại phòng"])));
  const SERVICES = ex.products.filter((p) => p.active && SERVICE_CATS.includes(p.category)).map((p) => ({ p, now: listPrice(byProduct.get(p.id) ?? [], p.unit, today) })).map(({ p, now }) => ({
    loại: PRODUCT_CATEGORY_LABEL[p.category], tên: serviceName(p), vùng: p.region ? REGION_LABEL[p.region] : null, "tính theo": perText(p),
    "giá vốn": now ? Number(now.cost) : null,
    ncc: (p.supplierId ? sup.get(p.supplierId) : linked.get(p.id)) ?? null,
    "giá từ ngày": now?.validFrom ?? null,
  })).sort((a, b) => vi(a.loại, b.loại) || vi(a.tên, b.tên));
  const ROUTES = rc.routes.filter((r) => r.active).map((r) => ({
    tuyến: r.name, vùng: r.region ? REGION_LABEL[r.region] : null, km: r.km ?? null, "số chỗ tối đa": r.maxSeats ?? null,
    ...Object.fromEntries(FIXED_SEATS.map((s) => [seatCol(s), rc.prices.find((x) => x.routeId === r.id && x.price && x.vehicleTypeId === vehicleOf(rc.vehicles, s)?.id)?.price ?? null])),
  })).sort((a, b) => vi(String(a.vùng), String(b.vùng)) || vi(a.tuyến, b.tuyến));
  return { ROOMS, SERVICES, ROUTES };
}

// ---------------- Nhập ----------------

export function expandSimple(simple: SimpleBook, base: TemplateBook, ex: Existing, rc: RouteCtx, today: string): { book: TemplateBook; issues: SimpleIssue[]; routes: RouteOp[]; routeTab?: TabSummary } {
  const issues: SimpleIssue[] = [];
  const book: TemplateBook = { ...base };
  if (SIMPLE_TABS.some((t) => simple[t]) && (base.PRODUCTS || base.RATES || base.SUPPLIER_PRODUCTS)) {
    issues.push({ level: "error", tab: "ROOMS", message: "File trộn mẫu cũ (PRODUCTS / RATES) với mẫu mới, chỉ dùng một loại" });
    return { book, issues, routes: [] };
  }
  const rowsOf = (tab: SimpleTab) => {
    const sh = simple[tab];
    if (!sh) return [];
    const missing = SIMPLE_COLUMNS[tab].filter((c) => c.required && !sh.headers.includes(c.key)).map((c) => c.key);
    if (missing.length) { issues.push({ level: "error", tab, row: 1, message: `Thiếu cột: ${missing.join(", ")}` }); return []; }
    return sh.rows;
  };
  const fail = (tab: SimpleTab, r: TemplateRow, message: string) => { issues.push({ level: "error", tab, row: Number(r.__row), message }); return undefined; };
  /** Số ≥ min; trống → null; sai → undefined + lỗi */
  const num = (tab: SimpleTab, r: TemplateRow, k: string, max = 1e12, zero = false, digits = 2): number | null | undefined => {
    const t = (r[k] ?? "").trim();
    if (!t) return null;
    const raw = Number(/^[1-9]\d{0,2}([.,]\d{3})+$/.test(t) ? t.replace(/[.,]/g, "") : t.replace(/\s/g, ""));
    const v = Math.round(raw * 10 ** digits) / 10 ** digits; // làm tròn như cột trong DB
    return Number.isFinite(v) && (v > 0 || (zero && v === 0)) && v <= max ? v : fail(tab, r, `${k} “${t}” không phải số hợp lệ`);
  };
  const regionOf = (tab: SimpleTab, r: TemplateRow): Region | null | undefined => {
    const t = (r["vùng"] ?? "").trim();
    if (!t) return null;
    return REGIONS.find((x) => x === t.toUpperCase() || key(REGION_LABEL[x]) === key(t)) ?? fail(tab, r, `Vùng “${t}” không có (${REGIONS.map((x) => REGION_LABEL[x]).join(" · ")})`);
  };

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
  const taken = ex.products.map((p) => p.code ?? "");
  const svcTaken = ex.products.map((p) => p.serviceCode ?? "");
  const old = exportTemplateRows({ ...ex, prices: ex.prices.filter((x) => !x.supplierId) }).RATES;
  const oldRates = new Map<string, Record<string, ExportCell>[]>();
  for (const r of old) oldRates.set(String(r.product_code), [...(oldRates.get(String(r.product_code)) ?? []), r]);
  /** Dòng giá của dịch vụ (chép để sửa) — chỉ đưa vào RATES khi thực sự đổi */
  const editRates = (code: string) => rates.get(code) ?? (oldRates.get(code) ?? []).map((x) => ({ ...x }));
  const plain = (x: Record<string, ExportCell>) => x.pax_type === "ALL" && x.min_pax === null && x.max_pax === null && x.currency === "VND";

  // ---- Phòng & cabin ----
  const rooms = new Map<string, { code: string }>();
  // Tên trơn mà NCC có nhiều phòng đang dùng cùng tên (file xuất kèm [mã]) → không biết phòng nào, không được tạo thêm phòng nữa
  const roomDup = new Map<string, number>();
  for (const p of ex.products) if (p.active && isRoom(p) && p.supplierId) { const k = `${p.supplierId}|${key(roomLabel(p))}`; roomDup.set(k, (roomDup.get(k) ?? 0) + 1); }
  const names = roomNames(ex.products);
  const roomsBySup = new Map<string, Product[]>();
  for (const p of ex.products) if (isRoom(p) && p.supplierId) {
    roomsBySup.set(p.supplierId, [...(roomsBySup.get(p.supplierId) ?? []), p]);
    const k = `${p.supplierId}|${key(names.get(p.id) ?? roomLabel(p))}`;
    if (p.code && (p.active || !rooms.has(k))) rooms.set(k, { code: p.code });
  }
  const newSvc = new Map<string, string>();
  const seenRoom = new Set<string>();
  for (const r of rowsOf("ROOMS")) {
    const s = supplierOf("ROOMS", r);
    const label = (r["loại phòng"] ?? "").trim();
    if (!label) fail("ROOMS", r, "Thiếu loại phòng");
    const from = (r["từ ngày"] ?? "").trim(), to = (r["đến ngày"] ?? "").trim();
    const okDate = [from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)));
    if (!okDate) fail("ROOMS", r, "Từ ngày / đến ngày phải là ngày (yyyy-mm-dd)");
    else if (to < from) fail("ROOMS", r, "Đến ngày trước từ ngày");
    const costs = PRICE_COLS.map((c) => num("ROOMS", r, c.key));
    if (!s || !label || !okDate || to < from || costs.includes(undefined)) continue;
    const rk = `${s.id ?? s.code}|${key(label)}`;
    if (seenRoom.has(`${rk}|${from}|${to}`)) { fail("ROOMS", r, `“${label}” lặp lại cùng giai đoạn`); continue; }
    seenRoom.add(`${rk}|${from}|${to}`);
    let room = rooms.get(rk);
    if ((roomDup.get(rk) ?? 0) > 1) { fail("ROOMS", r, `Có ${roomDup.get(rk)} phòng tên “${label}” của NCC này — xuất lại file để có mã đi kèm tên`); continue; }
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
      const cities = like?.cityIds?.map((id) => cityCode.get(id)).filter(Boolean).join(",") || s.cityCode || "";
      products.push({ __row: r.__row, code, service_code: svc, category: cat, name_vi: baseName, option_label: label, unit: "ROOM_NIGHT", city_codes: cities, region: like?.region ?? s.region ?? "", supplier_code: s.code } as TemplateRow);
    }
    const list = editRates(room.code);
    let changed = false;
    PRICE_COLS.forEach((c, i) => {
      const cost = costs[i];
      if (cost === null || cost === undefined) return;
      const hit = slotPrice(list.filter((x) => plain(x) && x.valid_from === from && x.valid_to === to), c, (x) => ({ season: x.season, dayType: x.day_type }));
      if (hit) { if (Number(hit.cost) !== cost) { hit.cost = cost; hit.__row = r.__row; changed = true; } return; }
      list.push({ product_code: room!.code, season: c.season, valid_from: from, valid_to: to, day_type: c.dayType, pax_type: "ALL", min_pax: null, max_pax: null, currency: "VND", cost, __row: r.__row });
      changed = true;
    });
    if (changed) rates.set(room.code, list);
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
  const serviceRows = rowsOf("SERVICES");
  for (const r of serviceRows) { const k = exact(catOf((r["loại"] ?? "").trim()) ?? "", (r["tên"] ?? "").trim(), (r["vùng"] ?? "").trim()); svcRows.set(k, (svcRows.get(k) ?? 0) + 1); }
  for (const r of serviceRows) {
    const catText = (r["loại"] ?? "").trim(), name = (r["tên"] ?? "").trim();
    const cat = catOf(catText);
    if (!cat) fail("SERVICES", r, `Loại “${catText}” không có`);
    if (!name) fail("SERVICES", r, "Thiếu tên");
    const region = regionOf("SERVICES", r), cost = num("SERVICES", r, "giá vốn", 1e12, true); // 0 = miễn phí
    const sup = (r.ncc ?? "").trim() ? supplierOf("SERVICES", r) : null;
    if (!cat || !name || region === undefined || cost === undefined || sup === undefined) continue;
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
    const p = twins[0] ?? free[0];
    if (p) usedSvc.add(p);
    const perRaw = (r["tính theo"] ?? "").trim();
    const per = !perRaw || (p && key(perRaw) === key(perText(p))) ? null : parsePer(perRaw, cat);
    if (per === undefined) { fail("SERVICES", r, `Tính theo “${perRaw}” không rõ (Khách · Cả đoàn · Ngày · 2 khách / chiếc)`); continue; }
    if (p && !p.code) { fail("SERVICES", r, `“${name}” chưa có mã trong app, mở dịch vụ bấm Sửa rồi Lưu một lần`); continue; }
    let code = p?.code ?? "";
    if (!p) {
      code = suggestServiceCode(cat, name, [...svcTaken, ...taken]);
      svcTaken.push(code); taken.push(code);
      const u = per ?? parsePer(cat === "GUIDE" ? "ngày" : "khách", cat)!;
      products.push({ __row: r.__row, code, service_code: code, category: cat, name_vi: name, unit: u.unit, region: region ?? "", per_pax: u.perPax ? String(u.perPax) : "" } as TemplateRow);
    } else if (per || (region && region !== p.region)) {
      const row = { __row: r.__row, code, service_code: p.serviceCode ?? code, category: cat, name_vi: serviceBaseName(p.name, p.optionLabel), option_label: p.optionLabel ?? "", unit: per?.unit ?? p.unit, region: region ?? p.region ?? "" } as TemplateRow;
      if (per) row.per_pax = per.perPax ? String(per.perPax) : "";
      products.push(row);
    }
    if (cost !== null) {
      const list = editRates(code);
      // File ghi khung giá lúc xuất → so với đúng khung đó (nhập lại sau ngày đổi giá không ghi giá cũ lên khung mới)
      const own = p ? ex.prices.filter((x) => x.productId === p.id && plainPrice(x)) : [];
      const span = (r["giá từ ngày"] ?? "").trim();
      // Vài giá cùng ngày bắt đầu (khác ngày kết thúc / mùa): ưu tiên đúng dòng đang xuất hôm nay
      const cur = p ? listPrice(own, p.unit, today) : undefined;
      const now = !p || !span || cur?.validFrom === span ? cur : listPrice(own.filter((x) => x.validFrom === span), p.unit, span);
      if (p && span && !now && own.length) { fail("SERVICES", r, `“${name}”: khung giá từ ${span} không còn trong app — xuất lại file mới hoặc xoá ô “giá từ ngày” để sửa giá hiện tại`); continue; }
      if (now) {
        if (Number(now.cost) !== cost) {
          const hit = list.find((x) => plain(x) && x.season === now.season && x.day_type === now.dayType && x.valid_from === now.validFrom && x.valid_to === now.validTo);
          if (hit) { hit.cost = cost; hit.__row = r.__row; rates.set(code, list); }
        }
      } else {
        const y = Number(today.slice(0, 4));
        list.push({ product_code: code, season: "NORMAL", valid_from: `${y}-01-01`, valid_to: `${y + 1}-12-31`, day_type: "ALL", pax_type: "ALL", min_pax: null, max_pax: null, currency: "VND", cost, __row: r.__row });
        rates.set(code, list);
      }
    }
    if (sup && !p?.supplierId) {
      const l = p && sup.id ? ex.links.find((x) => x.productId === p.id && x.supplierId === sup.id) : undefined;
      if (!l?.active || !l.preferred) links.push({ __row: r.__row, supplier_code: sup.code, product_code: code, preferred: "TRUE", active: "TRUE" } as TemplateRow);
    } else if (sup && p?.supplierId && sup.id !== p.supplierId) issues.push({ level: "warning", tab: "SERVICES", row: Number(r.__row), message: `“${name}” là dịch vụ riêng của NCC khác, không đổi NCC` });
  }

  const sheet = (tab: TemplateTab, rows: TemplateRow[]) => { if (rows.length) book[tab] = { headers: TEMPLATE_COLUMNS[tab].map((c) => c.key), rows }; };
  sheet("PRODUCTS", products);
  sheet("SUPPLIER_PRODUCTS", links);
  sheet("RATES", [...rates.values()].flat().map((x) => Object.fromEntries(Object.entries({ __row: "0", ...x }).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)])) as TemplateRow));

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
    const seen = new Set<string>();
    for (const r of rowsOf("ROUTES")) {
      const name = (r["tuyến"] ?? "").trim();
      if (!name) { fail("ROUTES", r, "Thiếu tên tuyến"); continue; }
      const region = regionOf("ROUTES", r), km = num("ROUTES", r, "km", 100_000, false, 1), max = num("ROUTES", r, "số chỗ tối đa", 100);
      const costs = FIXED_SEATS.map((s) => num("ROUTES", r, seatCol(s)));
      if (region === undefined || km === undefined || max === undefined || costs.includes(undefined)) continue;
      const was = byName.get(key(name));
      const id = was?.id ?? key(name);
      if (seen.has(id)) { fail("ROUTES", r, `Tuyến “${name}” lặp lại trong sheet`); continue; }
      seen.add(id);
      if (!was && !region) { fail("ROUTES", r, `Tuyến mới “${name}” phải ghi vùng`); continue; }
      const op: RouteOp = { id: was?.id, name: was?.name ?? name, prices: [] };
      const fields: { field: string; from: string; to: string }[] = [];
      const set = (field: string, from: unknown, to: unknown) => fields.push({ field, from: from == null ? "" : String(from), to: String(to) });
      if (region && region !== was?.region) { op.region = region; set("vùng", was?.region ? REGION_LABEL[was.region] : "", REGION_LABEL[region]); }
      if (km !== null && km !== (was?.km ?? null)) { op.km = km; set("km", was?.km, km); }
      if (max !== null && max !== (was?.maxSeats ?? null)) { op.maxSeats = max; set("số chỗ tối đa", was?.maxSeats, max); }
      FIXED_SEATS.forEach((s, i) => {
        const cost = costs[i];
        if (cost === null || cost === undefined) return;
        const v = vehicleOf(rc.vehicles, s);
        if (!v) { fail("ROUTES", r, `App chưa có loại xe ${s} chỗ`); return; }
        const cur = was ? rc.prices.find((x) => x.routeId === was.id && x.vehicleTypeId === v.id)?.price : undefined;
        if (Number(cur) !== cost) { op.prices.push({ vehicleTypeId: v.id, price: cost }); set(seatCol(s), cur, cost); }
      });
      if (was && !fields.length) { routeTab.unchanged++; continue; }
      routes.push(op);
      routeTab[was ? "update" : "create"]++;
      if (routeTab.changes.length < 50) routeTab.changes.push({ row: Number(r.__row), key: op.name, kind: was ? "update" : "create", fields: was ? fields : undefined });
    }
  }
  return { book, issues, routes, routeTab };
}
