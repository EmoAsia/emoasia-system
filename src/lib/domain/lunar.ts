/** Âm lịch Việt Nam (múi giờ +7, thuật toán Hồ Ngọc Đức) — chỉ cần đổi ngày âm sang dương để tính Tết, Giỗ Tổ */
import type { ISODate } from "./types";

const TZ = 7 / 24;
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);
/** Số ngày Julius ↔ ngày dương */
const jdn = (d: ISODate) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000) + 2_440_588;
const isoOf = (jd: number): ISODate => new Date((jd - 2_440_588) * 86_400_000).toISOString().slice(0, 10);

/** Ngày sóc thứ k kể từ 1/1/1900 */
function newMoon(k: number): number {
  const T = k / 1236.85, T2 = T * T, T3 = T2 * T;
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const N = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  const jd = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3 + 0.00033 * sin(166.56 + 132.87 * T - 0.009173 * T2);
  const c = (0.1734 - 0.000393 * T) * sin(M) + 0.0021 * sin(2 * M) - 0.4068 * sin(N) + 0.0161 * sin(2 * N) - 0.0004 * sin(3 * N) + 0.0104 * sin(2 * F) - 0.0051 * sin(M + N)
    - 0.0074 * sin(M - N) + 0.0004 * sin(2 * F + M) - 0.0004 * sin(2 * F - M) - 0.0006 * sin(2 * F + N) + 0.001 * sin(2 * F - N) + 0.0005 * sin(2 * N + M);
  const dt = -0.000278 + 0.000265 * T + 0.000262 * T2;
  return Math.floor(jd + c - dt + 0.5 + TZ);
}

/** Cung hoàng đạo (0–11) của mặt trời lúc 0h ngày `jd`; 9 = từ Đông chí */
function sunSector(jd: number): number {
  const T = (jd - 0.5 - TZ - 2451545) / 36525, T2 = T * T;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L = 280.46645 + 36000.76983 * T + 0.0003032 * T2 + (1.9146 - 0.004817 * T - 0.000014 * T2) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.00029 * sin(3 * M);
  return Math.floor((((L % 360) + 360) % 360) / 30);
}

const kOf = (jd: number) => Math.floor((jd - 2415021.076998695) / 29.530588853);
/** Mùng 1 tháng 11 âm (tháng chứa Đông chí) của năm dương `y` */
function month11(y: number): number {
  const k = kOf(jdn(`${y}-12-31`)), nm = newMoon(k);
  return sunSector(nm) >= 9 ? newMoon(k - 1) : nm;
}

/** Ngày âm `day`/`month` (tháng thường) của năm âm `year` → ngày dương */
export function lunarToSolar(day: number, month: number, year: number): ISODate {
  const a = month11(month < 11 ? year - 1 : year), b = month11(month < 11 ? year : year + 1);
  const k = Math.floor(0.5 + (a - 2415021.076998695) / 29.530588853);
  let off = month - 11 + (month < 11 ? 12 : 0);
  if (b - a > 365) {
    // Năm nhuận: tháng nhuận là tháng đầu tiên không có trung khí
    let i = 1;
    while (i < 14 && sunSector(newMoon(k + i)) !== sunSector(newMoon(k + i + 1))) i++;
    if (off >= i) off++;
  }
  return isoOf(newMoon(k + off) + day - 1);
}
