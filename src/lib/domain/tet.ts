import { addDays, diffDays } from "./dates";
import type { ISODate } from "./types";

/** Mùng 1 Tết (dương lịch, giờ Việt Nam). Hết bảng thì các hàm dưới coi như không phải Tết — thêm năm ở đây */
const TET: Record<number, ISODate> = {
  2022: "2022-02-01", 2023: "2023-01-22", 2024: "2024-02-10", 2025: "2025-01-29", 2026: "2026-02-17", 2027: "2027-02-06", 2028: "2028-01-26",
  2029: "2029-02-13", 2030: "2030-02-02", 2031: "2031-01-23", 2032: "2032-02-11", 2033: "2033-01-31", 2034: "2034-02-19", 2035: "2035-02-08",
};

/** Mùng 1 Tết của năm (undefined khi hết bảng) */
export const tetDay = (year: number): ISODate | undefined => TET[year];

const yearOf = (d: ISODate) => Number(d.slice(0, 4));
/** Số ngày so với Mùng 1 của năm đó (−1 = 30 Tết) */
const offset = (d: ISODate): number | undefined => (TET[yearOf(d)] ? diffDays(TET[yearOf(d)], d) : undefined);

/** Quanh Tết (giá Tết của NCC thường nằm trong khoảng này): 10 ngày trước – 12 ngày sau Mùng 1 */
export function nearTet(d: ISODate): boolean {
  const o = offset(d);
  return o !== undefined && o >= -10 && o <= 12;
}

/** Những ngày Tết chính (30 Tết – Mùng 5): thiếu giá Tết là rất dễ báo thiếu vốn */
export function isTet(d: ISODate): boolean {
  const o = offset(d);
  return o !== undefined && o >= -1 && o <= 4;
}

/** Ngày tương ứng `n` năm trước (n âm = năm sau): quanh Tết theo ngày Tết (Mùng 2 ↔ Mùng 2), còn lại cùng ngày dương lịch */
export function sameDayYearsAgo(d: ISODate, n: number): ISODate {
  const y = yearOf(d) - n;
  if (nearTet(d) && TET[y]) return addDays(TET[y], offset(d)!);
  return d.slice(5) === "02-29" ? `${y}-02-28` : `${y}${d.slice(4)}`;
}
