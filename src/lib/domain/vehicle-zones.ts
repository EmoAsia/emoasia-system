import { addDays } from "./dates";
import type { QuoteLine } from "./quote";
import { quoteSortOf, type CoverageSkip } from "./tick-grid";
import type { ProductGroup } from "./quote-auto";
import type { ISODate } from "./types";

/**
 * Quy tắc xe theo khu vực: nơi hạn chế xe từ ngoài vào (cỡ xe tối đa, ngày chỉ cho xe local).
 * Báo giá có xe đi vào khu vực → hỏi xe local cho từng điểm (như các dòng con dưới xe Hà Nội – Sapa của sheet); chỉ nhắc, không tự thêm tiền.
 * Trong sheet chỉ Sapa có cụm dòng phụ thuộc nhau. Thêm khu vực mới = thêm 1 mục vào `VEHICLE_ZONES`.
 */
/** 1 chuyến xe local trong khu vực. Chữ so khớp: không dấu, chữ thường */
export interface ZoneTrip {
  key: string;
  label: string;
  /** Tên dòng xe local của chuyến này */
  car: RegExp;
  /** Chương trình / vé nhắc tới điểm này (không có = không suy ra được từ chữ) */
  place?: RegExp;
  /** Đưa khách + hành lý về khách sạn / ra bến: luôn cần khi đi xe ghép hoặc xe lớn không vào được, tính ở ngày tới và ngày rời đi */
  station?: boolean;
  /** Bữa tối ở khu vực cũng cần chuyến này */
  dinner?: boolean;
  /** Chỉ hỏi khi đi tàu hoả */
  train?: boolean;
  /** Chỉ hiện khi chương trình có nhắc */
  rare?: boolean;
  /** Đã có vé đi bằng cách khác (tàu Mường Hoa ra ga cáp treo) thì không nhắc xe nữa */
  instead?: RegExp;
}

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
  trips: ZoneTrip[];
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
    localMatch: /cat cat|ban mong|fansipan|lao chai|ta van|thac bac|cau kinh|moana|trong thi tran|thi tran sa ?pa|tt sa ?pa|ga lao cai/,
    localAlso: /ga lao cai/,
    trips: [
      { key: "catcat", label: "Cát Cát / Bản Mòng", car: /cat cat|ban mong/, place: /cat cat|ban mong|alpine coaster/ },
      { key: "fansipan", label: "Fansipan", car: /fansipan/, place: /fansipan|fanxipan/, instead: /muong hoa/ },
      { key: "town", label: "Trong thị trấn (bến ↔ khách sạn, ăn tối, Moana)", car: /thi tran|tt sa ?pa|moana/, place: /moana/, station: true, dinner: true },
      { key: "laochai", label: "Lao Chải - Tả Van", car: /lao chai|ta van/, place: /lao chai|ta van/ },
      { key: "thacbac", label: "Thác Bạc - Cầu Kính", car: /thac bac|cau kinh/, place: /thac bac|cau kinh|silver waterfall|love waterfall|glass bridge|rong may/, rare: true },
      { key: "laocai", label: "Ga Lào Cai", car: /ga lao cai/, train: true },
    ],
    maxSeats: 16,
    localOnly: { weekdays: [5, 6, 0], reason: "thứ 6 – CN xe biển tỉnh khác không được chạy" },
  },
];

type ZoneLine = Pick<QuoteLine, "category" | "unit" | "name"> & { km?: number | null; quantity?: number; times?: number };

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

const weekday = (d: ISODate) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** Đi xe ghép / tàu theo khách vào khu vực (rồi thuê xe riêng ở đó) */
const isSharedInbound = (l: ZoneLine, z: VehicleZoneRule) => {
  const n = fold(l.name);
  return l.category === "TRANSPORT" && !isPrivateVehicle(l) && z.match.test(n) && z.from.test(n) && !/phu thu/.test(n);
};

