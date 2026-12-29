import { HOLD_REQUEST_LABEL, isHolding, isSale } from "../domain/booking-state";
import type { Partner } from "../domain/channel";
import type { Query } from "./sql";
import { rowsOf } from "./index-by";
import { fromRow, insertRow, updateRow } from "./rows";
import {
  contactConflictNotice, customerKind, customerPatch, emailKey, findCustomer, otherPerson, phoneKey, withoutContactConflicts, type ContactConflict, type CustomerFields, type CustomerKind,
} from "../domain/customer";
import { fmtDate } from "../domain/dates";
import { REQUEST_STATUS_LABEL } from "../domain/labels";
import type { Booking, Customer, Lead, User } from "../domain/types";
import { can, canLinkChat, canSeeBooking, canSeeTrip } from "../rbac";
import { tripUrl } from "../trip-nav";

type Trips = { requests: Lead[]; bookings: Booking[]; customers?: Customer[] };
export interface CustomerTrip { r: Lead; b?: Booking }

const bookingOf = (d: Trips, r: Lead) => (r.bookingId ? rowsOf(d.bookings, "id", r.bookingId)[0] : undefined);

/** Mọi chuyến của khách: request + booking đã chốt của nó */
export const tripsOfCustomer = (d: Trips, customerId: string): CustomerTrip[] => rowsOf(d.requests, "customerId", customerId).map((r) => ({ r, b: bookingOf(d, r) }));

/**
 * Ai được chọn / xem khách này: thấy mọi request → mọi khách; còn lại → khách có chuyến mình được xem — phụ trách request,
 * hoặc sales chính / hỗ trợ của booking (nhận bàn giao booking thì mở được hồ sơ khách)
 */
export function canSeeCustomer(user: User, customerId: string, d: Trips): boolean {
  // Đại lý là đối tác chung: ai mở được Khách hàng cũng xem hồ sơ, chuyến bên trong vẫn lọc theo quyền
  return can(user, "request.view_all") || !!(d.customers && rowsOf(d.customers, "id", customerId)[0]?.agency) || tripsOfCustomer(d, customerId).some((t) => canSeeTrip(user, t.r, t.b));
}

/** Chuyến do đại lý gửi (ô Đối tác); booking không có request vẫn tính */
export function tripsOfPartner(d: Trips, partnerId: string): { r?: Lead; b?: Booking }[] {
  const reqs = rowsOf(d.requests, "partnerId", partnerId);
  const seen = new Set(reqs.map((r) => r.bookingId).filter(Boolean));
  return [...reqs.map((r) => ({ r, b: bookingOf(d, r) })), ...rowsOf(d.bookings, "partnerId", partnerId).filter((b) => !seen.has(b.id)).map((b) => ({ r: b.requestId ? rowsOf(d.requests, "id", b.requestId)[0] : undefined, b }))];
}

/** Mọi chuyến hiện ở hồ sơ: khách thường = chuyến của khách; đại lý = thêm chuyến họ gửi */
export function tripsOfProfile(d: Trips, c: Pick<Customer, "id" | "agency">): { r?: Lead; b?: Booking }[] {
  const own = tripsOfCustomer(d, c.id);
  if (!c.agency) return own;
  const ids = new Set(own.map((t) => t.r.id));
  return [...own, ...tripsOfPartner(d, c.id).filter((t) => !t.r || !ids.has(t.r.id))];
}

/** Đại lý chọn được ở ô Đối tác */
export const partnerOptions = (d: { customers: Customer[] }): Partner[] => d.customers.filter((c) => c.agency).map((c) => ({ id: c.id, name: c.name, sharePct: c.sharePct })).sort((a, b) => a.name.localeCompare(b.name, "vi"));

export interface CustomerOption {
  id: string;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  requests: number;
  /** Booking không huỷ */
  bookings: number;
  kind: CustomerKind;
}

const soldBookings = (trips: { b?: Booking }[]) => trips.filter((t) => t.b && isSale(t.b)).map((t) => t.b!);

export function customerOption(c: Customer, d: Trips): CustomerOption {
  const trips = tripsOfProfile(d, c), booked = soldBookings(trips);
  return {
    id: c.id,
    name: c.name,
    phone: c.phone ?? "",
    email: c.email ?? "",
    nationality: c.nationality ?? "",
    requests: trips.length,
    bookings: booked.length,
    kind: customerKind(booked),
  };
}

