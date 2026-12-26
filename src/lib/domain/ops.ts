import { headCount, paxNote } from "./guests";
import { addDays, diffDays } from "./dates";
import { flightLabel, flightsOnDay, type Flight } from "./flights";
import { roomingList } from "./ops-docs";
import { serviceDueDate } from "./supplier-ledger";
import { depositMet, isImportCostLine, owesSupplier, payeeKey, type PayTerms } from "./suppliers";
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

/** Dòng gửi yêu cầu đặt cho NCC được. Đang Cần đổi / Cần huỷ thì chưa: tin sẽ mang ngày, số lượng cũ */
export const canRequestSupplier = (s: Pick<OpsService, "status" | "pendingAction">) => !s.pendingAction && (s.status === "PENDING" || s.status === "DECLINED" || s.status === "REQUESTED");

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

/** Giờ gõ tự do ("8h30", "8:30", "830", "2pm") → "HH:MM"; trống → undefined, không hiểu → null */
export function timeText(v?: string | null): string | undefined | null {
  const t = (v ?? "").trim().toLowerCase();
  if (!t) return undefined;
  const m = t.match(/^(\d{1,2})(?:\s*[:h.]\s*(\d{1,2})?)?\s*(am|pm)?$/) ?? t.match(/^(\d{1,2})(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]) + (m[3] === "pm" && Number(m[1]) < 12 ? 12 : 0) - (m[3] === "am" && Number(m[1]) === 12 ? 12 : 0), min = Number(m[2] ?? 0);
  return h > 23 || min > 59 ? null : `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Đổi NCC, ngày, giờ, số lượng, nội dung hoặc tình trạng → lần chốt lại với NCC trước đó không còn đúng */
export function reconfirmReset(old: OpsService, patch: object): { reconfirmedAt?: null } {
  if (!old.reconfirmedAt) return {};
  const p = patch as Record<string, unknown>;
  const diff = (["supplierId", "resourceId", "date", "checkOut", "startTime", "quantity", "description", "detail", "status"] as const).some((k) => k in p && String(p[k] ?? "") !== String(old[k] ?? ""));
  return diff ? { reconfirmedAt: null } : {};
}

type RequestLine = Pick<OpsService, "category" | "description" | "detail" | "date" | "checkOut" | "startTime" | "quantity" | "note">;
const stayName = (s?: Pick<OpsService, "supplierName" | "description">) => s && (s.supplierName || s.description);

/**
 * Thông tin NCC cần để làm đúng 1 dịch vụ, lấy từ phần khác của booking: xe / fast track → chuyến bay trong ngày;
 * xe → khách sạn đón / trả; khách sạn → chia phòng của đoàn. Dùng chung cho tin đặt và trang NCC xác nhận.
 */
export function requestExtras(s: RequestLine, trip: { flights?: Flight[]; services?: OpsService[]; travellers?: Pick<Traveller, "id" | "name" | "sex" | "nationality" | "passportNo" | "room" | "note">[] }): string[] {
  const out: string[] = [];
  if (s.date && (s.category === "TRANSPORT" || s.category === "VISA")) {
    const { pickups, dropoffs } = flightsOnDay(trip.flights ?? [], s.date);
    out.push(...[...new Map([...pickups, ...dropoffs].map((f) => [f.flightNo + f.depDate, f])).values()].map((f) => `Chuyến bay: ${flightLabel(f)}`));
  }
  if (s.date && s.category === "TRANSPORT") {
    const hotels = (trip.services ?? []).filter((x) => x.category === "HOTEL" && x.status !== "CANCELLED" && x.pendingAction !== "CANCEL" && x.date && x.checkOut);
    const from = stayName(hotels.find((x) => x.date! < s.date! && s.date! <= x.checkOut!)), to = stayName(hotels.find((x) => x.date! <= s.date! && s.date! < x.checkOut!));
    if (from && to && from !== to) out.push(`Khách ở: ${from} → ${to}`);
    else if (from || to) out.push(`Khách ở: ${from ?? to}`);
  }
  if (s.category === "HOTEL") {
    const { rooms, unassigned } = roomingList((trip.travellers ?? []) as Parameters<typeof roomingList>[0]);
    if (rooms.length && !unassigned.length) out.push(`Chia phòng: ${rooms.map((x) => `${x.room} (${x.guests.length} khách)`).join(", ")}`);
  }
  return out;
}

const requestLineText = (s: RequestLine) => {
  const when = [s.startTime, s.checkOut ? `${vnDate(s.date)} → ${vnDate(s.checkOut)}` : vnDate(s.date)].filter(Boolean).join(" ");
  return `${s.description}${extraDetail(s) ? ` – ${s.detail}` : ""}${when ? ` · ${when}` : ""}${s.quantity ? ` · ${serviceQtyText(s)}` : ""}${s.note ? ` · ${s.note}` : ""}`;
};
const signOff = (operator?: { name: string; phone?: string }) => `Cảm ơn anh/chị!${operator ? `\n${operator.name} – EmoAsia Travel${operator.phone ? ` · ${operator.phone}` : ""}` : ""}`;

/** Tin đặt dịch vụ gửi NCC (tiếng Việt — NCC trong nước) */
export function supplierRequestMessage(input: {
  booking: Pick<Booking, "code" | "customerName" | "adults" | "children" | "infants" | "dietary" | "otherNotes">;
  services: RequestLine[];
  travellers: Pick<Traveller, "name">[];
  /** Chuyến bay, khách sạn, chia phòng của booking — `requestExtras` */
  trip?: Parameters<typeof requestExtras>[1];
  operator?: { name: string; phone?: string };
  link?: string;
}): string {
  const { booking: b, services, travellers, trip, operator, link } = input;
  const note = paxNote(b);
  const parts = [
    "Chào anh/chị,",
    `EmoAsia Travel xin đặt dịch vụ cho đoàn ${b.customerName} (code ${b.code}), ${b.adults + b.children} khách${note && ` (${note})`}:`,
    ...services.flatMap((s, i) => [`${i + 1}. ${requestLineText(s)}`, ...requestExtras(s, trip ?? {}).map((x) => `   ${x}`)]),
  ];
  if (travellers.length) parts.push(`Danh sách khách: ${travellers.map((t) => t.name).join(", ")}`);
  if (b.dietary) parts.push(`Ăn uống: ${b.dietary}`);
  if (link) parts.push(`Anh/chị vui lòng xác nhận (hoặc báo giữ chỗ / hết chỗ) và nhập mã đặt chỗ tại: ${link}`);
  else parts.push("Anh/chị vui lòng xác nhận và gửi mã đặt chỗ giúp em.");
  parts.push(signOff(operator));
  return parts.join("\n");
}

/** Tin báo NCC đổi / huỷ dịch vụ đã đặt (dòng Cần đổi / Cần huỷ) */
export function supplierChangeMessage(input: {
  booking: Pick<Booking, "code" | "customerName" | "adults" | "children" | "infants">;
  service: OpsService;
  /** "Số lượng: 2 phòng × 3 đêm → 3 phòng × 3 đêm" */
  changes: string[];
  operator?: { name: string; phone?: string };
}): string {
  const { booking: b, service: s, changes, operator } = input;
  const cancel = s.pendingAction === "CANCEL", note = paxNote(b);
  return [
    "Chào anh/chị,",
    `EmoAsia Travel xin ${cancel ? "HUỶ" : "ĐỔI"} dịch vụ của đoàn ${b.customerName} (code ${b.code})${s.bookingRef ? `, mã đặt chỗ ${s.bookingRef}` : ""}:`,
    requestLineText({ ...s, note: undefined }),
    ...(cancel ? [] : [...changes.map((c) => c.replace(": — → ", ": ")), `Số khách: ${b.adults + b.children}${note && ` (${note})`}`]),
    cancel ? "Anh/chị xác nhận huỷ và báo giúp em phí huỷ (nếu có)." : "Anh/chị xác nhận giúp em, kèm mã đặt chỗ và giá mới nếu thay đổi.",
    signOff(operator),
  ].join("\n");
}

/**
 * Đêm chưa có chỗ ngủ trong phiếu điều tour. Tính là có: khách sạn / tàu phủ đêm đó (kể cả Khách tự đặt), hoặc vé / xe đi đêm trong ngày.
 * Không xét khi phiếu không có khách sạn nào (khách tự lo chỗ ở), còn dòng chi phí tổng của import, hoặc khách sạn chưa điền ngày.
 */
export function nightGaps(services: OpsService[], b: Pick<Booking, "startDate" | "endDate">): ISODate[] {
  const live = services.filter((s) => s.status !== "CANCELLED" && s.pendingAction !== "CANCEL");
  if (!services.some((s) => s.category === "HOTEL" && s.status !== "CANCELLED") || live.some((s) => isImportCostLine(s) || (s.category === "HOTEL" && !s.date))) return [];
  const n = Math.min(60, diffDays(b.startDate, b.endDate));
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(b.startDate, i)).filter((d) => !live.some((s) =>
    s.category === "HOTEL" ? !!s.date && (s.checkOut ? s.date <= d && d < s.checkOut : s.date === d)
      : s.date === d && (s.category === "FLIGHT" || s.category === "TRANSPORT") && /đêm|overnight|night|giường nằm|sleeper|cabin/i.test(`${s.description} ${s.detail ?? ""}`)));
}

/** Tổng số phòng đặt mỗi đêm khác số phòng đã chia ở Rooming (mọi khách đã xếp phòng) → câu báo; khớp / chưa chia xong thì undefined */
export function roomMismatch(services: OpsService[], travellers: { room?: string }[], pax: number): string | undefined {
  const names = travellers.map((t) => t.room?.trim().toLowerCase()).filter(Boolean);
  if (!names.length || names.length < Math.max(pax, travellers.length)) return undefined;
  const want = new Set(names).size;
  const nights = new Map<string, number>();
  for (const s of services) {
    if (s.category !== "HOTEL" || s.status === "CANCELLED" || s.pendingAction || s.selfBooked) continue;
    const h = hotelRooms(s);
    if (!h) return undefined;
    for (let i = 0; i < h.nights; i++) { const d = addDays(s.date!, i); nights.set(d, (nights.get(d) ?? 0) + h.rooms); }
  }
  const bad = [...nights].sort().find(([, n]) => n !== want);
  return bad ? `đêm ${vnDate(bad[0]).slice(0, 5)} đặt ${bad[1]} phòng, Rooming ${want} phòng` : undefined;
}

export interface CheckItem {
  key: string;
  label: string;
  ok: boolean;
  detail?: string;
}

/** Chi tiết (loại xe, ngôn ngữ…) chưa nằm trong tên dịch vụ: "Đón sân bay · 16 chỗ" không ghi "16 chỗ" lần nữa */
export const extraDetail = (s: { description: string; detail?: string | null }) => (s.detail?.trim() && !s.description.toLowerCase().includes(s.detail.trim().toLowerCase()) ? s.detail : undefined);
/** Dòng của một yêu cầu đang chờ NCC trả lời; Chưa đặt = đã hỏi / đã đặt rồi dời ngày, phải trả lời lại theo ngày mới */
export const awaitsSupplier = (s: Pick<OpsService, "status" | "pendingAction">) => (s.status === "REQUESTED" || s.status === "PENDING") && !s.pendingAction;
/** Nội dung NCC đang thấy ở dòng dịch vụ (ngày, giờ, số lượng, tên). Trả lời từ trang mở sẵn mà nội dung đã đổi thì không nhận — NCC xác nhận ngày cũ mà app ghi vào ngày mới */
export const askedKey = (s: Pick<OpsService, "date" | "checkOut" | "startTime" | "quantity" | "description">) => [s.date ?? "", s.checkOut ?? "", s.startTime ?? "", Number(s.quantity), s.description].join("|");

/** Vé máy bay / tàu, du thuyền: NCC cần số hộ chiếu từng khách */
export const needsPassport = (s: Pick<OpsService, "category" | "description">) => s.category === "FLIGHT" || /cruise|du thuyền|tàu/i.test(s.description);

/** Danh sách kiểm tra trước khởi hành */
export function departureChecklist(input: {
  booking: Pick<Booking, "adults" | "children" | "infants" | "finalConfirmationAt" | "startDate" | "endDate">;
  travellers: Pick<Traveller, "name" | "passportNo" | "visaStatus" | "room">[];
  flights: Pick<Flight, "direction" | "depDate" | "arrDate">[];
  services: OpsService[];
  paid: number;
  /** Tiền sales đã ghi, Kế toán chưa xác nhận */
  awaiting?: number;
  /** Đã trả NCC theo dịch vụ (đã cọc thì hết nhắc hạn cọc) */
  supplierPaid?: ReadonlyMap<string, number>;
  today: ISODate;
}): CheckItem[] {
  const { booking: b, travellers, flights, services, paid, today } = input;
  const pax = headCount(b);
  const live = services.filter((s) => s.status !== "CANCELLED");
  const open = live.filter(isOpenService);
  const { outside, pending } = serviceHealth(services, b);
  const gaps = nightGaps(services, b), rooms = roomMismatch(services, travellers, pax);
  const needPassport = live.some(needsPassport);
  const noPassport = travellers.filter((t) => !t.passportNo?.trim()).length;
  const supplierDepositSoon = live.filter((s) => s.depositDue && diffDays(today, s.depositDue) <= 3 && !depositMet(s.unitPrice * s.quantity, input.supplierPaid?.get(s.id) ?? 0));
  return [
    { key: "travellers", label: "Đủ danh sách khách", ok: travellers.length >= pax, detail: `${travellers.length}/${pax}` },
    ...(needPassport ? [{ key: "passports", label: "Đủ số hộ chiếu (có vé / tàu)", ok: travellers.length > 0 && noPassport === 0, detail: noPassport ? `thiếu ${noPassport}` : undefined }] : []),
    visaCheck(travellers),
    flightCheck(flights, b),
    ...(gaps.length ? [{ key: "nights", label: "Đêm nào cũng có chỗ nghỉ", ok: false, detail: `thiếu đêm ${gaps.map((d) => vnDate(d).slice(0, 5)).join(", ")}` }] : []),
    ...(rooms ? [{ key: "rooms", label: "Số phòng khớp Rooming", ok: false, detail: rooms }] : []),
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
 * Các hạn NCC của 1 booking, gần nhất trước. Hạn cọc hết tính khi đã đủ cọc; phần còn lại nhắc theo điều khoản ở hồ sơ NCC (NCC chưa ghi
 * điều khoản, dịch vụ chưa đặt thì không nhắc). `covered` = đã chi + đang đề nghị Kế toán, theo dịch vụ.
 */
export function supplierDeadlines(services: OpsService[], covered: ReadonlyMap<string, number>, b?: Pick<Booking, "startDate">, termsOf?: (supplierId: string) => PayTerms | undefined): SupplierDeadline[] {
  const out: SupplierDeadline[] = [];
  for (const s of services) {
    if (s.status === "CANCELLED" || s.status === "DECLINED") continue;
    const label = s.supplierName?.trim() || s.description;
    if (s.status === "ON_HOLD" && s.holdUntil) out.push({ kind: "HOLD", date: s.holdUntil, serviceId: s.id, label });
    const amount = s.unitPrice * s.quantity, done = covered.get(s.id) ?? 0, terms = s.supplierId ? termsOf?.(s.supplierId) : undefined;
    if (!owesSupplier(s) || amount - done <= 0.5) continue;
    const date = s.depositDue && !depositMet(amount, done, terms?.depositPct) ? s.depositDue : b && terms?.paymentMethod && s.status !== "PENDING" ? serviceDueDate(s, b, terms, done) : undefined;
    if (date) out.push({ kind: "DEPOSIT", date, serviceId: s.id, label });
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

/** Giữ chỗ sắp hết hạn trong N ngày (để nhắc) */
export const holdExpiring = (s: OpsService, today: ISODate, days = 2) => s.status === "ON_HOLD" && !!s.holdUntil && s.holdUntil <= addDays(today, days);

/**
 * Kiểm tra lúc sales bấm "Gửi điều hành" — chỉ cảnh báo, vẫn cho gửi
 * (danh sách khách / chuyến bay thường đến sau, bổ sung ở tab Danh sách khách).
 */
export function handoffChecklist(input: {
  booking: Pick<Booking, "adults" | "children" | "infants">;
  travellers: Pick<Traveller, "name" | "visaStatus">[];
  flights: Pick<Flight, "direction">[];
  services: Pick<OpsService, "status">[];
  /** Chương trình đã chốt có lịch từng ngày (báo giá giá tay không sinh dòng dịch vụ) */
  hasProgram?: boolean;
  paid: number;
  awaiting?: number;
}): CheckItem[] {
  const { booking: b, travellers, flights, services, hasProgram, paid } = input;
  const pax = headCount(b);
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

function flightCheck(flights: (Pick<Flight, "direction"> & Partial<Pick<Flight, "depDate" | "arrDate">>)[], b?: Pick<Booking, "startDate" | "endDate">): CheckItem {
  const arr = flights.some((f) => f.direction === "ARRIVAL");
  const dep = flights.some((f) => f.direction === "DEPARTURE");
  // Tour đã dời mà vé khách chưa đổi (lệch 1 ngày là đến sớm / bay đêm)
  const off = b && flights.some((f) => (f.arrDate && f.arrDate < addDays(b.startDate, -1)) || (f.depDate && f.depDate > addDays(b.endDate, 1)) || (f.direction === "ARRIVAL" && f.arrDate && f.arrDate > b.endDate) || (f.direction === "DEPARTURE" && f.depDate && f.depDate < b.startDate));
  if (off) return { key: "flights", label: "Có chuyến bay đến / về", ok: false, detail: "có chuyến lệch ngày tour" };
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

/** Số lượng ghi trên phiếu / tin gửi NCC: "2 phòng × 3 đêm", "1 xe", "4 khách"; phòng không tách được thì nói rõ là phòng × đêm */
export function serviceQtyText(s: { category: string; quantity: number; date?: string | null; checkOut?: string | null }): string {
  const h = hotelRooms(s);
  if (h) return `${h.rooms} phòng × ${h.nights} đêm`;
  return s.category === "HOTEL" ? `SL ${s.quantity} (phòng × đêm${s.date && s.checkOut && s.checkOut > s.date ? `, ở ${hotelNights(s.date, s.checkOut)} đêm` : ""})` : requestQuantityText(s.category, s.quantity);
}

/** Hiển thị số lượng của yêu cầu: "2 phòng × 3 đêm", "4 khách"… */
export function requestQuantityText(category: string, quantity: number, checkIn?: string, checkOut?: string): string {
  if (category === "HOTEL") {
    const nights = hotelNights(checkIn, checkOut);
    return `${requestUnits(category, quantity, checkIn, checkOut)} phòng × ${nights} đêm`;
  }
  const n = String(quantity).replace(".", ",");
  const unit = { TRANSPORT: "xe", GUIDE: "ngày", JOIN_TOUR: "khách", MEAL: "suất", FLIGHT: "khách", TICKET: "khách", VISA: "khách" }[category];
  return unit ? `${n} ${unit}` : `SL ${n}`;
}
