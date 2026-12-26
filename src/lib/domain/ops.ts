import { addDays, diffDays } from "./dates";
import type { Flight } from "./flights";
import { isImportCostLine, payeeKey } from "./suppliers";
import type { Booking, ISODate, OpsService, ServiceStatus, SupplierPayment, Traveller } from "./types";

/**
 * Quy trình điều hành với nhà cung cấp (O1):
 * Chưa đặt → Đã gửi yêu cầu → (NCC giữ chỗ có hạn | Chờ chỗ | NCC từ chối) → Đã xác nhận (có mã đặt chỗ).
 */
export const OPEN_SERVICE_STATUSES: ServiceStatus[] = ["PENDING", "REQUESTED", "ON_HOLD", "WAITLIST", "DECLINED"];
export const isOpenService = (s: Pick<OpsService, "status">) => OPEN_SERVICE_STATUSES.includes(s.status);

export interface SupplierRequest {
  id: string;
  bookingId: string;
  supplierId?: string;
  supplierName: string;
  token: string;
  channel?: string;
  message: string;
  createdById?: string;
  createdAt: string;
  viewedAt?: string;
  respondedAt?: string;
}

/** Phản hồi NCC có thể gửi qua link xác nhận */
export const SUPPLIER_REPLIES = ["CONFIRM", "HOLD", "WAITLIST", "DECLINE"] as const;
export type SupplierReply = (typeof SUPPLIER_REPLIES)[number];
export const REPLY_TO_STATUS: Record<SupplierReply, ServiceStatus> = { CONFIRM: "BOOKED", HOLD: "ON_HOLD", WAITLIST: "WAITLIST", DECLINE: "DECLINED" };

/** Gom dịch vụ còn mở của booking theo nhà cung cấp để gửi 1 yêu cầu / NCC */
export function groupBySupplier(services: OpsService[]): { key: string; supplierId?: string; supplierName: string; services: OpsService[] }[] {
  const map = new Map<string, { key: string; supplierId?: string; supplierName: string; services: OpsService[] }>();
  for (const s of services) {
    if (s.status === "CANCELLED" || s.selfBooked) continue;
    const name = s.supplierName?.trim() || "Chưa có nhà cung cấp";
    const key = payeeKey(s) ?? `name:${name.toLowerCase()}`;
    const g = map.get(key) ?? { key, supplierId: s.supplierId, supplierName: name, services: [] };
    g.services.push(s);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.supplierName.localeCompare(b.supplierName, "vi"));
}

const vnDate = (d?: ISODate) => (d ? d.split("-").reverse().join("/") : "");

/** Tin đặt dịch vụ gửi NCC (tiếng Việt — NCC trong nước) */
export function supplierRequestMessage(input: {
  booking: Pick<Booking, "code" | "customerName" | "adults" | "children" | "dietary" | "otherNotes">;
  services: Pick<OpsService, "category" | "description" | "detail" | "date" | "checkOut" | "quantity" | "note">[];
  travellers: Pick<Traveller, "name">[];
  operator?: { name: string; phone?: string };
  link?: string;
}): string {
  const { booking: b, services, travellers, operator, link } = input;
  const pax = b.adults + b.children;
  const lines = services.map((s, i) => {
    const when = s.checkOut ? `${vnDate(s.date)} → ${vnDate(s.checkOut)}` : vnDate(s.date);
    return `${i + 1}. ${s.description}${s.detail ? ` – ${s.detail}` : ""}${when ? ` · ${when}` : ""}${s.quantity ? ` · ${serviceQtyText(s)}` : ""}${s.note ? ` · ${s.note}` : ""}`;
  });
  const parts = [
    "Chào anh/chị,",
    `EmoAsia Travel xin đặt dịch vụ cho đoàn ${b.customerName} (code ${b.code}), ${pax} khách${b.children ? ` (${b.children} trẻ em)` : ""}:`,
    ...lines,
  ];
  if (travellers.length) parts.push(`Danh sách khách: ${travellers.map((t) => t.name).join(", ")}`);
  if (b.dietary) parts.push(`Ăn uống: ${b.dietary}`);
  if (link) parts.push(`Anh/chị vui lòng xác nhận (hoặc báo giữ chỗ / hết chỗ) và nhập mã đặt chỗ tại: ${link}`);
  else parts.push("Anh/chị vui lòng xác nhận và gửi mã đặt chỗ giúp em.");
  parts.push(`Cảm ơn anh/chị!${operator ? `\n${operator.name} – EmoAsia Travel${operator.phone ? ` · ${operator.phone}` : ""}` : ""}`);
  return parts.join("\n");
}