/** Số chuyến khác của khách, ngoài chuyến đang xem */
export function otherTripsOf(d: Trips, customerId: string | undefined, requestId: string | undefined): { requests: number; bookings: number } {
  const trips = customerId ? tripsOfCustomer(d, customerId).filter((t) => t.r.id !== requestId) : [];
  return { requests: trips.length, bookings: soldBookings(trips).length };
}

/** Câu báo SĐT / email không ghi được vào hồ sơ vì đã thuộc khách khác, kèm link hồ sơ kia khi người dùng mở được */
export function conflictNotice(user: User, d: Trips, conflicts: ContactConflict[] = []): { notice?: string; noticeHref?: string } {
  const other = conflicts.find((c) => canSeeCustomer(user, c.ownerId, d));
  return { notice: contactConflictNotice(conflicts), noticeHref: other && `/customers/${other.ownerId}` };
}

/** Khách người dùng được xem (undefined = tất cả) */
export function visibleCustomerIds(user: User, d: Trips): Set<string> | undefined {
  if (can(user, "request.view_all")) return undefined;
  return new Set(d.requests.filter((r) => r.customerId && canSeeTrip(user, r, bookingOf(d, r))).map((r) => r.customerId!));
}

/** Chuyến còn chạy: request chưa đóng, hoặc booking chưa huỷ và chưa về */
const isOpenTrip = ({ r, b }: CustomerTrip, today: string): boolean => (b && b.status !== "CANCELLED" ? b.endDate >= today : r.status !== "LOST" && r.status !== "WON");
const tripSalesId = ({ r, b }: CustomerTrip): string | undefined => b?.salesId ?? r.salesId;
/** Sales đang theo khách này ở các chuyến còn chạy */
export const openTripSales = (d: Trips & { users: User[] }, customerId: string, today: string) =>
  tripsOfCustomer(d, customerId).filter((t) => isOpenTrip(t, today)).map((t) => ({ salesId: tripSalesId(t), sales: d.users.find((u) => u.id === tripSalesId(t))?.name }));

export interface CustomerMatchTrip {
  requestId: string;
  label: string;
  open: boolean;
  sales?: string;
  /** Mình đang phụ trách */
  mine: boolean;
  /** Có khi người dùng mở được */
  href?: string;
  /** Người dùng gắn chat vào chuyến này được */
  linkable: boolean;
}

/** Khách trùng SĐT / email với thông tin đang nhập: là ai, ai đang theo. Không kèm tiền / liên hệ — có thể là khách của sales khác */
export interface CustomerMatch {
  name: string;
  kind: CustomerKind;
  requests: number;
  bookings: number;
  /** Hồ sơ để chọn thẳng, khi người dùng được xem khách này */
  option?: CustomerOption;
  /** Chuyến còn chạy (của ai cũng báo) + chuyến cũ người dùng xem được, tối đa 5 */
  trips: CustomerMatchTrip[];
}

export function matchCustomer(user: User, d: Trips & { customers: Customer[]; users: User[] }, contact: { phone?: string; email?: string }, today: string): CustomerMatch | undefined {
  const c = findCustomer(d.customers, contact);
  if (!c) return undefined;
  const { requests, bookings, kind, ...option } = customerOption(c, d);
  const at = (t: CustomerTrip) => t.b?.startDate ?? t.r.receivedAt;
  const trips = tripsOfCustomer(d, c.id)
    .map((t) => ({ t, open: isOpenTrip(t, today), see: canSeeTrip(user, t.r, t.b) }))
    .filter((x) => x.open || x.see)
    .sort((a, b) => Number(b.open) - Number(a.open) || at(b.t).localeCompare(at(a.t)))
    .slice(0, 5)
    .map(({ t, open, see }): CustomerMatchTrip => ({
      requestId: t.r.id,
      open,
      label: t.b
        ? `${t.b.status === "CANCELLED" ? "Booking đã huỷ" : isHolding(t.b) ? HOLD_REQUEST_LABEL : t.b.endDate < today ? "Đã đi" : "Đã chốt booking"} · đến ${fmtDate(t.b.startDate)}`
        : `${REQUEST_STATUS_LABEL[t.r.status]} · nhận ${fmtDate(t.r.receivedAt)}`,
      sales: d.users.find((u) => u.id === tripSalesId(t))?.name,
      mine: tripSalesId(t) === user.id,
      linkable: canLinkChat(user, t.r, t.b),
      href: !see ? undefined : tripUrl(t.r, t.b, !!t.b && canSeeBooking(user, t.b)),
    }));
  return { name: c.name, requests, bookings, kind, option: canSeeCustomer(user, c.id, d) ? { ...option, requests, bookings, kind } : undefined, trips };
}

