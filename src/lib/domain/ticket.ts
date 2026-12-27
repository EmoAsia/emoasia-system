import { cityNorm as norm } from "./city";
import { addDays } from "./dates";
import { flightErrors, normalizeAirport, normalizeFlightNo, normalizeTime, VN_AIRPORTS, type Flight, type FlightDirection, type FlightInput } from "./flights";

/** Đọc vé máy bay (docs/PASSPORT.md): AI chép chữ trên vé, phần này kiểm lại và ghép với chuyến / khách đã có. Vé không có mã kiểm tra như hộ chiếu */

/** AI chép từ 1 chặng trên vé; không đọc được → null */
export interface RawFlight {
  flightNo: string | null;
  depAirport: string | null;
  arrAirport: string | null;
  /** Vé chỉ in tên thành phố, mã sân bay do AI suy ra */
  airportFromName: boolean;
  /** YYYY-MM-DD; vé không in năm: --MM-DD */
  depDate: string | null;
  depTime: string | null;
  arrDate: string | null;
  arrTime: string | null;
  pnr: string | null;
  passengers: string[];
}

export type TicketField = "flightNo" | "depAirport" | "arrAirport" | "depDate" | "depTime" | "arrDate" | "arrTime";
export type ScannedFlight = Record<TicketField, string> & { pnr: string; passengers: string[]; issues: Partial<Record<TicketField, string>> };

const VN = new Set(VN_AIRPORTS.map(([c]) => c));
/** Loại chuyến theo sân bay; không chạm Việt Nam → undefined */
export const directionOf = (dep: string, arr: string): FlightDirection | undefined =>
  VN.has(dep) ? (VN.has(arr) ? "DOMESTIC" : "DEPARTURE") : VN.has(arr) ? "ARRIVAL" : undefined;

const real = (iso: string) => {
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso;
};
/** Ngày trên vé; không in năm → năm gần ngày tour nhất */
function readDate(raw: string | null, near: string): { iso: string; guessed: boolean } {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && real(raw)) return { iso: raw, guessed: false };
  const m = raw?.match(/^-{0,2}(\d{2}-\d{2})$/);
  if (!m) return { iso: "", guessed: false };
  const y = Number(near.slice(0, 4));
  const best = [y - 1, y, y + 1].map((n) => `${n}-${m[1]}`).filter(real).sort((a, b) => Math.abs(Date.parse(a) - Date.parse(near)) - Math.abs(Date.parse(b) - Date.parse(near)))[0];
  return { iso: best ?? "", guessed: !!best };
}

/** Kiểm một chặng. Chặng ngoài Việt Nam (nối chuyến) → undefined: app chỉ quản lý chuyến có đón tiễn ở Việt Nam */
export function reviewFlight(raw: RawFlight, startDate: string): ScannedFlight | undefined {
  const issues: ScannedFlight["issues"] = {};
  const dep = normalizeAirport(raw.depAirport ?? ""), arr = normalizeAirport(raw.arrAirport ?? "");
  const both = /^[A-Z]{3}$/.test(dep) && /^[A-Z]{3}$/.test(arr);
  if (both && !directionOf(dep, arr)) return undefined;
  if (!both && !raw.flightNo && !raw.depDate) return undefined;
  if (raw.airportFromName) { issues.depAirport = "Vé chỉ in tên thành phố"; issues.arrAirport = "Vé chỉ in tên thành phố"; }
  const d = readDate(raw.depDate, startDate);
  if (d.guessed) issues.depDate = "Vé không in năm";
  const depTime = normalizeTime(raw.depTime ?? ""), arrTime = normalizeTime(raw.arrTime ?? "");
  const a = readDate(raw.arrDate, d.iso || startDate);
  let arrDate = a.iso;
  if (a.guessed) issues.arrDate = "Vé không in năm";
  if (!arrDate && d.iso) {
    arrDate = depTime && arrTime && arrTime < depTime ? addDays(d.iso, 1) : d.iso;
    issues.arrDate = "Vé không in ngày đến";
  }
  const f: ScannedFlight = { flightNo: normalizeFlightNo(raw.flightNo ?? ""), depAirport: dep, arrAirport: arr, depDate: d.iso, depTime, arrDate, arrTime, pnr: (raw.pnr ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""), passengers: [...new Set(raw.passengers.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean))], issues };
  // Trường trống hoặc sai dạng
  const err = flightErrors({ ...f, direction: directionOf(dep, arr) ?? "DOMESTIC", travellerIds: [], bookedBy: "CUSTOMER" }) as Partial<Record<TicketField, string>>;
  for (const k of ["flightNo", "depAirport", "arrAirport", "depDate", "depTime", "arrDate", "arrTime"] as const) if (err[k]) issues[k] = f[k] ? err[k] : "Không đọc được";
  if (f.depDate && f.depDate === f.arrDate && depTime && arrTime && arrTime <= depTime && directionOf(dep, arr) === "DOMESTIC") issues.arrTime = "Giờ đến không sau giờ bay";
  return f;
}

