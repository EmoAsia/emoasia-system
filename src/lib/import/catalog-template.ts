/**
 * Import danh mục theo mẫu chuẩn (D22 GĐ3, docs/CATALOG.md §5) — phần thuần: đọc các tab đã chuyển thành chữ,
 * kiểm tra, so với dữ liệu hiện có và lập kế hoạch ghi. Không đụng DB (writer ở catalog-template-write.ts).
 */
import { serviceBaseName } from "@/lib/domain/catalog-grid";
import {
  DAY_TYPES, DAY_TYPE_LABEL, PAX_TYPES, PAX_TYPE_LABEL, PRODUCT_CATEGORIES, isAutoPriced, PRODUCT_CODE_RE, REGIONS, SEASONS, SEASON_LABEL, UNITS, overlappingPrices, uncoveredRanges,
  type DayType, type PaxType, type Product, type ProductPrice, type Season, type Supplier, type SupplierProduct,
} from "../domain/catalog";
import type { City } from "../domain/city";
import { addDays, fmtDate } from "../domain/dates";
import { showNum } from "../num-text";
import {
  CONTACT_ROLES, PAYMENT_METHODS, SUPPLIER_CODE_RE, SUPPLIER_STATUSES, SUPPLIER_TYPES, type SupplierContact, type SupplierContract,
} from "../domain/suppliers";
import { plainText } from "./parse";

// ---------------- Định nghĩa mẫu (một nguồn cho đọc, Tải mẫu, Xuất) ----------------

export const TEMPLATE_TABS = ["SUPPLIERS", "CONTACTS", "CONTRACTS", "PRODUCTS", "SUPPLIER_PRODUCTS", "RATES"] as const;
export type TemplateTab = (typeof TEMPLATE_TABS)[number];
export const TEMPLATE_TAB_LABEL: Record<TemplateTab, string> = {
  SUPPLIERS: "Nhà cung cấp", CONTACTS: "Người liên hệ", CONTRACTS: "Hợp đồng", PRODUCTS: "Dịch vụ", SUPPLIER_PRODUCTS: "NCC ↔ dịch vụ", RATES: "Giá",
};

/** Danh sách chọn ở tab _REF (khoá → giá trị) */
export const REF_LISTS = {
  region: REGIONS,
  supplier_type: SUPPLIER_TYPES,
  status: SUPPLIER_STATUSES,
  currency: ["VND", "USD"],
  payment_method: PAYMENT_METHODS,
  contact_role: CONTACT_ROLES,
  category: PRODUCT_CATEGORIES,
  unit: UNITS,
  season: SEASONS,
  day_type: DAY_TYPES,
  pax_type: PAX_TYPES,
  bool: ["TRUE", "FALSE"],
} as const;
export type RefList = keyof typeof REF_LISTS | "city_code";

export interface TemplateColumn {
  key: string;
  required?: boolean;
  /** Danh sách chọn (data validation khi Tải mẫu) */
  ref?: RefList;
  /** Kiểu ô khi xuất */
  type?: "date" | "number";
  /** Giải thích ngắn (tab HUONG_DAN) */
  help?: string;
  /** Cột app tự ghi, ẩn trong file */
  hidden?: boolean;
}

const C = (key: string, o: Omit<TemplateColumn, "key"> = {}): TemplateColumn => ({ key, ...o });

export const TEMPLATE_COLUMNS: Record<TemplateTab, TemplateColumn[]> = {
  SUPPLIERS: [
    C("code", { required: true, help: "Mã NCC, vd HTL-HANOI-SAMPLEA — không đổi sau khi tạo" }),
    C("name", { required: true, help: "Tên giao dịch" }),
    C("types", { required: true, help: "Một hay nhiều loại, phân cách dấu phẩy (xem _REF)" }),
    C("status", { ref: "status", help: "ACTIVE (mặc định) · DRAFT · INACTIVE · BLOCKED" }),
    C("legal_name"), C("tax_code"),
    C("city_code", { ref: "city_code" }),
    C("region", { ref: "region", help: "Trống = suy từ thành phố" }),
    C("address"), C("website"),
    C("currency", { ref: "currency" }),
    C("payment_method", { ref: "payment_method" }),
    C("payment_days", { type: "number", help: "Trả trước: số ngày trước ngày dùng. Sau dịch vụ / cuối tháng: số ngày sau" }), C("deposit_pct", { type: "number" }), C("rating", { type: "number", help: "1–5" }),
    C("star", { type: "number", help: "Hạng sao khách sạn / du thuyền 1–6" }),
    C("note"),
  ],
  CONTACTS: [
    C("supplier_code", { required: true, help: "Mỗi NCC có trong tab: thay toàn bộ người liên hệ" }),
    C("name", { required: true }),
    C("role", { ref: "contact_role" }),
    C("phone"), C("email"), C("whatsapp"),
    C("is_primary", { ref: "bool" }),
    C("note"),
  ],
  CONTRACTS: [
    C("code", { required: true, help: "Vd {mã NCC}-2027" }),
    C("supplier_code", { required: true }),
    C("valid_from", { required: true, type: "date" }), C("valid_to", { required: true, type: "date" }),
    C("title"),
    C("currency", { ref: "currency" }),
    C("file_url"), C("cancellation_policy"), C("child_policy"),
    C("active", { ref: "bool" }),
    C("note"),
  ],
  PRODUCTS: [
    C("code", { required: true, help: "Mã lựa chọn, vd TRN-HANOI-HALONG-16S" }),
    C("service_code", { required: true, help: "Mã dịch vụ gom các lựa chọn, vd TRN-HANOI-HALONG" }),
    C("category", { required: true, ref: "category" }),
    C("name_vi", { required: true, help: "Tên dịch vụ (không kèm lựa chọn)" }),
    C("option_label", { help: "16 chỗ, Deluxe Double… trống nếu chỉ 1 lựa chọn" }),
    C("unit", { required: true, ref: "unit" }),
    C("city_codes", { help: "Phân cách dấu phẩy: HANOI,HA_LONG" }),
    C("region", { ref: "region", help: "Trống = suy từ thành phố" }),
    C("supplier_code", { help: "Bắt buộc với HOTEL, CRUISE (dịch vụ của một NCC)" }),
    C("vehicle_seats", { type: "number" }), C("vehicle_type"), C("km", { type: "number" }), C("per_pax", { type: "number", help: "Số khách / 1 đơn vị giá (thuyền 2 khách)" }),
    C("name_en"), C("description_en"), C("rule_note"),
    C("active", { ref: "bool" }),
  ],
  SUPPLIER_PRODUCTS: [
    C("supplier_code", { required: true }),
    C("product_code", { required: true }),
    C("preferred", { ref: "bool", help: "Tối đa 1 NCC ưu tiên / dịch vụ" }),
    C("supplier_ref", { help: "Mã / tên dịch vụ bên NCC" }),
    C("active", { ref: "bool" }),
    C("note"),
  ],
  RATES: [
    C("product_code", { required: true, help: "Mỗi cặp (dịch vụ, NCC) có trong tab: thay toàn bộ dòng giá của cặp đó" }),
    C("supplier_code", { help: "Trống = giá chuẩn; có = giá riêng của NCC" }),
    C("contract_code"),
    C("season", { ref: "season" }),
    C("valid_from", { required: true, type: "date" }), C("valid_to", { required: true, type: "date" }),
    C("day_type", { ref: "day_type" }),
    C("pax_type", { ref: "pax_type" }),
    C("min_pax", { type: "number" }), C("max_pax", { type: "number" }),
    C("currency", { ref: "currency" }),
    C("cost", { required: true, type: "number" }),
    C("vat_included", { ref: "bool" }),
    C("note"),
  ],
};

