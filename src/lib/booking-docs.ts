import "server-only";
import type { CoreDB as DB, QuoteParts } from "./data/repo";
import { sql } from "./data/sql";
import { rowsOf } from "./data/core-cache";
import { boardForDay } from "./domain/board";
import type { ProductCategory } from "./domain/catalog";
import { addDays, diffDays } from "./domain/dates";
import { flightsOnDay, sortFlights } from "./domain/flights";
import { hotelRooms } from "./domain/ops";
import { itineraryLink, type QuoteDay } from "./domain/quote";
import type { Assignment, Resource } from "./domain/resources";
import { serviceNameEn } from "./domain/service-name";
import { supplierTypes } from "./domain/suppliers";
import { programStart } from "./domain/trip-change";
import type { Booking, OpsService } from "./domain/types";

const stayKey = (s: OpsService) => `${s.supplierId ?? s.supplierName ?? s.description}|${s.bookingRef ?? ""}`;

/** Dịch vụ khách chắc chắn có: NCC đã xác nhận và không đang đổi / huỷ, hoặc khách tự đặt */
export const isSure = (s: OpsService) => !!s.selfBooked || (s.status === "BOOKED" && !s.pendingAction);

/**
 * Dữ liệu chung cho xác nhận cuối (khách) và phiếu guide: mỗi ngày gồm chương trình của bản chính + dịch vụ ở Phiếu điều tour.
 * Bỏ dòng đã huỷ, đang Cần huỷ và phí huỷ NCC (chi phí nội bộ).
 */
export function bookingDocData(d: DB & Pick<QuoteParts, "quoteDays">, b: Booking) {
  const flights = sortFlights(d.flights.filter((f) => f.bookingId === b.id));
  const own = rowsOf(d.services, "bookingId", b.id).filter((s) => s.category !== "CANCELLATION" && s.status !== "CANCELLED" && s.pendingAction !== "CANCEL");
  const main = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  // Chương trình làm ngoài app (link) thì không có nội dung từng ngày
  const from = programStart(main, b);
  const program = new Map<string, QuoteDay>(main && !itineraryLink(main) ? d.quoteDays.filter((x) => x.quoteId === main.id).map((x) => [addDays(from, x.dayNo - 1), x]) : []);
  const days = Array.from({ length: Math.max(1, diffDays(b.startDate, b.endDate) + 1) }, (_, i) => addDays(b.startDate, i)).map((day, i) => ({
    day,
    dayNo: i + 1,
    program: program.get(day),
    flights: Object.values(flightsOnDay(flights, day)).flat().filter((f, k, all) => all.indexOf(f) === k),
    entry: boardForDay(day, [b], [...own], d.assignments, d.resources, flights)[0],
    // Đoàn chia 2 khách sạn thì hiện đủ; 2 hạng phòng cùng khách sạn + mã đặt chỗ chỉ hiện 1 lần
    stays: own
      .filter((s) => s.category === "HOTEL" && s.date && s.checkOut && s.date <= day && day < s.checkOut)
      .filter((s, k, all) => all.findIndex((x) => stayKey(x) === stayKey(s)) === k),
  }));
  const hotels = own
    .filter((s) => s.category === "HOTEL")
    .sort((a, c) => (a.date ?? "").localeCompare(c.date ?? ""))
    .map((s) => ({ s, supplier: d.suppliers.find((x) => x.id === s.supplierId) }));
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const owner = d.users.find((u) => u.id === b.opsOwnerId);
  const sales = d.users.find((u) => u.id === b.salesId);
  return { days, hotels, travellers, flights, owner, sales, main, hasProgram: days.some((x) => x.program) };
}

/** Tên tiếng Anh cho khách: khách sạn / tàu theo hồ sơ NCC (tên dịch vụ có khi chỉ ghi chung "KS 3 sao"), dịch vụ khác theo danh mục */
export async function customerNames(d: DB, services: OpsService[]): Promise<(s: OpsService) => { name: string; option?: string }> {
  // Trang khách không nạp cả danh mục: chỉ đọc các dịch vụ của booking này
  const ids = [...new Set(services.flatMap((s) => (s.productId ? [s.productId] : [])))];
  const products = ids.length ? new Map((await (await sql()).query<{ id: string; category: string; nameEn: string | null }>(`SELECT id, category, name_en AS "nameEn" FROM app.product WHERE id = ANY($1::uuid[])`, [ids])).map((p) => [p.id, p])) : undefined;
  return (s) => {
    const p = s.productId ? products?.get(s.productId) : undefined;
    const sup = s.supplierId ? d.suppliers.find((x) => x.id === s.supplierId) : undefined;
    const stay = s.category === "HOTEL";
    const cruise = p?.category === "CRUISE" || /cruise|du thuyền/i.test(`${s.description} ${s.supplierName ?? ""}`);
    const category = (p?.category ?? (stay ? (cruise ? "CRUISE" : "HOTEL") : s.category === "MEAL" ? "MEAL" : s.category === "VISA" ? "EVISA" : s.category)) as ProductCategory;
    const byName = serviceNameEn({ name: s.description, category }, p?.nameEn);
    const isHotel = stay && !!sup && supplierTypes(sup).some((t) => t === "HOTEL" || t === "CRUISE");
    return isHotel && !p?.nameEn ? { name: serviceNameEn({ name: sup.name, category }).name, option: byName.option } : byName;
  };
}

/** "Deluxe · 2 rooms" */
export function roomText(s: OpsService, option?: string): string {
  const h = hotelRooms(s);
  return [option, h && `${h.rooms} ${/cruise|du thuyền|cabin/i.test(`${s.description} ${option ?? ""}`) ? "cabin" : "room"}${h.rooms > 1 ? "s" : ""}`].filter(Boolean).join(" · ");
}

/** Số gọi khẩn in trên bản gửi khách: điều hành phụ trách, không có thì số công ty */
export const emergencyPhone = (d: DB, b: Pick<Booking, "opsOwnerId">): string | undefined =>
  d.users.find((u) => u.id === b.opsOwnerId)?.whatsapp || d.settings.companyWhatsapp || d.settings.companyPhone || undefined;

/** Phiếu guide có SĐT + hộ chiếu khách, xác nhận cuối có tên khách + mã đặt chỗ: xong tour thì link tự hết hạn */
const LINK_DAYS = { guide: 7, voucher: 30 };
export const docLinkUntil = (kind: "voucher" | "guide", b: Pick<Booking, "endDate">) => addDays(b.endDate, LINK_DAYS[kind]);

/** Booking của link voucher / phiếu guide — kể cả đã huỷ, hết hạn (`docLinkUntil`): trang tự báo thay vì "không tìm thấy" */
export const findByToken = (d: DB, kind: "voucher" | "guide", token: string) =>
  /^[a-zA-Z2-9]{24}$/.test(token) ? d.bookings.find((b) => (kind === "voucher" ? b.voucherToken : b.guideToken) === token) : undefined;

/** Link phiếu guide: của 1 phân công (chỉ ngày người đó đi) hoặc của cả booking */
export function findGuideSheet(d: DB, token: string): { b: Booking; mine?: { a: Assignment; r?: Resource } } | undefined {
  const b = findByToken(d, "guide", token);
  if (b) return { b };
  const a = /^[a-zA-Z2-9]{24}$/.test(token) ? d.assignments.find((x) => x.guideToken === token) : undefined;
  const of = a && d.bookings.find((x) => x.id === a.bookingId);
  return of ? { b: of, mine: { a, r: d.resources.find((x) => x.id === a.resourceId) } } : undefined;
}
