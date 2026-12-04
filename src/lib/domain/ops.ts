import { addDays, diffDays } from "./dates";
import type { Booking, ISODate, OpsService, ServiceStatus, Traveller } from "./types";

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
    if (s.status === "CANCELLED") continue;
    const name = s.supplierName?.trim() || "Chưa có nhà cung cấp";
    const key = s.supplierId ?? `name:${name.toLowerCase()}`;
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
    const when = s.checkOut ? `${vnDate(s.date)} → ${vnDate(s.checkOut)} (${diffDays(s.date ?? s.checkOut, s.checkOut)} đêm)` : vnDate(s.date);
    return `${i + 1}. ${s.description}${s.detail ? ` – ${s.detail}` : ""}${when ? ` · ${when}` : ""}${s.quantity ? ` · SL ${s.quantity}` : ""}${s.note ? ` · ${s.note}` : ""}`;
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
  booking: Pick<Booking, "adults" | "children" | "flightsInfo" | "finalConfirmationAt" | "startDate">;
  travellers: Pick<Traveller, "name" | "passportNo">[];
  services: OpsService[];
  paid: number;
  today: ISODate;
}): CheckItem[] {
  const { booking: b, travellers, services, paid, today } = input;
  const pax = b.adults + b.children;
  const live = services.filter((s) => s.status !== "CANCELLED");
  const open = live.filter(isOpenService);
  const needPassport = live.some((s) => s.category === "FLIGHT" || /cruise|du thuyền|tàu/i.test(s.description));
  const noPassport = travellers.filter((t) => !t.passportNo?.trim()).length;
  const supplierDepositSoon = live.filter((s) => s.depositDue && diffDays(today, s.depositDue) <= 3 && s.status !== "BOOKED");
  return [
    { key: "travellers", label: "Đủ danh sách khách", ok: travellers.length >= pax, detail: `${travellers.length}/${pax}` },
    ...(needPassport ? [{ key: "passports", label: "Đủ số hộ chiếu (có vé / tàu)", ok: travellers.length > 0 && noPassport === 0, detail: noPassport ? `thiếu ${noPassport}` : undefined }] : []),
    { key: "flights", label: "Có thông tin chuyến bay đến / về", ok: !!b.flightsInfo?.trim() },
    { key: "services", label: "Mọi dịch vụ đã được NCC xác nhận", ok: live.length > 0 && open.length === 0, detail: open.length ? `còn ${open.length}` : undefined },
    { key: "holds", label: "Không có giữ chỗ / hạn cọc NCC sắp hết", ok: supplierDepositSoon.length === 0 && !live.some((s) => s.status === "ON_HOLD" && s.holdUntil && diffDays(today, s.holdUntil) <= 2), detail: supplierDepositSoon.length ? `${supplierDepositSoon.length} hạn cọc ≤ 3 ngày` : undefined },
    { key: "deposit", label: "Đã nhận cọc của khách", ok: paid > 0 },
    { key: "final", label: "Sales đã gửi xác nhận cuối cho khách", ok: !!b.finalConfirmationAt },
  ];
}

/** Mốc nhắc: còn ≤ N ngày khởi hành mà checklist chưa đủ */
export const checklistDue = (startDate: ISODate, today: ISODate, days = 7) => diffDays(today, startDate) >= 0 && diffDays(today, startDate) <= days;

/** Giữ chỗ sắp hết hạn trong N ngày (để nhắc) */
export const holdExpiring = (s: OpsService, today: ISODate, days = 2) => s.status === "ON_HOLD" && !!s.holdUntil && s.holdUntil <= addDays(today, days);

/**
 * Kiểm tra lúc sales bấm "Gửi điều hành" — chỉ cảnh báo, vẫn cho gửi
 * (danh sách khách / chuyến bay thường đến sau, bổ sung ở tab Danh sách khách).
 */
export function handoffChecklist(input: {
  booking: Pick<Booking, "adults" | "children" | "flightsInfo">;
  travellers: Pick<Traveller, "name">[];
  services: Pick<OpsService, "status">[];
  /** Chương trình đã chốt có lịch từng ngày (báo giá giá tay không sinh dòng dịch vụ) */
  hasProgram?: boolean;
  paid: number;
}): CheckItem[] {
  const { booking: b, travellers, services, hasProgram, paid } = input;
  const pax = b.adults + b.children;
  const live = services.filter((s) => s.status !== "CANCELLED").length;
  return [
    { key: "deposit", label: "Đã nhận cọc của khách", ok: paid > 0 },
    { key: "services", label: "Có dịch vụ / chương trình đã chốt (khách sạn, xe, tour…)", ok: live > 0 || !!hasProgram, detail: live ? `${live} dịch vụ` : hasProgram ? "theo chương trình" : undefined },
    { key: "travellers", label: "Đủ danh sách khách", ok: travellers.length >= pax, detail: `${travellers.length}/${pax}` },
    { key: "flights", label: "Có chuyến bay đến / về", ok: !!b.flightsInfo?.trim() },
  ];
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

/** Chuyến bay / visa / ăn uống: liệt kê phần thay đổi để báo bên kia */
export const GUEST_INFO_LABEL = { flightsInfo: "Chuyến bay", visaInfo: "Visa", dietary: "Ăn uống" } as const;
export function describeGuestInfoChanges(before: Partial<Record<keyof typeof GUEST_INFO_LABEL, string | null>>, after: Partial<Record<keyof typeof GUEST_INFO_LABEL, string | null>>): string[] {
  const norm = (v?: string | null) => (v ?? "").trim();
  return (Object.keys(GUEST_INFO_LABEL) as (keyof typeof GUEST_INFO_LABEL)[])
    .filter((k) => k in after && norm(before[k]) !== norm(after[k]))
    .map((k) => `${GUEST_INFO_LABEL[k]}: ${norm(after[k]) || "(xoá)"}`);
}