export interface CheckItem {
  key: string;
  label: string;
  ok: boolean;
  detail?: string;
}

/** Danh sách kiểm tra trước khởi hành */
export function departureChecklist(input: {
  booking: Pick<Booking, "adults" | "children" | "finalConfirmationAt" | "startDate" | "endDate">;
  travellers: Pick<Traveller, "name" | "passportNo" | "visaStatus">[];
  flights: Pick<Flight, "direction">[];
  services: OpsService[];
  paid: number;
  /** Tiền sales đã ghi, Kế toán chưa xác nhận */
  awaiting?: number;
  today: ISODate;
}): CheckItem[] {
  const { booking: b, travellers, flights, services, paid, today } = input;
  const pax = b.adults + b.children;
  const live = services.filter((s) => s.status !== "CANCELLED");
  const open = live.filter(isOpenService);
  const { outside, pending } = serviceHealth(services, b);
  const needPassport = live.some((s) => s.category === "FLIGHT" || /cruise|du thuyền|tàu/i.test(s.description));
  const noPassport = travellers.filter((t) => !t.passportNo?.trim()).length;
  const supplierDepositSoon = live.filter((s) => s.depositDue && diffDays(today, s.depositDue) <= 3 && s.status !== "BOOKED");
  return [
    { key: "travellers", label: "Đủ danh sách khách", ok: travellers.length >= pax, detail: `${travellers.length}/${pax}` },
    ...(needPassport ? [{ key: "passports", label: "Đủ số hộ chiếu (có vé / tàu)", ok: travellers.length > 0 && noPassport === 0, detail: noPassport ? `thiếu ${noPassport}` : undefined }] : []),
    visaCheck(travellers),
    flightCheck(flights),
    { key: "services", label: "Mọi dịch vụ đã được NCC xác nhận", ok: live.length > 0 && open.length === 0 && pending === 0, detail: [open.length && `còn ${open.length}`, pending && `${pending} cần đổi / huỷ`].filter(Boolean).join(", ") || undefined },
    ...(outside ? [{ key: "dates", label: "Dịch vụ trong ngày tour", ok: false, detail: `${outside} dịch vụ ngoài ngày tour` }] : []),
    { key: "holds", label: "Không có giữ chỗ / hạn cọc NCC sắp hết", ok: supplierDepositSoon.length === 0 && !live.some((s) => s.status === "ON_HOLD" && s.holdUntil && diffDays(today, s.holdUntil) <= 2), detail: supplierDepositSoon.length ? `${supplierDepositSoon.length} hạn cọc ≤ 3 ngày` : undefined },
    depositCheck(paid, input.awaiting),
    { key: "final", label: "Sales đã gửi xác nhận cuối cho khách", ok: !!b.finalConfirmationAt },
  ];
}

/**
 * Dịch vụ nằm ngoài ngày tour. Bỏ qua: dòng chờ huỷ với NCC, visa (làm trước tour), chuyến bay lệch 1 ngày (bay đêm), đêm liền trước ngày đến
 * và đêm liền sau ngày về (khách ở thêm).
 */
export function outOfTour(s: { date?: ISODate | null; checkOut?: ISODate | null; category: string; status?: string; pendingAction?: string | null }, b: Pick<Booking, "startDate" | "endDate">): boolean {
  if (!s.date || s.status === "CANCELLED" || s.pendingAction === "CANCEL" || s.category === "VISA" || s.category === "CANCELLATION") return false;
  const slack = s.category === "FLIGHT" ? 1 : 0;
  const from = addDays(b.startDate, -slack), to = addDays(b.endDate, slack);
  if (s.date > to || (s.checkOut ?? s.date) < from) return true;
  if (!s.checkOut) return s.date < from;
  return (s.date < b.startDate && s.checkOut > b.startDate) || (s.date < b.endDate && s.checkOut > b.endDate);
}

