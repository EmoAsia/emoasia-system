/**
 * Import danh mục NCC từ file Google Sheets "Tổng Hợp Báo Giá Ksan, Xe, Vé Thắng Cảnh, Guide" (đợt 1):
 * - tab KHÁCH SẠN → nhà cung cấp (khách sạn + các mục cuối tab: tour ghép, nhà hàng, cooking class…)
 * - tab VÉ THẮNG CẢNH → sản phẩm vé + giá năm
 * - tab GUIDE → danh bạ guide (CHỈ tên, SĐT, ngôn ngữ, đánh giá, miền — bỏ CCCD / ngày sinh / địa chỉ / STK)
 * Hàm thuần (nhận bảng string[][]) để test được. Xem docs/IMPORT-NCC.md.
 */
import type { ProductCategory, Region } from "../domain/catalog";
import { supplierKey } from "../domain/suppliers";
import { parseMoney } from "./parse";

export const CATALOG_IMPORT_TAG = "SHEET-NCC";

export interface CatalogIssue {
  level: "warn" | "info";
  sheet: "Khách sạn" | "Vé thắng cảnh" | "Guide";
  line: number;
  message: string;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---------------- Vùng ----------------

const REGION_WORDS: [Region, string[]][] = [
  ["PHU_QUOC", ["phu quoc"]],
  ["NORTH", ["ha noi", "hanoi", "ha long", "halong", "cat ba", "ninh binh", "sapa", "sa pa", "ha giang", "cao bang", "ba be", "mai chau", "hoa binh", "moc chau", "lao cai", "hai phong", "pu luong", "thanh hoa", "mu cang chai", "yen bai", "bac ha", "lang son", "dien bien", "lan ha", "quang ninh", "tam coc", "trang an"]],
  ["CENTRAL", ["da nang", "danang", "hoi an", "hue", "quang binh", "phong nha", "quy nhon", "nha trang", "khanh hoa", "da lat", "dalat", "tuy hoa", "phu yen", "quang ngai", "quang nam", "quang tri", "kon tum", "buon ma thuot", "lang co", "my son"]],
  ["SOUTH", ["ho chi minh", "hcmc", "hcm", "sai gon", "saigon", "can tho", "mekong", "an giang", "chau doc", "con dao", "vung tau", "ho tram", "ben tre", "cai be", "my tho", "tien giang", "phan thiet", "mui ne", "tay ninh", "cu chi"]],
  ["CAMBODIA", ["cambodia", "campuchia", "siem reap", "phnom penh"]],
  ["LAOS", ["laos", "lao", "luang prabang", "vientiane"]],
  ["THAILAND", ["thailand", "thai lan", "bangkok", "chiang mai", "phuket"]],
];

export function regionOf(place: string): Region | undefined {
  const p = ` ${plain(place)} `;
  for (const [r, words] of REGION_WORDS) if (words.some((w) => p.includes(` ${w} `))) return r;
  return undefined;
}

// ---------------- Khách sạn (+ các mục cuối tab) ----------------

export interface ParsedSupplier {
  line: number;
  name: string;
  category: ProductCategory;
  region?: Region;
  /** Tỉnh / mục gốc trên sheet */
  place: string;
  note?: string;
}

/** Tiêu đề mục ở cột "Vị trí" không phải tỉnh thành → loại NCC */
const SECTION_CATEGORY: [RegExp, ProductCategory][] = [
  [/tour ghep/, "JOIN_TOUR"],
  [/nha hang|restaurant/, "MEAL"],
  [/cooking/, "MEAL"],
  [/jeep/, "TRANSPORT"],
  [/ve tham quan|ve thang canh/, "TICKET"],
  [/nuoc ngoai/, "OVERSEAS_TOUR"],
  [/san golf|golf/, "SURCHARGE"],
];

export function parseHotels(rows: string[][]): { items: ParsedSupplier[]; issues: CatalogIssue[] } {
  const issues: CatalogIssue[] = [];
  const items: ParsedSupplier[] = [];
  const h = rows.findIndex((r) => plain(r[2] ?? "").startsWith("ten ks"));
  if (h < 0) return { items, issues: [{ level: "warn", sheet: "Khách sạn", line: 1, message: "Không thấy dòng tiêu đề (cột C \"TÊN KS\")" }] };
  let place = "";
  let category: ProductCategory = "HOTEL";
  const seen = new Map<string, number>();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const loc = clean(r[0]);
    if (loc) {
      place = loc;
      const sec = SECTION_CATEGORY.find(([re]) => re.test(plain(loc)));
      category = sec ? sec[1] : "HOTEL";
    }
    const name = clean(r[2]).replace(/\s+/g, " ");
    const colB = clean(r[1]);
    if (!name) {
      // Tiêu đề con ở cột B ("KHÁCH SẠN HẠ LONG", "TÀU HẠ LONG")
      if (colB && (category === "HOTEL" || category === "CRUISE")) {
        if (/^tau\b/.test(plain(colB))) category = "CRUISE";
        else if (/khach san/.test(plain(colB))) category = "HOTEL";
      }
      continue;
    }
    if (name.length > 120) {
      issues.push({ level: "warn", sheet: "Khách sạn", line, message: `Bỏ qua: tên quá dài (có thể là ghi chú) "${name.slice(0, 40)}…"` });
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      issues.push({ level: "info", sheet: "Khách sạn", line, message: `Trùng tên với dòng ${seen.get(key)} — gộp "${name}"` });
      continue;
    }
    seen.set(key, line);
    const lodging = category === "HOTEL" || category === "CRUISE";
    const star = lodging ? colB : "";
    const group = lodging ? "" : colB;
    const rooms = clean(r[3]);
    const roomTypes = clean(r[4]);
    const notes = clean(r[5]);
    const quote = clean(r[6]);
    const parts = [
      lodging ? `Vị trí: ${place}` : `Mục: ${place}`,
      star && `Hạng: ${star}`,
      group && `Nhóm: ${group}`,
      rooms && `SL phòng / ghi chú: ${rooms}`,
      roomTypes && `Hạng phòng: ${roomTypes}`,
      notes && `Lưu ý: ${notes}`,
      quote && (/^https?:\/\//.test(quote) ? `Hợp đồng / báo giá: ${quote}` : `Báo giá: ${quote}`),
    ].filter(Boolean);
    const region = regionOf(place) ?? (group ? regionOf(group) : undefined) ?? regionOf(name);
    if (lodging && !region) issues.push({ level: "info", sheet: "Khách sạn", line, message: `Chưa xác định được miền cho vị trí "${place}"` });
    items.push({ line, name, category, region, place, note: parts.join("\n") });
  }
  return { items, issues };
}

// ---------------- Vé thắng cảnh ----------------

export interface ParsedTicketPrice {
  year: number;
  dayType: "ALL" | "WEEKDAY" | "WEEKEND";
  cost: number;
}

export interface ParsedTicket {
  line: number;
  city: string;
  region?: Region;
  name: string;
  prices: ParsedTicketPrice[];
  note?: string;
}

/** "746.000 - 792.000" → ngày thường / cuối tuần; "N/A" → không có */
function ticketPrices(v: string, year: number): ParsedTicketPrice[] | null {
  const s = clean(v);
  if (!s || /^n\/?a$/i.test(s)) return [];
  const parts = s.split(/\s*[-–]\s*/).filter(Boolean);
  if (parts.length === 2) {
    const [a, b] = parts.map(parseMoney);
    if (a === null || b === null) return null;
    return [{ year, dayType: "WEEKDAY", cost: a }, { year, dayType: "WEEKEND", cost: b }];
  }
  const n = parseMoney(s);
  return n === null ? null : [{ year, dayType: "ALL", cost: n }];
}

export function parseTickets(rows: string[][]): { items: ParsedTicket[]; issues: CatalogIssue[] } {
  const issues: CatalogIssue[] = [];
  const items: ParsedTicket[] = [];
  const h = rows.findIndex((r) => r.some((c) => plain(c) === "sight seeing point"));
  if (h < 0) return { items, issues: [{ level: "warn", sheet: "Vé thắng cảnh", line: 1, message: "Không thấy dòng tiêu đề \"Sight seeing point\"" }] };
  const head = rows[h].map(plain);
  const cCity = head.indexOf("city");
  const cName = head.indexOf("sight seeing point");
  const years = head.map((x, i) => ({ i, y: Number(/price (\d{4})/.exec(x)?.[1]) })).filter((x) => x.y);
  let city = "";
  const seen = new Set<string>();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    if (clean(r[cCity])) city = clean(r[cCity]);
    const name = clean(r[cName]);
    if (!name) continue;
    const prices: ParsedTicketPrice[] = [];
    for (const { i: c, y } of years) {
      const p = ticketPrices(r[c] ?? "", y);
      if (p === null) issues.push({ level: "warn", sheet: "Vé thắng cảnh", line, message: `Không đọc được giá ${y} "${clean(r[c])}" của "${name}"` });
      else prices.push(...p);
    }
    const key = `${plain(city)}|${plain(name)}`;
    if (seen.has(key)) {
      issues.push({ level: "info", sheet: "Vé thắng cảnh", line, message: `Trùng "${name}" (${city}) — bỏ dòng sau` });
      continue;
    }
    seen.add(key);
    if (!prices.length) issues.push({ level: "info", sheet: "Vé thắng cảnh", line, message: `"${name}" chưa có giá — nhập sản phẩm không giá` });
    const region = regionOf(city) ?? regionOf(name);
    items.push({ line, city, region, name, prices, note: city ? `Thành phố: ${city}` : undefined });
  }
  return { items, issues };
}

