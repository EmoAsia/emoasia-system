import { addDays } from "./dates";
import type { QuoteLine } from "./quote";
import type { ISODate } from "./types";

/**
 * Quy tắc xe ở Sapa (ghi chú trong "Bảng tính giá template"):
 * - thị trấn Sapa chỉ cho xe ≤ 16 chỗ: xe Hà Nội – Sapa lớn hơn vẫn chạy tuyến dài nhưng đi các điểm trong Sapa phải thuê xe local;
 * - thứ 6 – chủ nhật xe biển tỉnh khác không được chạy trong Sapa: bắt buộc xe local.
 * Báo giá có xe riêng Hà Nội – Sapa mà chưa có dòng xe local trong Sapa → cảnh báo (không tự thêm).
 */
export const SAPA_MAX_SEATS = 16;

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

/** Xe riêng tuyến dài Hà Nội – Sapa (theo xe — cả dòng tự nhập; có km định mức ≥ 300 hoặc tên có Hà Nội) */
export function isSapaLongHaul(l: Pick<QuoteLine, "category" | "unit" | "name"> & { km?: number | null }): boolean {
  if (l.category !== "TRANSPORT" || l.unit === "PAX" || l.unit === "TICKET") return false;
  const n = fold(l.name);
  if (!/sa ?pa/.test(n) || /phu thu|don ben|tien ben/.test(n)) return false;
  return (l.km ?? 0) >= 300 || /ha ?noi/.test(n);
}

/** Xe local chạy trong Sapa (Cát Cát, Fansipan, Lao Chải – Tả Van, cầu Kính, ăn tối thị trấn, ga Lào Cai…) */
export function isSapaLocal(l: Pick<QuoteLine, "category" | "name"> & { km?: number | null; unit?: string }): boolean {
  if (l.category !== "TRANSPORT" || l.unit === "PAX") return false;
  const n = fold(l.name);
  if (/ha ?noi/.test(n) && !/ga lao cai/.test(n)) return false;
  return /cat cat|ban mong|fansipan|lao chai|ta van|thac bac|cau kinh|moana|thi tran sa ?pa|tt sa ?pa|ga lao cai/.test(n);
}

/** Số chỗ của xe đọc từ tên dòng ("· 29 chỗ", "Limousine 28") */
export function seatsOfVehicle(name: string): number | null {
  const m = /(\d+)\s*chỗ/i.exec(name) ?? /limousine\s*(\d+)/i.exec(name);
  return m ? Number(m[1]) : null;
}

const WD = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const weekday = (d: ISODate) => new Date(`${d}T00:00:00Z`).getUTCDay();
const dm = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * Cảnh báo xe ở Sapa cho 1 báo giá.
 * `sapaDays`: các ngày nghỉ đêm ở Sapa (ô Điểm đến); ngày ở Sapa = các ngày đó + ngày hôm sau (ngày rời Sapa vẫn tham quan).
 * Không có điểm đến Sapa → lấy ngày của dòng xe Hà Nội – Sapa và ngày hôm sau.
 */
export function sapaWarnings(
  lines: (Pick<QuoteLine, "category" | "unit" | "name" | "dayNo"> & { km?: number | null })[],
  o: { startDate?: ISODate; sapaDays?: number[] },
): string[] {
  const long = lines.filter(isSapaLongHaul);
  if (!long.length || lines.some(isSapaLocal)) return [];
  const out: string[] = [];
  const big = long.map((l) => seatsOfVehicle(l.name)).filter((s): s is number => s !== null && s > SAPA_MAX_SEATS);
  if (big.length) out.push(`Xe Hà Nội – Sapa ${Math.max(...big)} chỗ không chạy được trong thị trấn Sapa (chỉ xe ≤ ${SAPA_MAX_SEATS} chỗ) — thêm xe local cho các điểm ở Sapa (Cát Cát, Fansipan…)`);
  if (o.startDate) {
    const base = o.sapaDays?.length ? o.sapaDays : long.map((l) => l.dayNo).filter((d): d is number => !!d);
    const dayNos = [...new Set(base.flatMap((d) => [d, d + 1]))].sort((a, b) => a - b);
    const weekend = dayNos.map((d) => addDays(o.startDate!, d - 1)).filter((d) => [5, 6, 0].includes(weekday(d)));
    if (weekend.length)
      out.push(`Ở Sapa vào ${weekend.map((d) => `${WD[weekday(d)]} ${dm(d)}`).join(", ")}: thứ 6 – CN xe biển tỉnh khác không được chạy trong Sapa — thêm xe local cho các điểm ở Sapa`);
  }
  return out;
}