/** Dòng xe (riêng hoặc ghép) đi vào khu vực: các chuyến xe local hiện ngay dưới dòng này */
export const entersZone = (l: ZoneLine, zones: VehicleZoneRule[] = VEHICLE_ZONES) => zones.some((z) => isInboundVehicle(l, z) || isSharedInbound(l, z));

export interface LocalTrip {
  /** Mã lưu khi đánh dấu Không cần (`quote.coverage_skips.s`) */
  id: string;
  zone: string;
  area: string;
  label: string;
  /** Các ngày nên tính */
  days: number[];
  /** `open`: cần mà chưa có · `maybe`: chương trình không nhắc · `done`: đã có xe · `skip`: đã đánh dấu không cần */
  status: "open" | "maybe" | "done" | "skip";
  reason: string;
  car: RegExp;
}

export interface ZoneDay { dayNo: number; cityCode?: string; title?: string | null; text?: string | null; meals?: string | null }

/**
 * Xe local cần hỏi cho 1 báo giá. Bật khi: xe riêng lớn hơn cỡ cho phép; ở đó vào ngày chỉ cho xe local; hoặc đi xe ghép / tàu tới nơi.
 * Tour ghép trọn gói (JOIN_TOUR) đã gồm xe nên không hỏi.
 * Ngày ở khu vực = các ngày nghỉ đêm ở đó + ngày hôm sau (ngày rời đi vẫn tham quan); chưa có thì theo ngày của xe đi vào.
 */