// ---------------- Guide ----------------

export interface ParsedGuide {
  line: number;
  name: string;
  phone?: string;
  /** Số điện thoại đầu tiên, chỉ chữ số (để so trùng) */
  phoneKey?: string;
  languages?: string;
  region: Region;
  note?: string;
}

/** Ô có dấu hiệu thông tin cá nhân (CCCD, ngày sinh, địa chỉ, số tài khoản, số thẻ HDV) → không nhập */
export function looksPersonal(s: string): boolean {
  const p = plain(s);
  return /\b\d{9,12}\b/.test(s.replace(/[ .]/g, "")) && /cccd|cmnd|dob|so the|que quan|thuong tru|dia chi|stk|so tk|ngan hang|ma so/.test(p)
    || /cccd|cmnd|\bdob\b|que quan|thuong tru|\bstk\b|so tk/.test(p)
    || /\b0\d{11}\b/.test(s.replace(/\s/g, ""));
}

const PHONE_RE = /(\+?84|0)?\s*\d(?:[\s.]?\d){7,10}/g;

function phones(s: string): string[] {
  return (s.match(PHONE_RE) ?? []).map((x) => x.replace(/\D/g, "")).map((x) => (x.startsWith("84") && x.length >= 11 ? `0${x.slice(2)}` : x.length === 9 && !x.startsWith("0") ? `0${x}` : x)).filter((x) => x.length >= 9 && x.length <= 11);
}