/** Mã chuyến để so: VN0123 = VN123 */
const noKey = (s: string) => normalizeFlightNo(s).replace(/^([A-Z0-9]{2})0+(?=\d)/, "$1");
/** Cùng một chuyến: cùng mã, cùng ngày cất cánh */
export const sameFlight = (a: Pick<FlightInput, "flightNo" | "depDate">, b: Pick<FlightInput, "flightNo" | "depDate">) => !!a.flightNo && !!a.depDate && noKey(a.flightNo) === noKey(b.flightNo) && a.depDate === b.depDate;

export const mergePnr = (...xs: (string | undefined)[]) => [...new Set(xs.flatMap((x) => (x ?? "").split(/[\s,/]+/)).filter(Boolean))].join(", ");

const TITLE = "MR|MRS|MS|MISS|MSTR|MASTER|MDM|DR|CHD|INF|ADT";
/** Tên trên vé "DELACRUZ/MARIACLARA MS" → các cách viết liền không danh xưng */
function ticketNames(raw: string): string[] {
  const words = norm(raw.replace(/\([^)]*\)/g, " ")).toUpperCase().split(" ").filter((w) => w && !new RegExp(`^(${TITLE})$`).test(w));
  const full = words.join("");
  // Danh xưng dính vào tên: "JOHNMR". Giữ cả bản chưa cắt vì tên có thể kết thúc như vậy thật
  const cut = full.replace(new RegExp(`(${TITLE})$`), "");
  return [...new Set([full, cut])].filter((x) => x.length >= 4);
}
/** Khách trong đoàn ứng với tên trên vé: không kể thứ tự họ / tên, viết liền, thiếu middle name. Nhiều người khớp → không chọn bừa */
export function matchPassenger<T extends { id: string; name: string }>(raw: string, travellers: T[]): T | undefined {
  const names = ticketNames(raw);
  const words = norm(raw).toUpperCase().split(" ").filter((w) => w && !new RegExp(`^(${TITLE})$`).test(w));
  const score = (t: T) => {
    const w = norm(t.name).toUpperCase().split(" ").filter(Boolean);
    const turns = w.map((_, i) => [...w.slice(i), ...w.slice(0, i)].join(""));
    if (names.some((n) => turns.includes(n))) return 2;
    if (names.some((n) => turns.some((x) => x.startsWith(n)))) return 1;
    return Math.min(w.length, words.length) >= 2 && (words.every((x) => w.includes(x)) || w.every((x) => words.includes(x))) ? 1 : 0;
  };
  const scored = travellers.map((t) => ({ t, s: score(t) })).filter((x) => x.s > 0);
  const top = scored.filter((x) => x.s === 2);
  return top.length === 1 ? top[0].t : top.length === 0 && scored.length === 1 ? scored[0].t : undefined;
}

export const findSameFlight = <T extends Pick<Flight, "flightNo" | "depDate">>(f: Pick<FlightInput, "flightNo" | "depDate">, known: T[]) => known.find((x) => sameFlight(f, x));

const LAND = /\b(bus|xe|coach|limousine|train|tau|cruise|ferry|show|entrance|tham quan)\b/;
/** Vé, giấy tờ dịch vụ khác — không phải hộ chiếu */
export const looksOtherPaper = (name: string) => looksTicket(name) || LAND.test(norm(name));
/** Tên thư mục / file nhắc tới vé máy bay ("Flight ticket", "FLIGHT HCMC - HN"); "Bus ticket" thì không */
export function looksTicket(name: string): boolean {
  const n = norm(name);
  return /\b(flights?|airlines?|airfare|boarding|may bay|vmb)\b/.test(n) || (/\b(e ?tickets?|tickets?|ve)\b/.test(n) && !LAND.test(n));
}
