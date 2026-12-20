import "server-only";
import type { CoreDB as DB } from "./data/repo";
import { boardForDay } from "./domain/board";
import { addDays, diffDays } from "./domain/dates";
import { sortFlights } from "./domain/flights";
import type { Booking } from "./domain/types";

/** Dữ liệu chung cho xác nhận cuối (khách) và phiếu guide: lịch theo ngày từ Phiếu điều tour */
export function bookingDocData(d: DB, b: Booking) {
  const days = Array.from({ length: Math.max(1, diffDays(b.startDate, b.endDate) + 1) }, (_, i) => addDays(b.startDate, i));
  const flights = sortFlights(d.flights.filter((f) => f.bookingId === b.id));
  const perDay = days.map((day) => ({ day, entry: boardForDay(day, [b], d.services, d.assignments, d.resources, flights)[0] }));
  const hotels = d.services
    .filter((s) => s.bookingId === b.id && s.category === "HOTEL" && s.status !== "CANCELLED")
    .sort((a, c) => (a.date ?? "").localeCompare(c.date ?? ""))
    .map((s) => ({ s, supplier: d.suppliers.find((x) => x.id === s.supplierId) }));
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const owner = d.users.find((u) => u.id === b.opsOwnerId);
  const sales = d.users.find((u) => u.id === b.salesId);
  return { days: perDay, hotels, travellers, flights, owner, sales };
}

export const findByToken = (d: DB, kind: "voucher" | "guide", token: string) =>
  /^[a-zA-Z2-9]{24}$/.test(token) ? d.bookings.find((b) => (kind === "voucher" ? b.voucherToken : b.guideToken) === token && b.status !== "CANCELLED") : undefined;
