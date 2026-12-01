import { diffDays } from "./dates";
import { isOpenService } from "./ops";
import type { Assignment, Resource } from "./resources";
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
  alerts: string[];
}

/** Bảng điều hành 1 ngày: mọi đoàn đang trong tour hôm đó, kèm việc trong ngày và cảnh báo */
export function boardForDay(day: ISODate, bookings: Booking[], services: OpsService[], assignments: Assignment[], resources: Resource[]): BoardEntry[] {
  const res = new Map(resources.map((r) => [r.id, r]));
  return bookings
    .filter((b) => b.status !== "CANCELLED" && b.startDate <= day && day <= b.endDate)
    .map((b) => {
      const svs = services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED");
      const today = svs.filter((s) => s.date === day);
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
      if (day === b.startDate && !b.flightsInfo?.trim()) alerts.push("Chưa có thông tin chuyến bay đến");
      return {
        booking: b, dayNo: diffDays(b.startDate, day) + 1, arriving: day === b.startDate, departing: day === b.endDate,
        services: today, stay, checkOuts, staff, alerts,
      };
    })
    .sort((a, c) => Number(c.arriving) - Number(a.arriving) || c.alerts.length - a.alerts.length || a.booking.code.localeCompare(c.booking.code));
}
