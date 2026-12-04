import { addDays, fmtDate } from "./dates";
import type { Booking, ID, ISODate, Traveller } from "./types";

/**
 * Chuyến bay của đoàn (DESIGN.md D20): sales nhập từ vé của khách, điều hành dùng để đón tiễn / đặt vé nội địa.
 * Ngày giờ là giờ địa phương tại từng sân bay, đúng như trên vé (không quy đổi múi giờ).
 */
export const FLIGHT_DIRECTIONS = ["ARRIVAL", "DEPARTURE", "DOMESTIC"] as const;
export type FlightDirection = (typeof FLIGHT_DIRECTIONS)[number];
export const FLIGHT_DIRECTION_LABEL: Record<FlightDirection, string> = { ARRIVAL: "Đến Việt Nam", DEPARTURE: "Rời Việt Nam", DOMESTIC: "Nội địa" };
export const FLIGHT_BOOKED_BY = ["CUSTOMER", "COMPANY"] as const;
export type FlightBookedBy = (typeof FLIGHT_BOOKED_BY)[number];
export const FLIGHT_BOOKED_BY_LABEL: Record<FlightBookedBy, string> = { CUSTOMER: "Khách tự đặt vé", COMPANY: "Công ty đặt vé" };

export interface Flight {
  id: ID;
  bookingId: ID;
  direction: FlightDirection;
  flightNo: string;
  depAirport: string;
  arrAirport: string;
  depDate: ISODate;
  depTime: string;
  arrDate: ISODate;
  arrTime: string;
  /** Rỗng = cả đoàn (kể cả khách thêm sau) */
  travellerIds: ID[];
  bookedBy: FlightBookedBy;
  pnr?: string;
  note?: string;
  createdAt?: string;
}

/** Sân bay Việt Nam hay dùng (gợi ý khi nhập; sân bay nước ngoài gõ mã IATA) */
export const VN_AIRPORTS: [string, string][] = [
  ["HAN", "Hà Nội (Nội Bài)"], ["SGN", "TP.HCM (Tân Sơn Nhất)"], ["DAD", "Đà Nẵng"], ["CXR", "Nha Trang (Cam Ranh)"], ["PQC", "Phú Quốc"],
  ["HPH", "Hải Phòng (Cát Bi)"], ["VDO", "Quảng Ninh (Vân Đồn)"], ["HUI", "Huế (Phú Bài)"], ["VDH", "Đồng Hới"], ["VII", "Vinh"], ["THD", "Thanh Hoá (Thọ Xuân)"],
  ["DIN", "Điện Biên"], ["DLI", "Đà Lạt (Liên Khương)"], ["UIH", "Quy Nhơn (Phù Cát)"], ["TBB", "Tuy Hoà"], ["PXU", "Pleiku"], ["BMV", "Buôn Ma Thuột"],
  ["VCL", "Chu Lai"], ["VCA", "Cần Thơ"], ["VKG", "Rạch Giá"], ["CAH", "Cà Mau"], ["VCS", "Côn Đảo"],
];

// 2 ký tự hãng (chữ + chữ, chữ + số hoặc số + chữ) + 1–4 chữ số + hậu tố chữ tuỳ chọn
const FLIGHT_NO = /^(?:[A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])[0-9]{1,4}[A-Z]?$/;
const AIRPORT = /^[A-Z]{3}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "vn 123" → "VN123"; "VN0123" giữ nguyên */
export const normalizeFlightNo = (s: string) => s.toUpperCase().replace(/[\s.-]+/g, "");
export const normalizeAirport = (s: string) => s.trim().toUpperCase();
/** "9:05" → "09:05" */
export const normalizeTime = (s: string) => {
  const m = s.trim().match(/^(\d{1,2})[:h.](\d{2})$/i);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : s.trim();
};

export type FlightInput = Omit<Flight, "id" | "bookingId" | "createdAt">;

/** Lỗi chặn lưu (theo trường) — mã chuyến, sân bay, ngày giờ phải đúng dạng */
export function flightErrors(f: FlightInput): Partial<Record<keyof FlightInput, string>> {
  const e: Partial<Record<keyof FlightInput, string>> = {};
  if (!FLIGHT_DIRECTIONS.includes(f.direction)) e.direction = "Chọn loại chuyến";
  if (!f.flightNo) e.flightNo = "Nhập mã chuyến bay";
  else if (!FLIGHT_NO.test(f.flightNo)) e.flightNo = "Mã chuyến không đúng dạng (vd. VN123, PR593, VJ1234)";
  if (!AIRPORT.test(f.depAirport)) e.depAirport = "Mã sân bay 3 chữ cái (vd. HAN)";
  if (!AIRPORT.test(f.arrAirport)) e.arrAirport = "Mã sân bay 3 chữ cái (vd. SGN)";
  else if (f.depAirport === f.arrAirport) e.arrAirport = "Sân bay đến trùng sân bay đi";
  if (!DATE.test(f.depDate ?? "")) e.depDate = "Nhập ngày cất cánh";
  if (!TIME.test(f.depTime)) e.depTime = "Giờ dạng HH:MM";
  if (!DATE.test(f.arrDate ?? "")) e.arrDate = "Nhập ngày hạ cánh";
  if (!TIME.test(f.arrTime)) e.arrTime = "Giờ dạng HH:MM";
  if (!e.depDate && !e.arrDate && (f.arrDate < addDays(f.depDate, -1) || f.arrDate > addDays(f.depDate, 2))) e.arrDate = "Ngày hạ cánh lệch quá xa ngày cất cánh";
  if (f.direction === "ARRIVAL" && !e.arrAirport && !VN_AIRPORT_CODES.has(f.arrAirport)) e.arrAirport = "Chuyến đến Việt Nam phải hạ cánh ở sân bay Việt Nam";
  if (f.direction === "DEPARTURE" && !e.depAirport && !VN_AIRPORT_CODES.has(f.depAirport)) e.depAirport = "Chuyến rời Việt Nam phải cất cánh từ sân bay Việt Nam";
  return e;
}
const VN_AIRPORT_CODES = new Set(VN_AIRPORTS.map(([c]) => c));

