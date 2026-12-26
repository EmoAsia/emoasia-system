import "server-only";
import type { CoreDB as DB } from "./data/repo";
import { boardForDay } from "./domain/board";
import { addDays, diffDays } from "./domain/dates";
import { sortFlights } from "./domain/flights";
import type { Booking, OpsService } from "./domain/types";

const stayKey = (s: OpsService) => `${s.supplierId ?? s.supplierName ?? s.description}|${s.bookingRef ?? ""}`;

/** Dữ liệu chung cho xác nhận cuối (khách) và phiếu guide: lịch theo ngày từ Phiếu điều tour */
export function bookingDocData(d: DB, b: Booking) {
  const days = Array.from({ length: Math.max(1, diffDays(b.startDate, b.endDate) + 1) }, (_, i) => addDays(b.startDate, i));
  const flights = sortFlights(d.flights.filter((f) => f.bookingId === b.id));
  // Phí huỷ NCC là chi phí nội bộ, không phải dịch vụ khách / guide dùng
  const own = d.services.filter((s) => s.bookingId === b.id && s.category !== "CANCELLATION" && s.status !== "CANCELLED");
  const perDay = days.map((day) => ({
    day,
    entry: boardForDay(day, [b], own, d.assignments, d.resources, flights)[0],
    // Đoàn chia 2 khách sạn thì hiện đủ; 2 hạng phòng cùng khách sạn + mã đặt chỗ chỉ hiện 1 lần
    stays: own
      .filter((s) => s.category === "HOTEL" && s.date && s.checkOut && s.date <= day && day < s.checkOut)
      .filter((s, i, all) => all.findIndex((x) => stayKey(x) === stayKey(s)) === i),
  }));
  const hotels = own
    .filter((s) => s.category === "HOTEL")
    .sort((a, c) => (a.date ?? "").localeCompare(c.date ?? ""))
    .map((s) => ({ s, supplier: d.suppliers.find((x) => x.id === s.supplierId) }));
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const owner = d.users.find((u) => u.id === b.opsOwnerId);
  const sales = d.users.find((u) => u.id === b.salesId);
  return { days: perDay, hotels, travellers, flights, owner, sales };
}

/** Phiếu guide có SĐT + hộ chiếu khách, xác nhận cuối có tên khách + mã đặt chỗ: xong tour thì link tự hết hạn */
const LINK_DAYS = { guide: 7, voucher: 30 };
export const docLinkUntil = (kind: "voucher" | "guide", b: Pick<Booking, "endDate">) => addDays(b.endDate, LINK_DAYS[kind]);

/** Booking của link voucher / phiếu guide — kể cả đã huỷ, hết hạn (`docLinkUntil`): trang tự báo thay vì "không tìm thấy" */
export const findByToken = (d: DB, kind: "voucher" | "guide", token: string) =>
  /^[a-zA-Z2-9]{24}$/.test(token) ? d.bookings.find((b) => (kind === "voucher" ? b.voucherToken : b.guideToken) === token) : undefined;