// ---------------- Đầu vào / kết quả ----------------

/** Ba sheet gọn (catalog-simple.ts) */
export type SimpleTab = "ROOMS" | "SERVICES" | "ROUTES";
/** Một dòng đã đọc: cột → chữ (đã trim; ngày yyyy-mm-dd; TRUE/FALSE) + số dòng trên sheet. `__tab`: dòng dịch từ sheet gọn nào; `__was`: khung giá cũ "từ|đến" khi file đổi ngày của khung */
export type TemplateRow = Record<string, string> & { __row: string; __tab?: string; __was?: string };
export interface TemplateSheet { headers: string[]; rows: TemplateRow[] }
export type TemplateBook = Partial<Record<TemplateTab, TemplateSheet>>;

export interface Existing {
  suppliers: Supplier[];
  contacts: SupplierContact[];
  contracts: SupplierContract[];
  products: Product[];
  links: SupplierProduct[];
  prices: ProductPrice[];
  cities: City[];
}

export interface TemplateIssue { level: "error" | "warning"; tab: TemplateTab | SimpleTab | "FILE"; row?: number; message: string }
export interface FieldChange { field: string; from: string; to: string }
export interface TabSummary {
  create: number;
  update: number;
  unchanged: number;
  /** Dòng chuyển sang ngưng / chặn */
  deactivate: number;
  /** Mẫu thay đổi để xem trước (tối đa 50) */
  changes: { row?: number; key: string; kind: "create" | "update" | "deactivate"; fields?: FieldChange[] }[];
  /** Số dòng đã đọc trên sheet */
  read?: number;
}

type Vals = Record<string, unknown>;
export interface TemplatePlan {
  /** Theo sheet người dùng mở. Sheet gọn: đếm theo dòng của sheet, gộp mọi thay đổi của dòng đó */
  tabs: Partial<Record<TemplateTab | SimpleTab, TabSummary>>;
  issues: TemplateIssue[];
  ops: {
    suppliers: { code: string; id?: string; values: Vals }[];
    contacts: { supplierCode: string; rows: Vals[] }[];
    contracts: { code: string; id?: string; supplierCode: string; values: Vals }[];
    /** supplierCode: undefined = không đổi; null = bỏ NCC sở hữu */
    products: { code: string; id?: string; supplierCode?: string | null; values: Vals }[];
    links: { supplierCode: string; productCode: string; id?: string; values: Vals }[];
    rates: { productCode: string; supplierCode: string | null; rows: { contractCode?: string; values: Vals }[]; /** Giá trước → sau, để ghi nhật ký */ changes: { label: string; from: string; to: string }[] }[];
  };
}

// ---------------- Tiện ích đọc ô ----------------

const up = (s: string) => s.trim().toUpperCase();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const str = (v: unknown) => (v === undefined || v === null ? "" : Array.isArray(v) ? [...v].map(String).sort().join(",") : plainText(v));

class Ctx {
  issues: TemplateIssue[] = [];
  constructor(public tab: TemplateTab | SimpleTab, public row: number) {}
  err(m: string) { this.issues.push({ level: "error", tab: this.tab, row: this.row, message: m }); }
  warn(m: string) { this.issues.push({ level: "warning", tab: this.tab, row: this.row, message: m }); }
}

function reader(r: TemplateRow, c: Ctx) {
  const get = (k: string) => (r[k] ?? "").trim();
  return {
    get,
    has: (k: string) => k in r,
    req(k: string) {
      const v = get(k);
      if (!v) c.err(`Thiếu ${k}`);
      return v;
    },
    opt: (k: string) => get(k) || null,
    oneOf<T extends string>(k: string, list: readonly T[], def?: T): T | null {
      const v = up(get(k));
      if (!v) return def ?? null;
      if (!(list as readonly string[]).includes(v)) {
        c.err(`${k} “${get(k)}” không hợp lệ (${list.join(" · ")})`);
        return def ?? null;
      }
      return v as T;
    },
    num(k: string, o: { int?: boolean; min?: number; max?: number } = {}): number | null {
      const raw = get(k).replace(/\s/g, "");
      if (!raw) return null;
      // Chữ "850.000" / "1,500,000" là phân cách nghìn (ô số của Excel không ra dạng này — `numText`)
      const n = Number(/^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(raw) ? raw.replace(/[.,]/g, "") : raw);
      if (!Number.isFinite(n) || (o.int && !Number.isInteger(n)) || (o.min !== undefined && n < o.min) || (o.max !== undefined && n > o.max)) {
        c.err(`${k} “${get(k)}” không hợp lệ${o.min !== undefined || o.max !== undefined ? ` (${o.min ?? ""}–${o.max ?? ""})` : ""}`);
        return null;
      }
      return n;
    },
    bool(k: string, def: boolean | null): boolean | null {
      const v = up(get(k));
      if (!v) return def;
      if (["TRUE", "1", "YES", "Y", "X"].includes(v)) return true;
      if (["FALSE", "0", "NO", "N"].includes(v)) return false;
      c.err(`${k} “${get(k)}” phải là TRUE / FALSE`);
      return def;
    },
    date(k: string): string | null {
      const v = get(k);
      if (!v) { c.err(`Thiếu ${k}`); return null; }
      if (!validDate(v)) { c.err(`${k} “${v}” không phải ngày (yyyy-mm-dd)`); return null; }
      return v;
    },
  };
}

