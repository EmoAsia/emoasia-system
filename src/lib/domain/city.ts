import type { Product, Region } from "./catalog";

/**
 * Điểm đến (thành phố) dùng chung — đợt 1 của "lộ trình theo điểm dừng":
 * sản phẩm danh mục gắn 1 / nhiều thành phố, mỗi ngày của báo giá / tour mẫu chọn 1 thành phố (nơi nghỉ đêm),
 * dịch vụ của ngày lọc theo thành phố đó.
 */
export interface City {
  id: string;
  code: string;
  /** Tên hiện cho khách ("Overnight: Hanoi") */
  nameEn: string;
  nameVi: string;
  region?: Region;
  /** Cách viết khác / địa danh thuộc thành phố */
  aliases: string[];
  sort: number;
  active: boolean;
}

/** Chuẩn hoá để so khớp: bỏ dấu, hoa / thường, ký tự đặc biệt → dấu cách */
export const cityNorm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Các cụm dùng để nhận ra thành phố trong tên sản phẩm / chữ cũ */
export const cityTerms = (c: Pick<City, "nameEn" | "nameVi" | "aliases">) =>
  [...new Set([c.nameEn, c.nameVi, ...c.aliases].map(cityNorm).filter((t) => t.length >= 2))];

/** Thành phố nhắc tới trong chữ (khớp nguyên cụm từ: "HN" khớp "Xe đón HN", không khớp "Hanh") — theo thứ tự danh sách */
export function matchCities(text: string, cities: Pick<City, "id" | "nameEn" | "nameVi" | "aliases" | "active">[]): string[] {
  const hay = ` ${cityNorm(text)} `;
  return cities.filter((c) => c.active && cityTerms(c).some((t) => hay.includes(` ${t} `))).map((c) => c.id);
}

/** Chữ (vd. nơi nghỉ cũ "Ha Noi") trùng đúng tên / cách viết của 1 thành phố */
export function cityOfText<C extends Pick<City, "nameEn" | "nameVi" | "aliases" | "active">>(text: string | undefined, cities: C[]): C | undefined {
  const n = text ? cityNorm(text) : "";
  if (!n) return undefined;
  const flat = n.replace(/ /g, "");
  return cities.find((c) => c.active && cityTerms(c).some((t) => t === n || t.replace(/ /g, "") === flat));
}

/** Mã sân bay người dùng, AI hay gõ thay mã thành phố */
const AIRPORTS: Record<string, string> = { SGN: "SAIGON", HAN: "HANOI", DAD: "DA_NANG", PQC: "PHU_QUOC", CXR: "NHA_TRANG", HUI: "HUE", DLI: "DA_LAT" };
/** Thành phố theo mã (không phân biệt hoa thường), mã sân bay, hoặc tên / cách viết khác ("HCM", "HA_NOI") */
export function cityByCode<C extends Pick<City, "code" | "nameEn" | "nameVi" | "aliases" | "active">>(cities: C[], code: string): C | undefined {
  const k = code.trim().toUpperCase(), of = (v: string) => cities.find((c) => c.code.toUpperCase() === v);
  return of(k) ?? (AIRPORTS[k] ? of(AIRPORTS[k]) : undefined) ?? cityOfText(k.replace(/_/g, " "), cities);
}

/**
 * Sản phẩm có thuộc thành phố không: đã gắn thành phố → theo danh sách; chưa gắn → theo miền (không có miền = dịch vụ chung, luôn hiện).
 */
export function productInCity(p: Pick<Product, "region"> & { cityIds?: string[] }, city: Pick<City, "id" | "region"> | undefined): boolean {
  if (!city) return true;
  if (p.cityIds?.length) return p.cityIds.includes(city.id);
  return !p.region || !city.region || p.region === city.region;
}

/** Sản phẩm cùng miền với thành phố (mức lọc rộng hơn) */
export function productInRegion(p: Pick<Product, "region"> & { cityIds?: string[] }, region: Region | undefined, cityRegion: (id: string) => Region | undefined): boolean {
  if (!region) return true;
  if (p.cityIds?.length) return p.cityIds.some((id) => cityRegion(id) === region);
  return !p.region || p.region === region;
}

/** Gợi ý gắn thành phố cho sản phẩm theo tên + ghi chú (vd. "Thành phố: Hội An" của file NCC) */
export function suggestProductCities(p: Pick<Product, "name" | "ruleNote" | "vehicle">, cities: Pick<City, "id" | "nameEn" | "nameVi" | "aliases" | "active">[]): string[] {
  return matchCities(`${p.name} ${p.ruleNote ?? ""}`, cities);
}