const LANG: [RegExp, string][] = [
  [/^e(l|lg|ng|nglish)?$|english|tieng anh/, "English"], [/french|phap/, "French"], [/spain|spanish|tay ban nha/, "Spanish"],
  [/trung|chinese/, "Chinese"], [/japan|nhat/, "Japanese"], [/indo/, "Indonesian"], [/malay/, "Malay"], [/german|duc/, "German"], [/korea|han quoc/, "Korean"], [/thai/, "Thai"],
];

function languages(s: string): string | undefined {
  const parts = clean(s).split(/[,+/;]|\s-\s/).map((x) => plain(x)).filter(Boolean);
  const out = new Set<string>();
  for (const p of parts) {
    for (const w of p.split(" ")) {
      const hit = LANG.find(([re]) => re.test(w) || re.test(p));
      if (hit) out.add(hit[1]);
    }
    if (/cycling/.test(p)) out.add("cycling");
  }
  return out.size ? [...out].join(", ") : clean(s) || undefined;
}

/**
 * Tab GUIDE có 3 khối cột cạnh nhau (Miền Bắc / Trung / Nam), mỗi khối: STT, TÊN, SĐT, NGÔN NGỮ, ĐÁNH GIÁ, [THÔNG TIN cá nhân].
 * Cột "THÔNG TIN" (CCCD, DOB, địa chỉ, STK) KHÔNG đọc.
 */
