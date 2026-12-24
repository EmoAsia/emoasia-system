import type { Query } from "./sql";
import { fromRow, insertRow, updateRow } from "./rows";
import { customerKindOf, customerPatch, emailKey, findCustomer, phoneKey, withoutContactConflicts, type CustomerFields, type CustomerKind } from "../domain/customer";
import type { Customer, Lead, User } from "../domain/types";
import { can, canSeeRequest } from "../rbac";

/** Ai được chọn / xem khách này: thấy mọi request → mọi khách; còn lại → khách có chuyến mình được xem (như trang Khách hàng) */
export function canSeeCustomer(user: User, customerId: string, requests: Lead[]): boolean {
  if (can(user, "request.view_all")) return true;
  return requests.some((r) => r.customerId === customerId && canSeeRequest(user, r));
}

export interface CustomerOption {
  id: string;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  trips: number;
  kind: CustomerKind;
}

export function customerOption(c: Customer, d: { requests: Lead[]; bookings: { id: string; status: string }[] }): CustomerOption {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone ?? "",
    email: c.email ?? "",
    nationality: c.nationality ?? "",
    trips: d.requests.filter((r) => r.customerId === c.id).length,
    kind: customerKindOf(c.id, d.requests, new Map(d.bookings.map((b) => [b.id, b]))),
  };
}

/** Khách người dùng được xem (undefined = tất cả) */
export function visibleCustomerIds(user: User, requests: Lead[]): Set<string> | undefined {
  if (can(user, "request.view_all")) return undefined;
  return new Set(requests.filter((r) => r.customerId && canSeeRequest(user, r)).map((r) => r.customerId!));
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

/**
 * Gắn khách cho request / booking mới:
 * - `customerId` (người dùng chọn khách có sẵn) → dùng khách đó, ô có nhập mà khác hồ sơ thì cập nhật hồ sơ;
 * - `forceNew` (người dùng bấm "Khách mới") → luôn tạo khách mới;
 * - không chọn → trùng SĐT / email thì dùng khách cũ (chỉ điền ô hồ sơ đang trống), không thì tạo khách mới.
 * Kiểm quyền thấy khách do nơi gọi làm (`canSeeCustomer`).
 */
export async function resolveCustomer(
  q: Query,
  customers: Customer[],
  input: CustomerFields & { name: string },
  customerId?: string,
  forceNew = false,
): Promise<{ id: string; matched: boolean; created: boolean; updated: string[]; conflicts?: { field: "phone" | "email"; owner: string }[] }> {
  const picked = customerId ? customers.find((c) => c.id === customerId) : undefined;
  const existing = picked ?? (forceNew ? undefined : findCustomer(customers, input) ?? (await justCreated(q, input)));
  if (!existing) {
    const id = await insertRow(q, "customer", { name: input.name, email: input.email, phone: input.phone, phoneKey: phoneKey(input.phone), nationality: input.nationality });
    return { id, matched: false, created: true, updated: [] };
  }
  // Chọn khách có sẵn rồi sửa SĐT / email trùng khách khác → không ghi vào hồ sơ (tránh 2 hồ sơ cùng liên hệ)
  const { patch, conflicts } = withoutContactConflicts(customerPatch(existing, input, picked ? "overwrite" : "fill"), existing.id, customers);
  await updateRow(q, "customer", existing.id, patch);
  return { id: existing.id, matched: true, created: false, updated: Object.keys(patch).filter((k) => k !== "phoneKey"), conflicts };
}