function checkHeaders(book: TemplateBook, issues: TemplateIssue[]) {
  for (const tab of TEMPLATE_TABS) {
    const sh = book[tab];
    if (!sh) continue;
    const cols = TEMPLATE_COLUMNS[tab];
    const known = new Set(cols.map((c) => c.key));
    const missing = cols.filter((c) => c.required && !sh.headers.includes(c.key)).map((c) => c.key);
    if (missing.length) issues.push({ level: "error", tab, message: `Thiếu cột bắt buộc: ${missing.join(", ")}` });
    const extra = sh.headers.filter((h) => h && !known.has(h));
    if (extra.length) issues.push({ level: "warning", tab, message: `Cột lạ (bỏ qua): ${extra.join(", ")}` });
  }
}

/** So các trường (chỉ những trường có trong `next`) */
function diff(prev: Vals, next: Vals): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [k, v] of Object.entries(next)) {
    const a = str(prev[k]);
    const b = str(v);
    // Cột numeric của Postgres đọc ra là chữ ("30.00") → so theo số
    const same = typeof v === "number" ? a !== "" && Number(a) === v : a === b;
    if (!same) out.push({ field: k, from: a, to: b });
  }
  return out;
}

const span = (v: Vals) => `${fmtDate(String(v.validFrom))} – ${fmtDate(String(v.validTo))}`;
/** "Thường cuối tuần 01/01/2027 – 31/12/2027" */
const rateLabel = (v: Vals) => [SEASON_LABEL[v.season as Season], v.dayType !== "ALL" ? DAY_TYPE_LABEL[v.dayType as DayType].toLowerCase() : "", (v.paxType ?? "ALL") !== "ALL" ? PAX_TYPE_LABEL[v.paxType as PaxType].toLowerCase() : "",
  v.minPax != null || v.maxPax != null ? `${v.minPax ?? 1}–${v.maxPax ?? "∞"} khách` : "", span(v)].filter(Boolean).join(" ");
const rateMoney = (v: Vals) => `${showNum(Number(v.cost), v.currency === "USD" ? "USD" : "VND")}${v.currency === "USD" ? " USD" : ""}`;
type RateRow = { row: number; values: Vals; was?: string };
export interface RateChange { row: number; label: string; from: string; to: string; /** Giá trước / sau cùng tiền tệ, để cảnh báo đổi quá nhiều */ jump?: [number, number]; next?: Vals }
/** So từng dòng giá theo khung (mùa, ngày, loại ngày, loại khách, cỡ đoàn, tiền tệ). Khung có vài dòng trùng: ghép dòng cùng giá trước, còn lại mới là đổi */
export function rateChanges(prev: Vals[], next: RateRow[]): RateChange[] {
  const id = (v: Vals, from: unknown = v.validFrom, to: unknown = v.validTo) => [v.season, from, to, v.dayType, v.paxType ?? "ALL", v.minPax ?? "", v.maxPax ?? "", v.currency ?? "VND"].join("|");
  const left = new Map<string, Vals[]>();
  for (const v of prev) left.set(id(v), [...(left.get(id(v)) ?? []), v]);
  const take = (k: string, cost?: number) => { const xs = left.get(k) ?? []; const i = cost === undefined ? (xs.length ? 0 : -1) : xs.findIndex((x) => Number(x.cost) === cost); return i < 0 ? undefined : xs.splice(i, 1)[0]; };
  const rest = next.filter((x) => x.was || !take(id(x.values), Number(x.values.cost)));
  const out = rest.map((x): RateChange => {
    const v = x.values, moved = x.was?.split("|"), old = moved ? take(id(v, moved[0], moved[1]), undefined) : take(id(v));
    const from = old ? `${rateMoney(old)}${moved ? ` (${span(old)})` : ""}` : "";
    return { row: x.row, label: rateLabel(v), from, to: rateMoney(v), next: v, ...(old && Number(old.cost) !== Number(v.cost) ? { jump: [Number(old.cost), Number(v.cost)] } : {}) };
  });
  for (const v of [...left.values()].flat()) out.push({ row: next.find((x) => x.row > 0)?.row ?? 0, label: rateLabel(v), from: rateMoney(v), to: "" });
  return out;
}

const emptySummary = (): TabSummary => ({ create: 0, update: 0, unchanged: 0, deactivate: 0, changes: [] });
const pushChange = (s: TabSummary, ch: TabSummary["changes"][number]) => { if (s.changes.length < 50) s.changes.push(ch); };

/** Bỏ trường có cột không nằm trong file (khi sửa: chỉ ghi đè cột có trong file) */
function onlyPresent(values: Vals, present: (col: string) => boolean, colOf: Record<string, string>): Vals {
  const o: Vals = {};
  for (const [k, v] of Object.entries(values)) if (present(colOf[k] ?? k)) o[k] = v;
  return o;
}

/** Tên gốc của dịch vụ (bỏ phần lựa chọn ở cuối: "X — 16 chỗ", "X – Deluxe") */
/** Tên dịch vụ = tên bỏ phần "— nhãn lựa chọn" (dùng chung với lưới lựa chọn) */
export const baseProductName = serviceBaseName;

// ---------------- Lập kế hoạch ----------------