export function parseGuides(rows: string[][]): { items: ParsedGuide[]; issues: CatalogIssue[]; strippedPersonal: number } {
  const issues: CatalogIssue[] = [];
  const items: ParsedGuide[] = [];
  let strippedPersonal = 0;
  const h = rows.findIndex((r) => r.filter((c) => plain(c) === "ten").length >= 1);
  if (h < 0) return { items, issues: [{ level: "warn", sheet: "Guide", line: 1, message: "Không thấy dòng tiêu đề (TÊN / SĐT)" }], strippedPersonal };
  const head = rows[h].map(plain);
  const nameCols = head.map((x, i) => (x === "ten" ? i : -1)).filter((i) => i >= 0);
  // Miền theo dòng tiêu đề miền (MIỀN BẮC / TRUNG / NAM) ngay dưới, mặc định theo thứ tự khối
  const regionRow = rows[h + 1] ?? [];
  const order: Region[] = ["NORTH", "CENTRAL", "SOUTH"];
  const blocks = nameCols.map((c, k) => {
    const label = plain(regionRow[c] ?? "");
    const region: Region = /bac/.test(label) ? "NORTH" : /trung/.test(label) ? "CENTRAL" : /nam/.test(label) ? "SOUTH" : order[k] ?? "NORTH";
    return { c, region };
  });
  const seen = new Map<string, number>();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    for (const { c, region } of blocks) {
      let name = clean(r[c]).split("\n").map((x) => x.trim()).filter(Boolean).join(" / ");
      if (!name || /^mien /.test(plain(name))) continue;
      let phoneCell = clean(r[c + 1]);
      const lang = clean(r[c + 2]);
      let rating = clean(r[c + 3]);
      // Tên kèm số điện thoại ("Lan Anh Hoang 0984272422")
      const inName = phones(name);
      if (!phoneCell && inName.length) {
        phoneCell = inName.join(" / ");
        name = clean(name.replace(PHONE_RE, ""));
      }
      if (rating && looksPersonal(rating)) {
        rating = "";
        strippedPersonal++;
      }
      // Cột THÔNG TIN (c+4) luôn bỏ — trừ khi ô chỉ là số điện thoại (SĐT ghi lệch cột)
      const info = clean(r[c + 4]);
      if (info && !phoneCell && /^[\d\s./+-]+$/.test(info) && phones(info).length) phoneCell = info;
      else if (info) strippedPersonal++;
      const ps = phones(phoneCell);
      const phoneKey = ps[0]?.slice(-9);
      const key = phoneKey ? `p:${phoneKey}` : `n:${plain(name)}`;
      if (seen.has(key)) {
        issues.push({ level: "info", sheet: "Guide", line, message: `Trùng "${name}" (${phoneKey ? "cùng SĐT" : "cùng tên"}) với dòng ${seen.get(key)} — bỏ` });
        continue;
      }
      seen.set(key, line);
      if (!ps.length) issues.push({ level: "info", sheet: "Guide", line, message: `"${name}" không có SĐT` });
      items.push({
        line, name, region,
        phone: ps.length ? ps.join(" / ") : undefined,
        phoneKey,
        languages: languages(lang),
        note: rating || undefined,
      });
    }
  }
  return { items, issues, strippedPersonal };
}

// ---------------- Kế hoạch nhập ----------------

export interface ExistingCatalog {
  suppliers: { id: string; name: string; importTag?: string }[];
  products: { id: string; name: string; category: string; region?: string; importTag?: string }[];
  guides: { id: string; name: string; phone?: string; importTag?: string }[];
}

export interface CatalogPlan {
  suppliers: { insert: ParsedSupplier[]; update: (ParsedSupplier & { id: string })[]; keepManual: ParsedSupplier[]; deactivate: string[] };
  tickets: { insert: ParsedTicket[]; update: (ParsedTicket & { id: string })[]; deactivate: string[] };
  guides: { insert: ParsedGuide[]; update: (ParsedGuide & { id: string })[]; keepManual: ParsedGuide[]; deactivate: string[] };
  issues: CatalogIssue[];
  strippedPersonal: number;
}