/** Khách trên chuyến (rỗng = cả đoàn) */
export const flightTravellers = (f: Pick<Flight, "travellerIds">, travellers: Traveller[]) =>
  f.travellerIds.length ? travellers.filter((t) => f.travellerIds.includes(t.id)) : travellers;

export const sortFlights = <T extends Pick<Flight, "depDate" | "depTime">>(xs: T[]) =>
  [...xs].sort((a, b) => `${a.depDate} ${a.depTime}`.localeCompare(`${b.depDate} ${b.depTime}`));

/** "VN123 · HAN 10:05 → SGN 12:15 · 08/12" (ngày hạ cánh hiện thêm nếu khác ngày cất cánh) */
export function flightLabel(f: Pick<Flight, "flightNo" | "depAirport" | "arrAirport" | "depDate" | "depTime" | "arrDate" | "arrTime">) {
  const arr = f.arrDate !== f.depDate ? `${f.arrTime} (${fmtDate(f.arrDate)})` : f.arrTime;
  return `${f.flightNo} · ${f.depAirport} ${f.depTime} → ${f.arrAirport} ${arr} · ${fmtDate(f.depDate)}`;
}

/** Cảnh báo (vẫn cho lưu): lệch lịch tour, giờ vô lý, khách chưa có chuyến đến / về */
export function flightWarnings(flights: Flight[], b: Pick<Booking, "startDate" | "endDate">, travellers: Traveller[]): string[] {
  const w: string[] = [];
  for (const f of sortFlights(flights)) {
    if (f.direction === "ARRIVAL" && f.arrDate !== b.startDate) w.push(`${f.flightNo} hạ cánh ${fmtDate(f.arrDate)}, tour bắt đầu ${fmtDate(b.startDate)}`);
    if (f.direction === "DEPARTURE" && f.depDate !== b.endDate) w.push(`${f.flightNo} cất cánh ${fmtDate(f.depDate)}, tour kết thúc ${fmtDate(b.endDate)}`);
    if (f.direction === "DOMESTIC") {
      if (`${f.arrDate} ${f.arrTime}` <= `${f.depDate} ${f.depTime}`) w.push(`${f.flightNo}: giờ hạ cánh không sau giờ cất cánh`);
      if (f.depDate < b.startDate || f.arrDate > b.endDate) w.push(`${f.flightNo} (nội địa) nằm ngoài ngày tour`);
    }
  }
  for (const dir of ["ARRIVAL", "DEPARTURE"] as const) {
    const fs = flights.filter((f) => f.direction === dir);
    const label = dir === "ARRIVAL" ? "chuyến đến" : "chuyến về";
    if (fs.length === 0) { w.push(`Chưa có ${label}`); continue; }
    if (fs.some((f) => f.travellerIds.length === 0)) continue;
    const covered = new Set(fs.flatMap((f) => f.travellerIds));
    const missing = travellers.filter((t) => !covered.has(t.id));
    if (missing.length) w.push(`${missing.length} khách chưa có ${label}: ${missing.slice(0, 4).map((t) => t.name).join(", ")}${missing.length > 4 ? "…" : ""}`);
  }
  return w;
}

/** Đủ chuyến đến và chuyến về chưa (checklist bàn giao / trước khởi hành) */
export const hasArrivalAndDeparture = (flights: Pick<Flight, "direction">[]) =>
  flights.some((f) => f.direction === "ARRIVAL") && flights.some((f) => f.direction === "DEPARTURE");

/** Thay đổi để báo bên kia: "VN123: giờ đến 13:15 → 15:40" */
export function describeFlightChanges(before: FlightInput, after: FlightInput, names: (ids: ID[]) => string): string[] {
  const out: string[] = [];
  const pair = (label: string, a: string, b: string) => { if (a !== b) out.push(`${label} ${a || "—"} → ${b || "—"}`); };
  pair("mã chuyến", before.flightNo, after.flightNo);
  pair("loại", FLIGHT_DIRECTION_LABEL[before.direction], FLIGHT_DIRECTION_LABEL[after.direction]);
  pair("chặng", `${before.depAirport}–${before.arrAirport}`, `${after.depAirport}–${after.arrAirport}`);
  pair("cất cánh", `${fmtDate(before.depDate)} ${before.depTime}`, `${fmtDate(after.depDate)} ${after.depTime}`);
  pair("hạ cánh", `${fmtDate(before.arrDate)} ${before.arrTime}`, `${fmtDate(after.arrDate)} ${after.arrTime}`);
  pair("khách", names(before.travellerIds), names(after.travellerIds));
  pair("đặt vé", FLIGHT_BOOKED_BY_LABEL[before.bookedBy], FLIGHT_BOOKED_BY_LABEL[after.bookedBy]);
  pair("PNR", before.pnr ?? "", after.pnr ?? "");
  pair("ghi chú", before.note ?? "", after.note ?? "");
  return out;
}

/** Chuyến bay theo ngày cho bảng điều hành / nhắc việc: đón (hạ cánh trong ngày) và tiễn (cất cánh trong ngày) */
export function flightsOnDay(flights: Flight[], day: ISODate) {
  return {
    pickups: sortFlights(flights.filter((f) => f.arrDate === day && f.direction !== "DEPARTURE")),
    dropoffs: sortFlights(flights.filter((f) => f.depDate === day && f.direction !== "ARRIVAL")),
  };
}
