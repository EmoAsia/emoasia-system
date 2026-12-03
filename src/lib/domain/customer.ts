/** Khách hàng: so trùng theo SĐT (9 số cuối) hoặc email. */

export interface CustomerLike {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  phoneKey?: string;
}

/** "+63 917 123 3888" → "171233888" (9 số cuối). Dưới 7 số coi như không có. */
export function phoneKey(phone?: string | null): string | undefined {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 7) return undefined;
  return digits.slice(-9);
}

export function emailKey(email?: string | null): string | undefined {
  const e = (email ?? "").trim().toLowerCase();
  return e.includes("@") ? e : undefined;
}

/** Tìm khách đã có: ưu tiên SĐT, sau đó email */
export function findCustomer<T extends CustomerLike>(customers: T[], q: { phone?: string; email?: string }): T | undefined {
  const pk = phoneKey(q.phone);
  if (pk) {
    const hit = customers.find((c) => (c.phoneKey ?? phoneKey(c.phone)) === pk);
    if (hit) return hit;
  }
  const ek = emailKey(q.email);
  if (ek) return customers.find((c) => emailKey(c.email) === ek);
  return undefined;
}

/** Lead: chưa chốt booking nào (chỉ có request, hoặc booking đã huỷ). Khách hàng: có ít nhất 1 booking không huỷ. */
export type CustomerKind = "LEAD" | "CUSTOMER";
export const CUSTOMER_KIND_LABEL: Record<CustomerKind, string> = { LEAD: "Lead", CUSTOMER: "Khách hàng" };

export function customerKind(bookings: { status: string }[]): CustomerKind {
  return bookings.some((b) => b.status !== "CANCELLED") ? "CUSTOMER" : "LEAD";
}

/** Loại của 1 khách theo các request của khách (tra booking qua id) */
export function customerKindOf(
  customerId: string | undefined,
  requests: { customerId?: string; bookingId?: string }[],
  bookingById: Map<string, { status: string }>,
): CustomerKind {
  if (!customerId) return "LEAD";
  const bks = requests
    .filter((r) => r.customerId === customerId && r.bookingId)
    .map((r) => bookingById.get(r.bookingId!))
    .filter((b): b is { status: string } => !!b);
  return customerKind(bks);
}