export function buildCatalogPlan(
  input: { hotels?: string[][]; tickets?: string[][]; guides?: string[][] },
  existing: ExistingCatalog,
): CatalogPlan {
  const issues: CatalogIssue[] = [];
  const plan: CatalogPlan = {
    suppliers: { insert: [], update: [], keepManual: [], deactivate: [] },
    tickets: { insert: [], update: [], deactivate: [] },
    guides: { insert: [], update: [], keepManual: [], deactivate: [] },
    issues,
    strippedPersonal: 0,
  };
  if (input.hotels) {
    const { items, issues: is } = parseHotels(input.hotels);
    issues.push(...is);
    const byName = new Map(existing.suppliers.map((s) => [s.name.trim().toLowerCase(), s]));
    const byKey = new Map(existing.suppliers.map((s) => [supplierKey(s.name), s]));
    const used = new Set<string>();
    for (const it of items) {
      const ex = byName.get(it.name.toLowerCase()) ?? byKey.get(supplierKey(it.name));
      if (!ex) plan.suppliers.insert.push(it);
      else if (ex.importTag === CATALOG_IMPORT_TAG) {
        plan.suppliers.update.push({ ...it, id: ex.id });
        used.add(ex.id);
      } else plan.suppliers.keepManual.push(it);
    }
    plan.suppliers.deactivate = existing.suppliers.filter((s) => s.importTag === CATALOG_IMPORT_TAG && !used.has(s.id)).map((s) => s.id);
  }
  if (input.tickets) {
    const { items, issues: is } = parseTickets(input.tickets);
    issues.push(...is);
    const tagged = existing.products.filter((p) => p.importTag === CATALOG_IMPORT_TAG && p.category === "TICKET");
    const byKey = new Map(tagged.map((p) => [`${p.region ?? ""}|${plain(p.name)}`, p]));
    const used = new Set<string>();
    for (const it of items) {
      const ex = byKey.get(`${it.region ?? ""}|${plain(it.name)}`);
      if (ex && !used.has(ex.id)) {
        plan.tickets.update.push({ ...it, id: ex.id });
        used.add(ex.id);
      } else plan.tickets.insert.push(it);
    }
    plan.tickets.deactivate = tagged.filter((p) => !used.has(p.id)).map((p) => p.id);
  }
  if (input.guides) {
    const { items, issues: is, strippedPersonal } = parseGuides(input.guides);
    issues.push(...is);
    plan.strippedPersonal = strippedPersonal;
    const key = (phone: string | undefined, name: string) => {
      const p = phone ? phones(phone)[0]?.slice(-9) : undefined;
      return p ? `p:${p}` : `n:${plain(name)}`;
    };
    const ex = new Map(existing.guides.map((g) => [key(g.phone, g.name), g]));
    const used = new Set<string>();
    for (const it of items) {
      const e = ex.get(it.phoneKey ? `p:${it.phoneKey}` : `n:${plain(it.name)}`);
      if (!e) plan.guides.insert.push(it);
      else if (e.importTag === CATALOG_IMPORT_TAG) {
        plan.guides.update.push({ ...it, id: e.id });
        used.add(e.id);
      } else plan.guides.keepManual.push(it);
    }
    plan.guides.deactivate = existing.guides.filter((g) => g.importTag === CATALOG_IMPORT_TAG && !used.has(g.id)).map((g) => g.id);
  }
  return plan;
}

// ---------------- Nhận diện file ----------------

export type CatalogFileKind = "hotels" | "tickets" | "guides" | "priceList";

export const CATALOG_FILE_LABEL: Record<CatalogFileKind, string> = {
  hotels: "Tab KHÁCH SẠN",
  tickets: "Tab VÉ THẮNG CẢNH",
  guides: "Tab GUIDE",
  priceList: "Bảng giá chuẩn",
};

/** Nhận diện file CSV theo dòng tiêu đề (để chọn nhiều file một lần, không cần biết file nào là tab nào) */
export function detectCatalogFile(rows: string[][]): CatalogFileKind | undefined {
  const head = rows.slice(0, 6).flat().map((c) => plain(c ?? ""));
  if (head.includes("ma nhom") && head.some((c) => c.startsWith("gia vnd"))) return "priceList";
  if (head.includes("sight seeing point")) return "tickets";
  if (head.some((c) => c.startsWith("ten ks"))) return "hotels";
  if (head.includes("ten") && head.includes("sdt")) return "guides";
  return undefined;
}