/**
 * Khách cùng SĐT / email vừa được người khác tạo sau khi trang đọc dữ liệu. Khoá tới hết transaction:
 * hai người lưu cùng một khách mới cùng lúc thì người sau thấy hồ sơ của người trước, không tạo hai hồ sơ.
 */
async function justCreated(q: Query, input: CustomerFields): Promise<Customer | undefined> {
  const pk = phoneKey(input.phone), email = emailKey(input.email);
  if (!pk && !email) return undefined;
  await q("SELECT pg_advisory_xact_lock(hashtext('customer_create'))");
  const rows = await q("SELECT id, name, phone, phone_key, email, nationality FROM app.customer WHERE phone_key = $1 OR lower(email) = $2", [pk ?? null, email ?? null]);
  return findCustomer(rows.map((r) => fromRow<Customer>(r)), input);
}

/** Người dùng chọn gì ở ô Khách hàng của form tạo request / booking / lead */
export interface CustomerChoice {
  /** Khách có sẵn */
  customerId?: string;
  /** Bấm "Khách mới" */
  isNew?: boolean;
  /** Đã thấy cảnh báo trùng liên hệ mà vẫn chọn (dùng hồ sơ trùng, hoặc vẫn tạo hồ sơ mới) */
  confirmed?: boolean;
}
export const customerChoice = (form: FormData): CustomerChoice => ({
  customerId: String(form.get("customerId") ?? "").trim() || undefined,
  isNew: form.get("newCustomer") === "1",
  confirmed: form.get("customerConfirmed") === "1",
});

/** SĐT / email đã thuộc hồ sơ khác mà người dùng chưa chọn dùng hồ sơ đó hay tạo mới */
export class DuplicateCustomer extends Error {
  constructor(name: string) {
    super(`SĐT / email này đã thuộc khách ${name} — chọn dùng hồ sơ đó hoặc tạo khách mới`);
  }
}
/** Bọc transaction tạo request / booking: trùng khách chưa xác nhận → lỗi ở ô Khách hàng, không lưu gì */
export const duplicateCustomerError = (e: unknown): { fieldErrors: Record<string, string> } => {
  if (e instanceof DuplicateCustomer) return { fieldErrors: { customerId: e.message } };
  throw e;
};

/**
 * Gắn khách cho request / booking mới:
 * - chọn khách có sẵn → dùng khách đó, ô có nhập mà khác hồ sơ thì cập nhật hồ sơ;
 * - "Khách mới" → tạo khách mới; trùng SĐT / email mà chưa xác nhận → `DuplicateCustomer`;
 * - không chọn → trùng SĐT / email thì dùng khách cũ (chỉ điền ô hồ sơ đang trống; tên khác hẳn thì phải xác nhận), không thì tạo khách mới.
 * Kiểm quyền thấy khách do nơi gọi làm (`canSeeCustomer`).
 */
export async function resolveCustomer(
  q: Query,
  customers: Customer[],
  input: CustomerFields & { name: string },
  choice: CustomerChoice = {},
): Promise<{ id: string; name: string; matched: boolean; created: boolean; updated: string[]; conflicts?: ContactConflict[] }> {
  const picked = choice.customerId ? customers.find((c) => c.id === choice.customerId) : undefined;
  const hit = picked ? undefined : findCustomer(customers, input) ?? (await justCreated(q, input));
  if (hit && !choice.confirmed && (choice.isNew || otherPerson(input.name, hit.name))) throw new DuplicateCustomer(hit.name);
  const existing = picked ?? (choice.isNew ? undefined : hit);
  if (!existing) {
    const id = await insertRow(q, "customer", { name: input.name, email: input.email, phone: input.phone, phoneKey: phoneKey(input.phone), nationality: input.nationality });
    return { id, name: input.name, matched: false, created: true, updated: [] };
  }
  // Chọn khách có sẵn rồi sửa SĐT / email trùng khách khác → không ghi vào hồ sơ (tránh 2 hồ sơ cùng liên hệ)
  const { patch, conflicts } = withoutContactConflicts(customerPatch(existing, input, picked ? "overwrite" : "fill"), existing.id, customers);
  await updateRow(q, "customer", existing.id, patch);
  return { id: existing.id, name: existing.name, matched: true, created: false, updated: Object.keys(patch).filter((k) => k !== "phoneKey"), conflicts };
}