/** Tình trạng dịch vụ NCC của 1 booking — đầu trang, Tổng quan và checklist cùng một cách đếm. `ok` = không còn gì phải làm với NCC */
export function serviceHealth(services: OpsService[], b: Pick<Booking, "startDate" | "endDate">) {
  const live = services.filter((s) => s.status !== "CANCELLED" && s.category !== "CANCELLATION" && !isImportCostLine(s));
  const booked = live.filter((s) => s.status === "BOOKED" || s.selfBooked).length;
  const outside = live.filter((s) => outOfTour(s, b)).length;
  const pending = live.filter((s) => s.pendingAction).length;
  return { total: live.length, booked, outside, pending, ok: live.length > 0 && booked === live.length && !outside && !pending };
}

/** Mốc nhắc: còn ≤ N ngày khởi hành mà checklist chưa đủ */
export const checklistDue = (startDate: ISODate, today: ISODate, days = 7) => diffDays(today, startDate) >= 0 && diffDays(today, startDate) <= days;

/** Hạn với NCC còn phải lo: hết giữ chỗ, hạn cọc / thanh toán */
export interface SupplierDeadline {
  kind: "HOLD" | "DEPOSIT";
  date: ISODate;
  serviceId: string;
  label: string;
}

/**
 * Các hạn NCC của 1 booking, gần nhất trước. Hạn cọc hết tính khi đã trả đủ, hoặc phần còn lại đã nằm trong đề nghị
 * gửi kế toán (`covered` = đã chi + đang đề nghị, theo dịch vụ).
 */
export function supplierDeadlines(services: OpsService[], covered: ReadonlyMap<string, number>): SupplierDeadline[] {
  const out: SupplierDeadline[] = [];
  for (const s of services) {
    if (s.status === "CANCELLED" || s.status === "DECLINED") continue;
    const label = s.supplierName?.trim() || s.description;
    if (s.status === "ON_HOLD" && s.holdUntil) out.push({ kind: "HOLD", date: s.holdUntil, serviceId: s.id, label });
    if (s.depositDue && s.unitPrice * s.quantity - (covered.get(s.id) ?? 0) > 0.5) out.push({ kind: "DEPOSIT", date: s.depositDue, serviceId: s.id, label });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Giữ chỗ sắp hết hạn trong N ngày (để nhắc) */
export const holdExpiring = (s: OpsService, today: ISODate, days = 2) => s.status === "ON_HOLD" && !!s.holdUntil && s.holdUntil <= addDays(today, days);

/**
 * Kiểm tra lúc sales bấm "Gửi điều hành" — chỉ cảnh báo, vẫn cho gửi
 * (danh sách khách / chuyến bay thường đến sau, bổ sung ở tab Danh sách khách).
 */
export function handoffChecklist(input: {
  booking: Pick<Booking, "adults" | "children">;
  travellers: Pick<Traveller, "name" | "visaStatus">[];
  flights: Pick<Flight, "direction">[];
  services: Pick<OpsService, "status">[];
  /** Chương trình đã chốt có lịch từng ngày (báo giá giá tay không sinh dòng dịch vụ) */
  hasProgram?: boolean;
  paid: number;
  awaiting?: number;
}): CheckItem[] {
  const { booking: b, travellers, flights, services, hasProgram, paid } = input;
  const pax = b.adults + b.children;
  const live = services.filter((s) => s.status !== "CANCELLED").length;
  return [
    depositCheck(paid, input.awaiting),
    { key: "services", label: "Có dịch vụ / chương trình đã chốt (khách sạn, xe, tour…)", ok: live > 0 || !!hasProgram, detail: live ? `${live} dịch vụ` : hasProgram ? "theo chương trình" : undefined },
    { key: "travellers", label: "Đủ danh sách khách", ok: travellers.length >= pax, detail: `${travellers.length}/${pax}` },
    visaCheck(travellers),
    flightCheck(flights),
  ];
}

const depositCheck = (paid: number, awaiting = 0): CheckItem => ({ key: "deposit", label: "Đã nhận cọc của khách", ok: paid > 0, detail: paid <= 0 && awaiting > 0 ? "chờ kế toán xác nhận" : undefined });

function flightCheck(flights: Pick<Flight, "direction">[]): CheckItem {
  const arr = flights.some((f) => f.direction === "ARRIVAL");
  const dep = flights.some((f) => f.direction === "DEPARTURE");
  return { key: "flights", label: "Có chuyến bay đến / về", ok: arr && dep, detail: arr && dep ? undefined : !arr && !dep ? "chưa có" : !arr ? "thiếu chuyến đến" : "thiếu chuyến về" };
}

function visaCheck(travellers: Pick<Traveller, "visaStatus">[]): CheckItem {
  const missing = travellers.filter((t) => !t.visaStatus).length;
  return { key: "visa", label: "Rõ visa từng khách", ok: travellers.length > 0 && missing === 0, detail: travellers.length === 0 ? "chưa có khách" : missing ? `chưa rõ ${missing}` : undefined };
}

/** Hộ chiếu phải còn hạn ít nhất 6 tháng tính từ ngày đến (quy định nhập cảnh VN) */
export const PASSPORT_MIN_MONTHS = 6;

/** Ngày cộng N tháng (giữ ngày; tràn cuối tháng thì lùi về ngày cuối tháng) */
export function addMonths(d: ISODate, n: number): ISODate {
  const [y, m, day] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return t.toISOString().slice(0, 10);
}

/** Khách có hộ chiếu hết hạn trước (ngày đến + 6 tháng) */
export function passportExpiring<T extends Pick<Traveller, "passportExpiry">>(travellers: T[], startDate: ISODate): T[] {
  const min = addMonths(startDate, PASSPORT_MIN_MONTHS);
  return travellers.filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.passportExpiry ?? "") && t.passportExpiry! < min);
}

