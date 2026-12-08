import { addDays } from "./dates";
import type { QuoteLine } from "./quote";
import type { ISODate } from "./types";

/**
 * Quy tắc xe theo khu vực: nơi hạn chế xe từ ngoài vào (cỡ xe tối đa, ngày chỉ cho xe local).
 * Báo giá có xe riêng đi vào khu vực mà chưa có dòng xe local trong khu vực → cảnh báo (không tự thêm).
 * Thêm khu vực mới = thêm 1 mục vào `VEHICLE_ZONES`.
 */
export interface VehicleZoneRule {
  /** Mã thành phố (ô Điểm đến của ngày) — ngày ở khu vực */
  cityCode: string;
  /** Tên hiện trong cảnh báo */
  name: string;
  /** Vùng xe local được chạy ("thị trấn Sapa") */
  area: string;
  /** Tên dòng có khu vực (không dấu, chữ thường) */
  match: RegExp;
  /** Nơi xuất phát ngoài khu vực: tên dòng có → xe từ ngoài vào */
  from: RegExp;
  /** Hoặc km định mức từ mức này → xe từ ngoài vào */
  minKm?: number;
  /** Điểm trong khu vực (xe local) */
  localMatch: RegExp;
  /** Xe local dù tên có nơi xuất phát (vd. đón ga Lào Cai) */
  localAlso?: RegExp;
  /** Ví dụ điểm cho câu cảnh báo */
  examples: string;
  /** Cỡ xe tối đa được chạy trong khu vực */
  maxSeats?: number;
  /** Các ngày trong tuần (0 = CN) chỉ xe local được chạy, kèm câu giải thích */
  localOnly?: { weekdays: number[]; reason: string };
}

export const VEHICLE_ZONES: VehicleZoneRule[] = [
  {
    // Ghi chú trong "Bảng tính giá template": thị trấn chỉ cho xe ≤ 16 chỗ; thứ 6 – CN xe biển tỉnh khác không được chạy
    cityCode: "SAPA",
    name: "Sapa",
    area: "thị trấn Sapa",
    match: /sa ?pa/,
    from: /ha ?noi/,
    minKm: 300,
    localMatch: /cat cat|ban mong|fansipan|lao chai|ta van|thac bac|cau kinh|moana|thi tran sa ?pa|tt sa ?pa|ga lao cai/,
    localAlso: /ga lao cai/,
    examples: "Cát Cát, Fansipan…",
    maxSeats: 16,
    localOnly: { weekdays: [5, 6, 0], reason: "thứ 6 – CN xe biển tỉnh khác không được chạy" },
  },
];

type ZoneLine = Pick<QuoteLine, "category" | "unit" | "name"> & { km?: number | null };

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
/** Dòng xe riêng (không phải vé theo khách) */
const isPrivateVehicle = (l: Pick<QuoteLine, "category" | "unit">) => l.category === "TRANSPORT" && l.unit !== "PAX" && l.unit !== "TICKET";

/** Xe riêng từ ngoài đi vào khu vực (theo xe — cả dòng tự nhập; tên có nơi xuất phát hoặc km định mức đủ xa) */
export function isInboundVehicle(l: ZoneLine, z: VehicleZoneRule): boolean {
  if (!isPrivateVehicle(l)) return false;
  const n = fold(l.name);
  if (!z.match.test(n) || /phu thu|don ben|tien ben/.test(n)) return false;
  return (z.minKm !== undefined && (l.km ?? 0) >= z.minKm) || z.from.test(n);
}

/** Xe local chạy trong khu vực */
export function isLocalVehicle(l: ZoneLine, z: VehicleZoneRule): boolean {
  if (!isPrivateVehicle(l)) return false;
  const n = fold(l.name);
  if (z.from.test(n) && !z.localAlso?.test(n)) return false;
  return z.localMatch.test(n);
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
 * Cảnh báo xe theo khu vực cho 1 báo giá.
 * `dayCities`: mã thành phố nghỉ đêm của từng ngày (ô Điểm đến); ngày ở khu vực = các ngày đó + ngày hôm sau
 * (ngày rời đi vẫn tham quan). Không có ngày nào ở khu vực → lấy ngày của dòng xe đi vào và ngày hôm sau.
 */
export function zoneVehicleWarnings(
  lines: (ZoneLine & Pick<QuoteLine, "dayNo">)[],
  o: { startDate?: ISODate; dayCities?: { dayNo: number; cityCode?: string }[] },
  zones: VehicleZoneRule[] = VEHICLE_ZONES,
): string[] {
  return zones.flatMap((z) => {
    const inbound = lines.filter((l) => isInboundVehicle(l, z));
    if (!inbound.length || lines.some((l) => isLocalVehicle(l, z))) return [];
    const out: string[] = [];
    const addLocal = `thêm xe local cho các điểm ở ${z.name} (${z.examples})`;
    if (z.maxSeats !== undefined) {
      const big = inbound.map((l) => seatsOfVehicle(l.name)).filter((s): s is number => s !== null && s > z.maxSeats!);
      if (big.length) out.push(`Xe đi ${z.name} ${Math.max(...big)} chỗ không chạy được trong ${z.area} (chỉ xe ≤ ${z.maxSeats} chỗ) — ${addLocal}`);
    }
    if (z.localOnly && o.startDate) {
      const zoneDays = (o.dayCities ?? []).filter((d) => d.cityCode === z.cityCode).map((d) => d.dayNo);
      const base = zoneDays.length ? zoneDays : inbound.map((l) => l.dayNo).filter((d): d is number => !!d);
      const dayNos = [...new Set(base.flatMap((d) => [d, d + 1]))].sort((a, b) => a - b);
      const hit = dayNos.map((d) => addDays(o.startDate!, d - 1)).filter((d) => z.localOnly!.weekdays.includes(weekday(d)));
      if (hit.length) out.push(`Ở ${z.name} vào ${hit.map((d) => `${WD[weekday(d)]} ${dm(d)}`).join(", ")}: ${z.localOnly.reason} trong ${z.area} — ${addLocal}`);
    }
    return out;
  });
}