export function planTemplateImport(book: TemplateBook, ex: Existing, today: string): TemplatePlan {
  const issues: TemplateIssue[] = [];
  checkHeaders(book, issues);
  const headerErr = new Set(issues.filter((i) => i.level === "error").map((i) => i.tab));
  const tabs: TemplatePlan["tabs"] = {};
  const ops: TemplatePlan["ops"] = { suppliers: [], contacts: [], contracts: [], products: [], links: [], rates: [] };
  const rowsOf = (tab: TemplateTab) => (headerErr.has(tab) ? [] : (book[tab]?.rows ?? []).filter((r) => Object.entries(r).some(([k, v]) => !k.startsWith("__") && String(v).trim())));
  /** Ghi 1 thay đổi: mẫu theo mã đếm vào tab của nó; dòng dịch từ sheet gọn thì gộp theo dòng của sheet đó */
  const simpleRows = new Map<string, TabSummary["changes"][number]>();
  const put = (tab: TemplateTab, r: Pick<TemplateRow, "__row" | "__tab">, key: string, kind: "create" | "update" | "deactivate", fields?: FieldChange[], n = 1) => {
    if (!r.__tab) { const s = tabs[tab]!; s[kind] += n; pushChange(s, { row: Number(r.__row), key, kind, fields }); return; }
    const at = `${r.__tab}|${r.__row}|${key}`, was = simpleRows.get(at);
    if (was) { was.fields = [...(was.fields ?? []), ...(fields ?? [])]; if (kind === "create") was.kind = kind; }
    else simpleRows.set(at, { row: Number(r.__row), key, kind, fields });
  };
  const cityByCode = new Map(ex.cities.map((c) => [c.code.toUpperCase(), c]));
  const supByCode = new Map(ex.suppliers.map((s) => [s.code.toUpperCase(), s]));
  const prodByCode = new Map(ex.products.filter((p) => p.code).map((p) => [p.code!.toUpperCase(), p]));
  const contractByCode = new Map(ex.contracts.map((c) => [c.code.toUpperCase(), c]));
  const supCodeOfId = new Map(ex.suppliers.map((s) => [s.id, s.code.toUpperCase()]));

  // Trạng thái sau khi nhập (để kiểm tra tham chiếu giữa các tab)
  const finalSup = new Map<string, { status: string }>(ex.suppliers.map((s) => [s.code.toUpperCase(), { status: s.status ?? (s.active ? "ACTIVE" : "INACTIVE") }]));
  const finalProd = new Map<string, { owner?: string; category: string; active: boolean; unit: string }>(
    ex.products.filter((p) => p.code).map((p) => [p.code!.toUpperCase(), { owner: p.supplierId ? supCodeOfId.get(p.supplierId) : undefined, category: p.category, active: p.active, unit: p.unit }]),
  );
  const finalContract = new Map<string, { supplier: string; from: string; to: string }>(
    ex.contracts.map((c) => [c.code.toUpperCase(), { supplier: supCodeOfId.get(c.supplierId) ?? "", from: c.validFrom, to: c.validTo }]),
  );

  // ---- SUPPLIERS ----
  if (book.SUPPLIERS) {
    const s = (tabs.SUPPLIERS = emptySummary());
    const seen = new Set<string>();
    const newNames = new Map<string, string>();
    const colOf: Record<string, string> = { legalName: "legal_name", taxCode: "tax_code", cityId: "city_code", paymentMethod: "payment_method", paymentDays: "payment_days", depositPct: "deposit_pct", active: "status" };
    for (const r of rowsOf("SUPPLIERS")) {
      const c = new Ctx("SUPPLIERS", Number(r.__row));
      const f = reader(r, c);
      const code = up(f.req("code"));
      if (code && !SUPPLIER_CODE_RE.test(code)) c.err(`Mã “${code}” sai quy ước (chữ in hoa, số, - _; tối đa 40 ký tự)`);
      if (code && seen.has(code)) c.err(`Mã ${code} trùng trong tab`);
      seen.add(code);
      const name = f.req("name");
      const types = f.get("types").split(",").map(up).filter(Boolean);
      if (!types.length) c.err("Thiếu types");
      for (const t of types) if (!(SUPPLIER_TYPES as readonly string[]).includes(t)) c.err(`Loại “${t}” không hợp lệ`);
      const status = f.oneOf("status", SUPPLIER_STATUSES, "ACTIVE")!;
      const cityCode = up(f.get("city_code"));
      const city = cityCode ? cityByCode.get(cityCode) : undefined;
      if (cityCode && !city) c.err(`Mã thành phố ${cityCode} không có (xem _REF)`);
      const region = f.oneOf("region", REGIONS) ?? city?.region ?? null;
      const values: Vals = {
        name, types: [...new Set(types)], status, active: status === "ACTIVE" || status === "DRAFT",
        legalName: f.opt("legal_name"), taxCode: f.opt("tax_code"), cityId: city?.id ?? null, region,
        address: f.opt("address"), website: f.opt("website"), currency: f.oneOf("currency", ["VND", "USD"] as const, "VND"),
        paymentMethod: f.oneOf("payment_method", PAYMENT_METHODS), paymentDays: f.num("payment_days", { int: true, min: 0, max: 365 }),
        depositPct: f.num("deposit_pct", { min: 0, max: 100 }), rating: f.num("rating", { int: true, min: 1, max: 5 }), star: f.num("star", { int: true, min: 1, max: 6 }), note: f.opt("note"),
      };
      issues.push(...c.issues);
      if (!code || c.issues.some((i) => i.level === "error")) continue;
      const old = supByCode.get(code);
      if (!old || plainText(old.name).toLowerCase() !== name.toLowerCase()) {
        const same = ex.suppliers.find((x) => x.code.toUpperCase() !== code && plainText(x.name).toLowerCase() === name.toLowerCase())?.code ?? newNames.get(name.toLowerCase());
        if (same) { issues.push({ level: "error", tab: "SUPPLIERS", row: c.row, message: `Tên “${name}” đã dùng cho NCC ${same}` }); continue; }
        newNames.set(name.toLowerCase(), code);
      }
      // Vùng để trống + thành phố không đổi: NCC vốn chưa có vùng thì để nguyên (xuất → nhập không đổi gì)
      if (old && !old.region && !f.get("region") && (old.cityId ?? null) === values.cityId) values.region = null;
      finalSup.set(code, { status });
      if (!old) {
        ops.suppliers.push({ code, values: { code, ...values } });
        s.create++;
        pushChange(s, { row: c.row, key: code, kind: "create" });
        continue;
      }
      const next = onlyPresent(values, (col) => f.has(col) || (col === "region" && !!city?.region), colOf);
      const prev: Vals = { ...old, types: old.types ?? [], status: old.status ?? (old.active ? "ACTIVE" : "INACTIVE"), currency: old.currency ?? "VND" };
      const ch = diff(prev, next);
      if (!ch.length) { s.unchanged++; continue; }
      ops.suppliers.push({ code, id: old.id, values: next });
      const deact = old.active && next.active === false;
      if (deact) s.deactivate++;
      else s.update++;
      pushChange(s, { row: c.row, key: code, kind: deact ? "deactivate" : "update", fields: ch });
    }
  }

  // ---- CONTRACTS (trước RATES) ----
  if (book.CONTRACTS) {
    const s = (tabs.CONTRACTS = emptySummary());
    const seen = new Set<string>();
    for (const r of rowsOf("CONTRACTS")) {
      const c = new Ctx("CONTRACTS", Number(r.__row));
      const f = reader(r, c);
      const code = up(f.req("code"));
      if (code && !SUPPLIER_CODE_RE.test(code)) c.err(`Mã hợp đồng “${code}” sai quy ước`);
      if (code && seen.has(code)) c.err(`Mã ${code} trùng trong tab`);
      seen.add(code);
      const sup = up(f.req("supplier_code"));
      if (sup && !finalSup.has(sup)) c.err(`NCC ${sup} không có (trong file hoặc app)`);
      const from = f.date("valid_from");
      const to = f.date("valid_to");
      if (from && to && to < from) c.err("valid_to trước valid_from");
      const old = code ? contractByCode.get(code) : undefined;
      if (old && supCodeOfId.get(old.supplierId) !== sup) c.err(`Hợp đồng ${code} đang thuộc NCC ${supCodeOfId.get(old.supplierId)}`);
      const values: Vals = {
        title: f.opt("title"), validFrom: from, validTo: to, currency: f.oneOf("currency", ["VND", "USD"] as const, "VND"),
        fileUrl: f.opt("file_url"), cancellationPolicy: f.opt("cancellation_policy"), childPolicy: f.opt("child_policy"),
        active: f.bool("active", true), note: f.opt("note"),
      };
      issues.push(...c.issues);
      if (!code || c.issues.some((i) => i.level === "error")) continue;
      finalContract.set(code, { supplier: sup, from: from!, to: to! });
      if (!old) {
        ops.contracts.push({ code, supplierCode: sup, values: { code, ...values } });
        s.create++;
        pushChange(s, { row: c.row, key: code, kind: "create" });
        continue;
      }
      const colOf = { validFrom: "valid_from", validTo: "valid_to", fileUrl: "file_url", cancellationPolicy: "cancellation_policy", childPolicy: "child_policy" };
      const next = onlyPresent(values, (col) => f.has(col), colOf);
      const ch = diff(old as unknown as Vals, next);
      if (!ch.length) { s.unchanged++; continue; }
      ops.contracts.push({ code, id: old.id, supplierCode: sup, values: next });
      s.update++;
      pushChange(s, { row: c.row, key: code, kind: "update", fields: ch });
    }
  }

  // ---- CONTACTS: thay toàn bộ theo NCC ----
  if (book.CONTACTS) {
    const s = (tabs.CONTACTS = emptySummary());
    const groups = new Map<string, { row: number; values: Vals }[]>();
    for (const r of rowsOf("CONTACTS")) {
      const c = new Ctx("CONTACTS", Number(r.__row));
      const f = reader(r, c);
      const sup = up(f.req("supplier_code"));
      if (sup && !finalSup.has(sup)) c.err(`NCC ${sup} không có (trong file hoặc app)`);
      const email = f.opt("email");
      if (email && !/^\S+@\S+\.\S+$/.test(email)) c.err(`Email “${email}” không hợp lệ`);
      const values: Vals = {
        name: f.req("name"), role: f.oneOf("role", CONTACT_ROLES, "OTHER"), phone: f.opt("phone"), email, whatsapp: f.opt("whatsapp"),
        isPrimary: f.bool("is_primary", false), note: f.opt("note"),
      };
      issues.push(...c.issues);
      if (!sup || c.issues.some((i) => i.level === "error")) continue;
      groups.set(sup, [...(groups.get(sup) ?? []), { row: c.row, values }]);
    }
    const sig = (v: Vals) => ["name", "role", "phone", "email", "whatsapp", "isPrimary", "note"].map((k) => str(v[k] ?? (k === "isPrimary" ? false : ""))).join("|");
    for (const [sup, rows] of groups) {
      if (rows.filter((x) => x.values.isPrimary).length > 1) issues.push({ level: "warning", tab: "CONTACTS", row: rows[0].row, message: `NCC ${sup} có nhiều người liên hệ chính` });
      const old = supByCode.get(sup);
      const prev = old ? ex.contacts.filter((x) => x.supplierId === old.id) : [];
      const a = prev.map((x) => sig(x as unknown as Vals)).sort().join("\n");
      const b = rows.map((x) => sig(x.values)).sort().join("\n");
      if (a === b) { s.unchanged += rows.length; continue; }
      ops.contacts.push({ supplierCode: sup, rows: rows.map((x) => x.values) });
      if (prev.length) { s.update += rows.length; pushChange(s, { row: rows[0].row, key: sup, kind: "update", fields: [{ field: "người liên hệ", from: String(prev.length), to: String(rows.length) }] }); }
      else { s.create += rows.length; pushChange(s, { row: rows[0].row, key: sup, kind: "create" }); }
    }
  }

  // ---- PRODUCTS ----
  const gon = (tab: TemplateTab) => !!book[tab]?.rows.some((r) => r.__tab);
  if (book.PRODUCTS) {
    const s = gon("PRODUCTS") ? emptySummary() : (tabs.PRODUCTS = emptySummary());
    const seen = new Set<string>();
    const colOf: Record<string, string> = { serviceCode: "service_code", name: "name_vi", optionLabel: "option_label", cityIds: "city_codes", vehicleSeats: "vehicle_seats", vehicle: "vehicle_type", nameEn: "name_en", descriptionEn: "description_en", ruleNote: "rule_note", perPax: "per_pax" };
    for (const r of rowsOf("PRODUCTS")) {
      const c = new Ctx((r.__tab as SimpleTab) || "PRODUCTS", Number(r.__row));
      const f = reader(r, c);
      const code = up(f.req("code"));
      if (code && !PRODUCT_CODE_RE.test(code)) c.err(`Mã “${code}” sai quy ước (chữ in hoa, số, - _)`);
      if (code && seen.has(code)) c.err(`Mã ${code} trùng trong tab`);
      seen.add(code);
      const svc = up(f.req("service_code"));
      if (svc && !PRODUCT_CODE_RE.test(svc)) c.err(`service_code “${svc}” sai quy ước`);
      const category = f.oneOf("category", PRODUCT_CATEGORIES);
      if (!f.get("category")) c.err("Thiếu category");
      const unit = f.oneOf("unit", UNITS);
      if (!f.get("unit")) c.err("Thiếu unit");
      const nameVi = f.req("name_vi");
      const option = f.opt("option_label");
      const cityCodes = f.get("city_codes").split(",").map(up).filter(Boolean);
      const cities = cityCodes.map((cc) => cityByCode.get(cc));
      cityCodes.forEach((cc, i) => { if (!cities[i]) c.err(`Mã thành phố ${cc} không có (xem _REF)`); });
      const region = f.oneOf("region", REGIONS) ?? cities.find((x) => x?.region)?.region ?? null;
      const sup = up(f.get("supplier_code"));
      if (sup && !finalSup.has(sup)) c.err(`NCC ${sup} không có (trong file hoặc app)`);
      if ((category === "HOTEL" || category === "CRUISE") && !sup) c.err(`${category} phải có supplier_code (dịch vụ của một NCC)`);
      const active = f.bool("active", true)!;
      const values: Vals = {
        serviceCode: svc, category, name: option ? `${nameVi} — ${option}` : nameVi, optionLabel: option, unit,
        cityIds: cities.filter(Boolean).map((x) => x!.id), region,
        vehicleSeats: f.num("vehicle_seats", { int: true, min: 1, max: 100 }), vehicle: f.opt("vehicle_type"), km: f.num("km", { min: 0 }), perPax: f.num("per_pax", { int: true, min: 1, max: 500 }),
        nameEn: f.opt("name_en"), descriptionEn: f.opt("description_en"), ruleNote: f.opt("rule_note"), active,
      };
      issues.push(...c.issues);
      if (!code || c.issues.some((i) => i.level === "error")) continue;
      const old = prodByCode.get(code);
      finalProd.set(code, { owner: sup || (f.has("supplier_code") ? undefined : finalProd.get(code)?.owner), category: category!, active, unit: unit! });
      if (!old) {
        ops.products.push({ code, supplierCode: sup || null, values: { code, ...values } });
        put("PRODUCTS", r, code, "create");
        continue;
      }
      const next = onlyPresent(values, (col) => f.has(col) || (col === "region" && cities.some((x) => x?.region)), colOf);
      if (f.has("name_vi")) {
        const opt = f.has("option_label") ? option : old.optionLabel;
        // Tên cũ đã đúng (chỉ khác dấu nối) → giữ nguyên
        next.name = opt && baseProductName(old.name, opt) === nameVi ? old.name : opt ? `${nameVi} — ${opt}` : nameVi;
      }
      const ch = diff({ ...old, cityIds: old.cityIds ?? [] } as unknown as Vals, next);
      const oldOwner = old.supplierId ? supCodeOfId.get(old.supplierId) : undefined;
      const ownerChanged = f.has("supplier_code") && (oldOwner ?? "") !== sup;
      if (ownerChanged) ch.push({ field: "supplier_code", from: oldOwner ?? "", to: sup });
      if (!ch.length) { s.unchanged++; continue; }
      ops.products.push({ code, id: old.id, supplierCode: ownerChanged ? sup || null : undefined, values: next });
      put("PRODUCTS", r, code, old.active && active === false && f.has("active") ? "deactivate" : "update", ch);
    }
  }

  // ---- SUPPLIER_PRODUCTS ----
  if (book.SUPPLIER_PRODUCTS) {
    const s = gon("SUPPLIER_PRODUCTS") ? emptySummary() : (tabs.SUPPLIER_PRODUCTS = emptySummary());
    const seen = new Set<string>();
    const preferredOf = new Map<string, string>();
    for (const r of rowsOf("SUPPLIER_PRODUCTS")) {
      const c = new Ctx((r.__tab as SimpleTab) || "SUPPLIER_PRODUCTS", Number(r.__row));
      const f = reader(r, c);
      const sup = up(f.req("supplier_code"));
      const prod = up(f.req("product_code"));
      if (sup && !finalSup.has(sup)) c.err(`NCC ${sup} không có (trong file hoặc app)`);
      const fp = prod ? finalProd.get(prod) : undefined;
      if (prod && !fp) c.err(`Dịch vụ ${prod} không có (trong file hoặc app)`);
      if (fp?.owner) c.err(`${prod} là dịch vụ riêng của NCC ${fp.owner} — không gắn NCC (giá ghi ở RATES với supplier_code trống)`);
      const key = `${sup}|${prod}`;
      if (sup && prod && seen.has(key)) c.err(`Cặp ${sup} – ${prod} trùng trong tab`);
      seen.add(key);
      const active = f.bool("active", true)!;
      const preferred = f.bool("preferred", false)! && active;
      if (preferred && prod) {
        const other = preferredOf.get(prod);
        if (other && other !== sup) c.err(`${prod} có 2 NCC ưu tiên (${other}, ${sup})`);
        preferredOf.set(prod, sup);
      }
      const values: Vals = { preferred, supplierRef: f.opt("supplier_ref"), active, note: f.opt("note") };
      issues.push(...c.issues);
      if (!sup || !prod || c.issues.some((i) => i.level === "error")) continue;
      const sId = supByCode.get(sup)?.id;
      const pId = prodByCode.get(prod)?.id;
      const old = sId && pId ? ex.links.find((l) => l.supplierId === sId && l.productId === pId) : undefined;
      if (!old) {
        ops.links.push({ supplierCode: sup, productCode: prod, values });
        if (r.__tab) put("SUPPLIER_PRODUCTS", r, prod, "update", [{ field: "NCC", from: "", to: sup }]);
        else put("SUPPLIER_PRODUCTS", r, `${sup} → ${prod}`, "create");
        continue;
      }
      const next = onlyPresent(values, (col) => f.has(col), { supplierRef: "supplier_ref" });
      const ch = diff(old as unknown as Vals, next);
      if (!ch.length) { s.unchanged++; continue; }
      ops.links.push({ supplierCode: sup, productCode: prod, id: old.id, values: next });
      if (r.__tab) put("SUPPLIER_PRODUCTS", r, prod, "update", [{ field: "NCC", from: "", to: sup }]);
      else put("SUPPLIER_PRODUCTS", r, `${sup} → ${prod}`, old.active && active === false ? "deactivate" : "update", ch);
    }
  }

  // ---- RATES: thay toàn bộ theo (dịch vụ, NCC) ----
  const rateGroups = new Map<string, { productCode: string; supplierCode: string | null; tab?: string; rows: { row: number; was?: string; contractCode?: string; values: Vals }[] }>();
  if (book.RATES) {
    const s = gon("RATES") ? emptySummary() : (tabs.RATES = emptySummary());
    for (const r of rowsOf("RATES")) {
      const c = new Ctx((r.__tab as SimpleTab) || "RATES", Number(r.__row));
      const f = reader(r, c);
      const prod = up(f.req("product_code"));
      const fp = prod ? finalProd.get(prod) : undefined;
      if (prod && !fp) c.err(`Dịch vụ ${prod} không có (trong file hoặc app)`);
      let sup: string | null = up(f.get("supplier_code")) || null;
      if (sup && !finalSup.has(sup)) c.err(`NCC ${sup} không có (trong file hoặc app)`);
      if (fp?.owner) {
        if (sup && sup !== fp.owner) c.err(`${prod} là dịch vụ của NCC ${fp.owner} — không nhập giá của NCC ${sup}`);
        sup = null; // dịch vụ riêng của NCC: giá NCC = giá chuẩn
      }
      const contract = up(f.get("contract_code")) || undefined;
      const owner = sup ?? fp?.owner;
      const fc = contract ? finalContract.get(contract) : undefined;
      if (contract && !fc) c.err(`Hợp đồng ${contract} không có (trong file hoặc app)`);
      else if (fc && fc.supplier !== owner) c.err(`Hợp đồng ${contract} không thuộc NCC của dòng giá`);
      const from = f.date("valid_from");
      const to = f.date("valid_to");
      if (from && to && to < from) c.err("valid_to trước valid_from");
      const minPax = f.num("min_pax", { int: true, min: 0, max: 1000 });
      const maxPax = f.num("max_pax", { int: true, min: 1, max: 1000 });
      if (minPax !== null && maxPax !== null && maxPax < minPax) c.err("max_pax nhỏ hơn min_pax");
      const currency = f.oneOf("currency", ["VND", "USD"] as const, "VND")!;
      if (currency === "USD" && !owner) c.err("Giá chuẩn của dịch vụ chung phải là VND (USD chỉ cho giá NCC)");
      const cost = f.num("cost", { min: 0, max: 1e12 });
      if (!f.get("cost")) c.err("Thiếu cost");
      const values: Vals = {
        season: f.oneOf("season", SEASONS, "NORMAL"), validFrom: from, validTo: to, dayType: f.oneOf("day_type", DAY_TYPES, "ALL"),
        paxType: f.oneOf("pax_type", PAX_TYPES, "ALL"), minPax, maxPax, currency, cost: cost === null ? null : Math.round(cost * 100) / 100,
        vatIncluded: f.bool("vat_included", null), note: f.opt("note"),
      };
      if (fc && from && to && (from < fc.from || to > fc.to)) c.warn(`Giá ngoài thời hạn hợp đồng ${contract} (${fc.from} – ${fc.to})`);
      issues.push(...c.issues);
      if (!prod || c.issues.some((i) => i.level === "error")) continue;
      const key = `${prod}|${sup ?? ""}`;
      const g = rateGroups.get(key) ?? { productCode: prod, supplierCode: sup, tab: r.__tab, rows: [] };
      g.rows.push({ row: c.row, was: r.__was || undefined, contractCode: contract, values });
      rateGroups.set(key, g);
    }
    const sig = (v: Vals, contract?: string) =>
      [v.season, v.validFrom, v.validTo, v.dayType, v.paxType ?? "ALL", v.minPax, v.maxPax, v.currency ?? "VND", Number(v.cost), v.vatIncluded, v.note, contract ?? ""].map(str).join("|");
    const contractCodeOf = new Map(ex.contracts.map((x) => [x.id, x.code.toUpperCase()]));
    for (const g of rateGroups.values()) {
      const label = `${g.productCode}${g.supplierCode ? ` · ${g.supplierCode}` : ""}`, tab = (g.tab as SimpleTab) || "RATES";
      const asPrices = g.rows.map((x) => ({ id: String(x.row), productId: g.productCode, supplierId: g.supplierCode ?? undefined, ...x.values }) as unknown as ProductPrice);
      // Sheet gọn: dòng bắt đầu muộn hơn thắng (giá mới từ giữa năm) là chủ ý, chỉ báo khi hai dòng cùng ngày bắt đầu
      for (const [a, b] of overlappingPrices(asPrices)) if (!g.tab || (a.validFrom === b.validFrom && Number(a.id) + Number(b.id) > 0))
        issues.push({ level: "warning", tab, row: Number(b.id) || Number(a.id), message: `${label}: ${rateLabel(b as unknown as Vals)} ${rateMoney(b as unknown as Vals)} chồng ngày với ${rateLabel(a as unknown as Vals)} ${rateMoney(a as unknown as Vals)}` });
      const p = prodByCode.get(g.productCode);
      const sid = g.supplierCode ? supByCode.get(g.supplierCode)?.id : undefined;
      const prev = p ? ex.prices.filter((x) => x.productId === p.id && (x.supplierId ?? undefined) === sid) : [];
      const a = prev.map((x) => sig(x as unknown as Vals, x.contractId ? contractCodeOf.get(x.contractId) : undefined)).sort().join("\n");
      const b = g.rows.map((x) => sig(x.values, x.contractCode)).sort().join("\n");
      if (a === b) { s.unchanged += g.rows.length; continue; }
      if (p && isAutoPriced(p)) { issues.push({ level: "error", tab, row: g.rows[0].row, message: `${g.productCode}: giá xe do định mức / biểu giá nhà xe sinh ra, không nhập được ở đây — sửa ở sheet Xe hoặc Dịch vụ & giá › Xe` }); continue; }
      const changes = rateChanges(prev as unknown as Vals[], g.rows);
      ops.rates.push({ productCode: g.productCode, supplierCode: g.supplierCode, rows: g.rows.map(({ contractCode, values }) => ({ contractCode, values })), changes: changes.map(({ label, from, to }) => ({ label, from, to })) });
      for (const c of changes) {
        const [was, now] = c.jump ?? [0, 0];
        if (was > 0 && now > 0 && Math.abs(now / was - 1) > 0.4) issues.push({ level: "warning", tab, row: c.row, message: `${label} ${c.label}: ${c.from} → ${c.to}, đổi ${now > was ? "+" : ""}${Math.round((now / was - 1) * 100)}%` });
        else if (c.next && finalProd.get(g.productCode)?.unit === "ROOM_NIGHT" && c.next.currency !== "USD" && Number(c.next.cost) > 0 && Number(c.next.cost) < 50_000) issues.push({ level: "warning", tab, row: c.row, message: `${label} ${c.label}: giá phòng ${c.to}đ thấp bất thường` });
      }
      if (g.tab) {
        const byRow = new Map<number, RateChange[]>();
        for (const c of changes) byRow.set(c.row, [...(byRow.get(c.row) ?? []), c]);
        for (const [row, cs] of byRow) put("RATES", { __row: String(row), __tab: g.tab }, g.productCode, "update", cs.map((c) => ({ field: c.label, from: c.from, to: c.to })));
      } else {
        // Chỉ đổi ghi chú / VAT / hợp đồng thì không có dòng giá nào khác
        const n = changes.filter((c) => c.to).length || (changes.length ? 0 : 1), fields = changes.length ? changes.map((c) => ({ field: c.label, from: c.from, to: c.to })) : [{ field: "ghi chú / VAT / hợp đồng", from: "", to: "đổi" }];
        if (n < g.rows.length) s.unchanged += g.rows.length - n;
        put("RATES", { __row: String(changes[0]?.row ?? g.rows[0].row) }, label, prev.length ? "update" : "create", prev.length ? fields : undefined, Math.max(n, 1));
      }
    }
  }
  for (const [at, ch] of [...simpleRows].sort((a, b) => (a[1].row ?? 0) - (b[1].row ?? 0))) { const s = (tabs[at.split("|")[0] as SimpleTab] ??= emptySummary()); s[ch.kind]++; pushChange(s, ch); }

  // ---- Cảnh báo sau cùng ----
  // Dịch vụ đang dùng (trong file) chưa có giá chuẩn cho 12 tháng tới
  if (book.PRODUCTS || book.RATES) {
    const touched = new Set([...ops.products.map((x) => x.code), ...[...rateGroups.values()].filter((g) => !g.supplierCode).map((g) => g.productCode)]);
    const until = addDays(today, 365);
    let n = 0;
    const sample: string[] = [];
    for (const code of touched) {
      const fp = finalProd.get(code);
      if (!fp?.active) continue;
      const g = rateGroups.get(`${code}|`);
      const p = prodByCode.get(code);
      const rows = g ? g.rows.map((x) => x.values as unknown as ProductPrice) : p ? ex.prices.filter((x) => x.productId === p.id && !x.supplierId) : [];
      if (uncoveredRanges(rows, today, until, addDays).length) {
        n++;
        if (sample.length < 10) sample.push(code);
      }
    }
    if (n) issues.push({ level: "warning", tab: gon("RATES") || gon("PRODUCTS") ? "FILE" : book.RATES ? "RATES" : "PRODUCTS", message: `${n} dịch vụ đang dùng chưa có giá chuẩn đủ 12 tháng tới: ${sample.join(", ")}${n > sample.length ? "…" : ""}` });
  }
  // NCC đang dùng thiếu người liên hệ
  if (book.SUPPLIERS) {
    const withContacts = new Set([...ex.contacts.map((x) => supCodeOfId.get(x.supplierId)), ...ops.contacts.map((x) => x.supplierCode), ...(book.CONTACTS ? rowsOf("CONTACTS").map((r) => up(r.supplier_code ?? "")) : [])]);
    const missing = rowsOf("SUPPLIERS").map((r) => up(r.code ?? "")).filter((code) => code && finalSup.get(code)?.status === "ACTIVE" && !withContacts.has(code));
    if (missing.length) issues.push({ level: "warning", tab: "SUPPLIERS", message: `${missing.length} NCC đang dùng chưa có người liên hệ: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}` });
  }
  if (!TEMPLATE_TABS.some((t) => book[t])) issues.push({ level: "error", tab: "FILE", message: `File không có tab nào của mẫu (${TEMPLATE_TABS.join(", ")})` });

  return { tabs, issues, ops };
}

