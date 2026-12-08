/**
 * Import "Bảng giá chuẩn" — CSV chuyển từ công thức tab " Update 21 sept 26" của file "Bảng tính giá template".
 * Mỗi dòng: 1 dịch vụ × 1 lựa chọn (loại xe / loại tour) → 1 sản phẩm + 1 giá. Hàm thuần, có test.
 * Cột: Nhóm, Mã nhóm, Miền, Dịch vụ, Lựa chọn, Loại xe, KM, Đơn giá/km, Giá (VND), Đơn vị, Dòng sheet.
 */
import type { ProductCategory, Region, Unit } from "../domain/catalog";
import { parseCsv, parseMoney } from "./parse";

export const PRICE_LIST_IMPORT_TAG = "SHEET-GIA";
/** Hiệu lực mặc định (đã chốt: 21/09/2026 – 31/12/2027) */
export const PRICE_LIST_VALID = { from: "2026-09-21", to: "2027-12-31" } as const;

export interface PriceListIssue {
  level: "warn" | "info";
  line: number;
  message: string;
}

export interface ParsedPriceRow {
  line: number;
  sheetLine?: number;
  category: ProductCategory;
  region?: Region;
  name: string;
  vehicle?: string;
  km?: number;
  unit: Unit;
  cost: number;
  ruleNote?: string;
}

const CATS: Record<string, ProductCategory> = {
  TRANSPORT: "TRANSPORT", JOIN_TOUR: "JOIN_TOUR", CRUISE: "CRUISE", GUIDE: "GUIDE", MEAL: "MEAL", TICKET: "TICKET",
  WATER: "WATER", INSURANCE: "INSURANCE", EVISA: "EVISA", TIPS: "TIPS", SURCHARGE: "SURCHARGE",
};
const UNIT_OF: Record<string, Unit> = {
  TRANSPORT: "VEHICLE_TRIP", JOIN_TOUR: "PAX", CRUISE: "PAX", GUIDE: "DAY", MEAL: "MEAL", TICKET: "TICKET",
  WATER: "DAY", INSURANCE: "PAX", EVISA: "PAX", TIPS: "DAY", SURCHARGE: "ITEM",
};
/**
 * Vận chuyển không tính theo xe mà theo khách: vé xe giường nằm / limousine / tàu, phụ thu khách ghép đổi xe…
 * (sheet nhân giá với số khách) → đơn vị khách để báo giá tự lấy số lượng = số khách.
 */
export function transportUnit(name: string, km?: number): Unit {
  if (km) return "VEHICLE_TRIP";
  const n = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  return /giuong nam|tau hoa|\bpax\b|khach ghep/.test(n) ? "PAX" : "VEHICLE_TRIP";
}

const REGION_OF: Record<string, Region> = { "miền bắc": "NORTH", "miền trung": "CENTRAL", "miền nam": "SOUTH", "phú quốc": "PHU_QUOC" };

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const key = (s: string) => norm(s).toLowerCase();

export function parsePriceList(text: string): { items: ParsedPriceRow[]; issues: PriceListIssue[] } {
  const rows = parseCsv(text);
  const issues: PriceListIssue[] = [];
  const items: ParsedPriceRow[] = [];
  const head = (rows[0] ?? []).map(key);
  const col = (name: string) => head.indexOf(name.toLowerCase());
  const c = {
    cat: col("Mã nhóm"), region: col("Miền"), name: col("Dịch vụ"), option: col("Lựa chọn"), vehicle: col("Loại xe"),
    km: col("KM"), rate: col("Đơn giá/km"), price: col("Giá (VND)"), line: col("Dòng sheet"),
  };
  const missing = Object.entries(c).filter(([k, i]) => i < 0 && k !== "rate" && k !== "line").map(([k]) => k);
  if (missing.length) return { items, issues: [{ level: "warn", line: 1, message: `File không đúng mẫu "Bảng giá chuẩn" (thiếu cột: ${missing.join(", ")})` }] };
  const seen = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const get = (k: keyof typeof c) => (c[k] >= 0 ? norm(r[c[k]] ?? "") : "");
    const service = get("name");
    if (!service) continue;
    const catCode = get("cat").toUpperCase();
    const category = CATS[catCode];
    if (!category) {
      issues.push({ level: "warn", line, message: `Mã nhóm "${get("cat")}" không hợp lệ — bỏ "${service}"` });
      continue;
    }
    const cost = parseMoney(get("price"));
    if (cost === null || cost <= 0) {
      issues.push({ level: "warn", line, message: `Giá "${get("price")}" không hợp lệ — bỏ "${service}"` });
      continue;
    }
    const option = get("option");
    const vehicle = get("vehicle") || undefined;
    const km = get("km") ? Number(get("km").replace(/[.,\s]/g, "")) || undefined : undefined;
    const rate = get("rate") ? parseMoney(get("rate")) : null;
    // Lựa chọn không phải loại xe (xe thường / limo / 3N2Đ…) → ghép vào tên; loại xe → cột vehicle
    const name = option && option !== vehicle ? `${service} — ${option}` : service;
    const regionLabel = key(get("region"));
    const region = REGION_OF[regionLabel];
    if (regionLabel && !region) issues.push({ level: "info", line, message: `Miền "${get("region")}" không nhận ra — để trống` });
    const k = `${category}|${region ?? ""}|${key(name)}|${key(vehicle ?? "")}`;
    if (seen.has(k)) {
      issues.push({ level: "info", line, message: `Trùng "${name}${vehicle ? ` (${vehicle})` : ""}" với dòng ${seen.get(k)} — bỏ dòng sau` });
      continue;
    }
    seen.set(k, line);
    items.push({
      line, sheetLine: Number(get("line")) || undefined, category, region, name, vehicle, km, unit: category === "TRANSPORT" ? transportUnit(name, km) : UNIT_OF[catCode], cost,
      ruleNote: [rate && km ? `${rate.toLocaleString("vi-VN")}đ/km × ${km}km` : "", "Bảng giá chuẩn (Update 21 sept 26)"].filter(Boolean).join(" · "),
    });
  }
  return { items, issues };
}

export interface ExistingProduct {
  id: string;
  name: string;
  category: string;
  region?: string;
  vehicle?: string;
  importTag?: string;
}

export interface PriceListPlan {
  insert: ParsedPriceRow[];
  update: (ParsedPriceRow & { id: string })[];
  deactivate: string[];
  issues: PriceListIssue[];
}

/** Nhập lại: khớp sản phẩm đã import (tag SHEET-GIA) theo loại + miền + tên + loại xe; sản phẩm nhập tay / từ file NCC không đụng tới */
export function buildPriceListPlan(text: string, existing: ExistingProduct[]): PriceListPlan {
  const { items, issues } = parsePriceList(text);
  const tagged = existing.filter((p) => p.importTag === PRICE_LIST_IMPORT_TAG);
  const byKey = new Map(tagged.map((p) => [`${p.category}|${p.region ?? ""}|${key(p.name)}|${key(p.vehicle ?? "")}`, p]));
  const plan: PriceListPlan = { insert: [], update: [], deactivate: [], issues };
  const used = new Set<string>();
  for (const it of items) {
    const ex = byKey.get(`${it.category}|${it.region ?? ""}|${key(it.name)}|${key(it.vehicle ?? "")}`);
    if (ex) {
      plan.update.push({ ...it, id: ex.id });
      used.add(ex.id);
    } else plan.insert.push(it);
  }
  plan.deactivate = tagged.filter((p) => !used.has(p.id)).map((p) => p.id);
  return plan;
}