/** Mọi dịch vụ (không tính huỷ) đã được NCC xác nhận */
export const allServicesBooked = (services: Pick<OpsService, "status">[]) => {
  const live = services.filter((s) => s.status !== "CANCELLED");
  return live.length > 0 && live.every((s) => s.status === "BOOKED");
};

/** Ghi chú chuyến bay / visa / ăn uống / lưu ý khác: liệt kê phần thay đổi để báo bên kia */
export const GUEST_INFO_LABEL = { flightsInfo: "Ghi chú chuyến bay", visaInfo: "Ghi chú visa", dietary: "Ăn uống", otherNotes: "Lưu ý khác" } as const;
export function describeGuestInfoChanges(before: Partial<Record<keyof typeof GUEST_INFO_LABEL, string | null>>, after: Partial<Record<keyof typeof GUEST_INFO_LABEL, string | null>>): string[] {
  const norm = (v?: string | null) => (v ?? "").trim();
  return (Object.keys(GUEST_INFO_LABEL) as (keyof typeof GUEST_INFO_LABEL)[])
    .filter((k) => k in after && norm(before[k]) !== norm(after[k]))
    .map((k) => `${GUEST_INFO_LABEL[k]}: ${norm(after[k]) || "(xoá)"}`);
}

/** Loại dịch vụ sales ghi yêu cầu được (phí huỷ NCC là việc của điều hành) */
export const SERVICE_REQUEST_CATEGORIES = ["HOTEL", "TRANSPORT", "GUIDE", "JOIN_TOUR", "MEAL", "TICKET", "FLIGHT", "VISA", "OTHER"] as const;

/**
 * Sales chỉ sửa / bỏ yêu cầu khi dịch vụ chưa được điều hành xử lý (Chưa đặt, chưa gửi NCC, chưa trả tiền NCC).
 * Trả về lý do khoá, hoặc undefined nếu được sửa.
 */
export function serviceRequestLock(s: Pick<OpsService, "id" | "status" | "requestedAt" | "supplierRequestId">, payments: Pick<SupplierPayment, "opsServiceId">[]): string | undefined {
  if (s.status !== "PENDING" || s.requestedAt || s.supplierRequestId) return "Điều hành đã gửi / đặt với NCC — nhắn điều hành ở Operation notes để đổi";
  if (payments.some((p) => p.opsServiceId === s.id)) return "Đã trả tiền NCC cho dịch vụ này — nhắn điều hành để đổi";
  return undefined;
}

