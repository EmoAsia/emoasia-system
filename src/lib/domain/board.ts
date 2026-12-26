import { diffDays } from "./dates";
import { isOpenService } from "./ops";
import type { Assignment, Resource } from "./resources";
import { flightsOnDay, type Flight } from "./flights";
import type { Booking, ISODate, OpsService } from "./types";

/** Một đoàn trên bảng điều hành của 1 ngày */
export interface BoardEntry {
  booking: Booking;
  /** Ngày thứ mấy của tour */
  dayNo: number;
  arriving: boolean;
  departing: boolean;
  /** Dịch vụ diễn ra trong ngày (xe, tour, vé, guide, nhận phòng) */
  services: OpsService[];
  /** Khách sạn / tàu đêm nay */
  stay?: OpsService;
  checkOuts: OpsService[];
  staff: { resource: Resource; assignment: Assignment }[];
  /** Đón (hạ cánh trong ngày) / tiễn (cất cánh trong ngày) */
  pickups: Flight[];
  dropoffs: Flight[];
  alerts: string[];
}

/** Giờ của dịch vụ: ô Giờ, không có thì giờ gõ trong mô tả / chi tiết / ghi chú ("08:30", "8h30"; "5h" là thời lượng nên bỏ qua) */
export function serviceTime(s: Pick<OpsService, "startTime" | "description" | "detail" | "note">): string | undefined {
  if (s.startTime) return s.startTime;
  const m = `${s.description} ${s.detail ?? ""} ${s.note ?? ""}`.match(/(?<![\d:])([01]?\d|2[0-3])\s*[:hH]\s*([0-5]\d)(?!\d)/);
  if (!m) return undefined;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** Thứ tự trong ngày khi không có giờ: đi lại → guide → tour ghép → vé → bữa ăn → visa → khác → nhận phòng */
const DAY_ORDER: Record<string, number> = { FLIGHT: 0, TRANSPORT: 1, GUIDE: 2, JOIN_TOUR: 3, TICKET: 4, MEAL: 5, VISA: 6, OTHER: 7, HOTEL: 8, CANCELLATION: 9 };
export const sortDayServices = <T extends OpsService>(list: T[]): T[] =>
  [...list].sort((a, c) => (serviceTime(a) ?? "99:99").localeCompare(serviceTime(c) ?? "99:99") || (DAY_ORDER[a.category] ?? 9) - (DAY_ORDER[c.category] ?? 9));

/** Bảng điều hành 1 ngày: mọi đoàn đang trong tour hôm đó, kèm việc trong ngày và cảnh báo */
export function boardForDay(day: ISODate, bookings: Booking[], services: OpsService[], assignments: Assignment[], resources: Resource[], flights: Flight[] = []): BoardEntry[] {
  const res = new Map(resources.map((r) => [r.id, r]));
  return bookings
    .filter((b) => b.status !== "CANCELLED" && b.startDate <= day && day <= b.endDate)
    .map((b) => {
      const svs = services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED");
      const today = sortDayServices(svs.filter((s) => s.date === day));
      const stay = svs.find((s) => s.category === "HOTEL" && s.date && s.checkOut && s.date <= day && day < s.checkOut);
      const checkOuts = svs.filter((s) => s.category === "HOTEL" && s.checkOut === day);
      const staff = assignments
        .filter((a) => a.bookingId === b.id && a.dateFrom <= day && day <= a.dateTo)
        .map((a) => ({ resource: res.get(a.resourceId)!, assignment: a }))
        .filter((x) => x.resource);
      const alerts: string[] = [];
      const open = today.filter(isOpenService);
      if (open.length) alerts.push(`${open.length} dịch vụ hôm nay chưa được NCC xác nhận`);
      if (today.some((s) => s.category === "GUIDE") && !staff.some((x) => x.resource.kind === "GUIDE")) alerts.push("Có dịch vụ guide nhưng chưa phân công guide");
      if (today.some((s) => s.category === "TRANSPORT") && !staff.some((x) => x.resource.kind === "DRIVER")) alerts.push("Có xe nhưng chưa phân công tài xế");
      if (day < b.endDate && !stay) alerts.push("Chưa có nơi nghỉ đêm nay");
      const fs = flights.filter((f) => f.bookingId === b.id);
      const { pickups, dropoffs } = flightsOnDay(fs, day);
      if (day === b.startDate && !fs.some((f) => f.direction === "ARRIVAL")) alerts.push("Chưa có chuyến bay đến");
      if (day === b.endDate && !fs.some((f) => f.direction === "DEPARTURE")) alerts.push("Chưa có chuyến bay về");
      return {
        booking: b, dayNo: diffDays(b.startDate, day) + 1, arriving: day === b.startDate, departing: day === b.endDate,
        services: today, stay, checkOuts, staff, pickups, dropoffs, alerts,
      };
    })
    // Đoàn có cảnh báo lên đầu, rồi đoàn đến / về trong ngày
    .sort((a, c) => Number(c.alerts.length > 0) - Number(a.alerts.length > 0) || Number(c.arriving || c.departing) - Number(a.arriving || a.departing) || c.alerts.length - a.alerts.length || a.booking.code.localeCompare(c.booking.code));
}

/** 1 lượt đón đoàn đến / tiễn đoàn về trong ngày: chuyến bay, xe, guide, khách sạn đêm đầu; `missing` = phần chưa xong */
export interface Transfer {
  kind: "IN" | "OUT";
  day: ISODate;
  time?: string;
  booking: Booking;
  flight?: string;
  car?: string;
  guide?: string;
  stay?: string;
  missing: string[];
}

export function transfersOn(day: ISODate, entries: BoardEntry[]): Transfer[] {
  const out: Transfer[] = [];
  for (const e of entries) {
    for (const kind of ["IN", "OUT"] as const) {
      if (!(kind === "IN" ? e.arriving : e.departing)) continue;
      const flights = kind === "IN" ? e.pickups.filter((f) => f.direction === "ARRIVAL") : e.dropoffs.filter((f) => f.direction === "DEPARTURE");
      const cars = e.services.filter((s) => s.category === "TRANSPORT");
      const car = kind === "IN" ? cars[0] : cars.at(-1);
      const person = (k: Resource["kind"]) => { const r = e.staff.find((x) => x.resource.kind === k)?.resource; return r && [r.name, r.phone].filter(Boolean).join(" "); };
      const driver = car?.driverInfo ?? person("DRIVER");
      const guide = e.services.find((s) => s.category === "GUIDE");
      out.push({
        kind, day, booking: e.booking,
        time: (kind === "IN" ? flights[0]?.arrTime : flights[0]?.depTime) ?? (car && serviceTime(car)),
        flight: flights.map((f) => `${f.flightNo} ${f.depAirport} ${f.depTime} → ${f.arrAirport} ${f.arrTime}`).join("; ") || undefined,
        car: car && (car.selfBooked ? "khách tự đi" : [car.supplierName ?? car.description, car.detail, driver].filter(Boolean).join(" · ")),
        guide: person("GUIDE") ?? (guide && (guide.supplierName ?? guide.description)),
        stay: kind === "IN" ? e.stay && (e.stay.supplierName ?? e.stay.description) : undefined,
        missing: [
          !flights.length && "chưa có chuyến bay",
          !car ? "chưa có xe" : !car.selfBooked && isOpenService(car) ? "xe chưa xác nhận" : !car.selfBooked && !driver && "chưa có lái xe",
        ].filter((x): x is string => !!x),
      });
    }
  }
  return out.sort((a, b) => (a.time ?? "99:99").localeCompare(b.time ?? "99:99") || a.booking.customerName.localeCompare(b.booking.customerName));
}