export function localTrips(
  lines: (ZoneLine & Pick<QuoteLine, "dayNo">)[],
  o: { startDate?: ISODate; days: ZoneDay[]; skips?: CoverageSkip[] },
  zones: VehicleZoneRule[] = VEHICLE_ZONES,
): LocalTrip[] {
  return zones.flatMap((z) => {
    const cars = lines.filter((l) => isInboundVehicle(l, z)), shared = lines.filter((l) => isSharedInbound(l, z));
    if (!cars.length && !shared.length) return [];
    const stay = o.days.filter((d) => d.cityCode === z.cityCode).map((d) => d.dayNo);
    const base = stay.length ? stay : [...cars, ...shared].map((l) => l.dayNo).filter((d): d is number => !!d);
    const zoneDays = [...new Set(base.flatMap((d) => [d, d + 1]))].filter((d) => o.days.some((x) => x.dayNo === d)).sort((a, b) => a - b);
    const big = Math.max(0, ...cars.map((l) => seatsOfVehicle(l.name) ?? 0));
    const tooBig = z.maxSeats !== undefined && big > z.maxSeats;
    const localDay = (d: number) => !!z.localOnly && !!o.startDate && z.localOnly.weekdays.includes(weekday(addDays(o.startDate, d - 1)));
    const every = tooBig || shared.length > 0;
    if (!every && !zoneDays.some(localDay)) return [];
    // Xe chưa chọn ngày, chương trình chưa có nơi nghỉ: vẫn nhắc, tạm ở ngày đầu
    if (!zoneDays.length && o.days.length) zoneDays.push(o.days[0].dayNo);
    const reason = tooBig ? `xe ${big} chỗ không vào được ${z.area} (chỉ xe ≤ ${z.maxSeats} chỗ)` : shared.length ? `đi xe ghép / tàu tới ${z.name}` : z.localOnly!.reason;

    const here = o.days.filter((d) => zoneDays.includes(d.dayNo));
    const train = shared.some((l) => /tau hoa/.test(fold(l.name.split(" · ").at(-1) ?? "")));
    const tickets = lines.filter((l) => l.category === "TICKET");
    const placeDays = (re: RegExp, text: (d: ZoneDay) => string) => here.filter((d) => re.test(fold(text(d)))).map((d) => d.dayNo);
    const byTitle = z.trips.some((t) => t.place && (placeDays(t.place, (d) => d.title ?? "").length || tickets.some((l) => t.place!.test(fold(l.name)))));
    // Nội dung ngày hay nhắc cảnh ("under Fansipan peak"): chỉ dùng khi tiêu đề và vé không nói gì
    const found = (t: ZoneTrip) => {
      if (!t.place) return [];
      const own = tickets.filter((l) => t.place!.test(fold(l.name)));
      const titled = placeDays(t.place, (d) => (byTitle ? d.title ?? "" : d.text ?? ""));
      const ds = titled.length ? titled : own.map((l) => l.dayNo).filter((d): d is number => !!d);
      return ds.length ? ds : own.length ? zoneDays.slice(0, 1) : [];
    };
    const silent = !z.trips.some((t) => t.place && found(t).length);

    return z.trips.flatMap((t): LocalTrip[] => {
      if (t.train && !train) return [];
      const mentioned = found(t);
      const station = (t.station && (tooBig || (shared.length > 0 && !train))) || !!t.train;
      const dinner = t.dinner ? here.filter((d) => stay.includes(d.dayNo) && /D/.test(d.meals ?? "")).map((d) => d.dayNo) : [];
      const all = [...new Set([...(station ? [zoneDays[0], zoneDays.at(-1)] : []), ...mentioned, ...dinner].filter((d): d is number => !!d))].sort((a, b) => a - b);
      // Chương trình chưa viết gì về khu vực: hỏi hết như sheet
      const other = !!t.instead && tickets.some((l) => t.instead!.test(fold(l.name)));
      const needed = !other && (all.length > 0 || (silent && !!t.place && !t.rare && !t.station));
      if (t.rare && !all.length) return [];
      const days = (all.length ? all : zoneDays.slice(0, 1)).filter((d) => every || localDay(d));
      if (!days.length) return [];
      const id = `${z.cityCode}:${t.key}`, own = lines.filter((l) => isLocalVehicle(l, z) && t.car.test(fold(l.name)));
      // Ra bến / vào khách sạn cần xe cả ngày tới lẫn ngày đi: mới có một lượt thì còn thiếu lượt kia
      const ends = station ? [...new Set([zoneDays[0], zoneDays.at(-1)!])].filter((d) => days.includes(d)) : [];
      const left = ends.length > 1 && own.length && own.every((l) => l.dayNo) && own.reduce((n, l) => n + (l.quantity ?? 1) * (l.times ?? 1), 0) < ends.length ? ends.filter((d) => !own.some((l) => l.dayNo === d)) : [];
      if (left.length && !o.skips?.some((x) => x.s === id)) return [{ id, zone: z.name, area: z.area, label: t.label, days: left, status: "open", reason, car: t.car }];
      const status = own.length ? "done" : o.skips?.some((x) => x.s === id) ? "skip" : needed ? "open" : "maybe";
      return [{ id, zone: z.name, area: z.area, label: t.label, days, status, reason, car: t.car }];
    });
  });
}

/** Câu nhắc: còn thiếu xe local cho điểm nào, ngày nào */
export function localTripWarnings(trips: LocalTrip[]): string[] {
  const open = trips.filter((t) => t.status === "open");
  return [...new Set(open.map((t) => t.zone))].map((zone) => {
    const ts = open.filter((t) => t.zone === zone);
    return `Thiếu xe trong ${ts[0].area}: ${ts.map((t) => `${t.label} (ngày ${t.days.join(", ")})`).join(" · ")} — ${ts[0].reason}`;
  });
}

/** Dịch vụ xe trong danh mục cho 1 chuyến local (loại xe chọn sau theo số khách) */
export const localTripGroup = (t: Pick<LocalTrip, "car">, groups: Iterable<ProductGroup>, zones: VehicleZoneRule[] = VEHICLE_ZONES): ProductGroup | undefined =>
  [...groups]
    .filter((g) => g.category === "TRANSPORT" && t.car.test(fold(g.name)) && zones.some((z) => isLocalVehicle({ category: g.category, unit: g.options[0].product.unit, name: g.name }, z)))
    .sort((a, b) => (quoteSortOf(a.options) ?? 1e9) - (quoteSortOf(b.options) ?? 1e9))[0];