export const planHasErrors = (p: Pick<TemplatePlan, "issues">) => p.issues.some((i) => i.level === "error");

// ---------------- Xuất dữ liệu (cùng mẫu) ----------------

export type ExportCell = string | number | null;
const b = (v: boolean | undefined | null) => (v === undefined || v === null ? null : v ? "TRUE" : "FALSE");
const n = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));
const t = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

/** Dữ liệu hiện có → các dòng theo mẫu (Xuất dữ liệu). Nhập lại chính file này → không đổi gì. */
export function exportTemplateRows(ex: Existing): Record<TemplateTab, Record<string, ExportCell>[]> {
  const supCode = new Map(ex.suppliers.map((s) => [s.id, s.code]));
  const cityCode = new Map(ex.cities.map((c) => [c.id, c.code]));
  const prodCode = new Map(ex.products.map((p) => [p.id, p.code ?? ""]));
  const contractCode = new Map(ex.contracts.map((c) => [c.id, c.code]));
  const byCode = <T,>(xs: T[], k: (x: T) => string) => [...xs].sort((a, c) => k(a).localeCompare(k(c)));
  const baseName = (p: Product) => baseProductName(p.name, p.optionLabel);
  return {
    SUPPLIERS: byCode(ex.suppliers, (s) => s.code).map((s) => ({
      code: s.code, name: s.name, types: (s.types ?? []).join(","), status: s.status ?? (s.active ? "ACTIVE" : "INACTIVE"),
      legal_name: t(s.legalName), tax_code: t(s.taxCode), city_code: s.cityId ? t(cityCode.get(s.cityId)) : null, region: t(s.region),
      address: t(s.address), website: t(s.website), currency: s.currency ?? "VND", payment_method: t(s.paymentMethod),
      payment_days: n(s.paymentDays), deposit_pct: n(s.depositPct), rating: n(s.rating), star: n(s.star), note: t(s.note),
    })),
    CONTACTS: byCode(ex.contacts, (c) => supCode.get(c.supplierId) ?? "").map((c) => ({
      supplier_code: supCode.get(c.supplierId) ?? "", name: c.name, role: c.role, phone: t(c.phone), email: t(c.email), whatsapp: t(c.whatsapp),
      is_primary: b(c.isPrimary), note: t(c.note),
    })),
    CONTRACTS: byCode(ex.contracts, (c) => c.code).map((c) => ({
      code: c.code, supplier_code: supCode.get(c.supplierId) ?? "", valid_from: c.validFrom, valid_to: c.validTo, title: t(c.title), currency: c.currency,
      file_url: t(c.fileUrl), cancellation_policy: t(c.cancellationPolicy), child_policy: t(c.childPolicy), active: b(c.active), note: t(c.note),
    })),
    PRODUCTS: byCode(ex.products, (p) => p.code ?? "").map((p) => ({
      code: p.code ?? "", service_code: p.serviceCode ?? p.code ?? "", category: p.category, name_vi: baseName(p), option_label: t(p.optionLabel), unit: p.unit,
      city_codes: (p.cityIds ?? []).map((id) => cityCode.get(id)).filter(Boolean).join(",") || null, region: t(p.region),
      supplier_code: p.supplierId ? t(supCode.get(p.supplierId)) : null, vehicle_seats: n(p.vehicleSeats), vehicle_type: t(p.vehicle), km: n(p.km), per_pax: n(p.perPax),
      name_en: t(p.nameEn), description_en: t(p.descriptionEn), rule_note: t(p.ruleNote), active: b(p.active),
    })),
    SUPPLIER_PRODUCTS: byCode(ex.links, (l) => `${supCode.get(l.supplierId)}|${prodCode.get(l.productId)}`).map((l) => ({
      supplier_code: supCode.get(l.supplierId) ?? "", product_code: prodCode.get(l.productId) ?? "", preferred: b(l.preferred), supplier_ref: t(l.supplierRef),
      active: b(l.active), note: t(l.note),
    })),
    RATES: byCode(ex.prices, (p) => `${prodCode.get(p.productId)}|${p.supplierId ? supCode.get(p.supplierId) : ""}|${p.validFrom}|${p.season}`).map((p) => ({
      product_code: prodCode.get(p.productId) ?? "", supplier_code: p.supplierId ? t(supCode.get(p.supplierId)) : null,
      contract_code: p.contractId ? t(contractCode.get(p.contractId)) : null, season: p.season, valid_from: p.validFrom, valid_to: p.validTo,
      day_type: p.dayType, pax_type: p.paxType ?? "ALL", min_pax: n(p.minPax), max_pax: n(p.maxPax), currency: p.currency ?? "VND", cost: n(p.cost),
      vat_included: b(p.vatIncluded), note: t(p.note),
    })),
  };
}