/**
 * Số lượng của 1 yêu cầu dịch vụ (sales ghi) — để điều hành không phải tự tính:
 * khách sạn = số phòng × số đêm (check-in → check-out, thiếu check-out tính 1 đêm); loại khác = số nhập (số khách / xe / ngày).
 */
export const REQUEST_UNIT: Record<(typeof SERVICE_REQUEST_CATEGORIES)[number], { label: string; perPax: boolean }> = {
  HOTEL: { label: "Số phòng", perPax: false },
  TRANSPORT: { label: "Số xe", perPax: false },
  GUIDE: { label: "Số ngày", perPax: false },
  JOIN_TOUR: { label: "Số khách", perPax: true },
  MEAL: { label: "Số suất", perPax: true },
  FLIGHT: { label: "Số khách", perPax: true },
  VISA: { label: "Số khách", perPax: true },
  TICKET: { label: "Số khách", perPax: true },
  OTHER: { label: "Số lượng", perPax: false },
};

export function hotelNights(checkIn?: string, checkOut?: string): number {
  if (!checkIn || !checkOut || checkOut <= checkIn) return 1;
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
}

/** Số lượng lưu vào dòng dịch vụ từ số sales nhập */
export function requestQuantity(category: string, units: number, checkIn?: string, checkOut?: string): number {
  const n = Math.max(1, Math.round(units) || 1);
  return category === "HOTEL" ? n * hotelNights(checkIn, checkOut) : n;
}

/** Ngược lại: số hiện trong form khi sửa yêu cầu (khách sạn: số phòng = số lượng / số đêm) */
export function requestUnits(category: string, quantity: number, checkIn?: string, checkOut?: string): number {
  const q = Math.max(1, Math.round(quantity) || 1);
  return category === "HOTEL" ? Math.max(1, Math.round(q / hotelNights(checkIn, checkOut))) : q;
}

/** Khách sạn: số phòng + số đêm suy từ số lượng (phòng × đêm); undefined khi thiếu ngày hoặc số lượng không chia hết cho số đêm */
export function hotelRooms(s: { category: string; quantity: number; date?: string | null; checkOut?: string | null }): { rooms: number; nights: number } | undefined {
  if (s.category !== "HOTEL" || !s.date || !s.checkOut || s.checkOut <= s.date) return undefined;
  const nights = hotelNights(s.date, s.checkOut);
  const rooms = s.quantity / nights;
  return Number.isInteger(rooms) && rooms > 0 ? { rooms, nights } : undefined;
}

/** Số lượng ghi trên phiếu / tin gửi NCC: "2 phòng × 3 đêm"; không tách được thì nói rõ là phòng × đêm */
export function serviceQtyText(s: { category: string; quantity: number; date?: string | null; checkOut?: string | null }): string {
  const h = hotelRooms(s);
  if (h) return `${h.rooms} phòng × ${h.nights} đêm`;
  return s.category === "HOTEL" ? `SL ${s.quantity} (phòng × đêm${s.date && s.checkOut && s.checkOut > s.date ? `, ở ${hotelNights(s.date, s.checkOut)} đêm` : ""})` : `SL ${s.quantity}`;
}

/** Hiển thị số lượng của yêu cầu: "2 phòng × 3 đêm", "4 khách"… */
export function requestQuantityText(category: string, quantity: number, checkIn?: string, checkOut?: string): string {
  if (category === "HOTEL") {
    const nights = hotelNights(checkIn, checkOut);
    return `${requestUnits(category, quantity, checkIn, checkOut)} phòng × ${nights} đêm`;
  }
  const unit = { TRANSPORT: "xe", GUIDE: "ngày", JOIN_TOUR: "khách", MEAL: "suất", FLIGHT: "khách", TICKET: "khách", VISA: "khách" }[category];
  return unit ? `${quantity} ${unit}` : `SL ${quantity}`;
}
