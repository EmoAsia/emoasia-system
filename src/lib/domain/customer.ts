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

export type CustomerFields = {
  name?: string;
  phone?: string;
  email?: string;
  nationality?: string;
};

/**
 * Phần cần cập nhật vào hồ sơ khách từ thông tin nhập ở form.
 * - `overwrite` (người dùng chọn khách có sẵn): ô có nhập mà khác hồ sơ → ghi đè. Ô để trống không xoá.
 * - `fill` (tự khớp theo SĐT / email): chỉ điền ô hồ sơ đang trống.
 */
export function customerPatch(current: CustomerFields, input: CustomerFields, mode: "overwrite" | "fill"): CustomerFields & { phoneKey?: string } {
  const out: CustomerFields & { phoneKey?: string } = {};
  for (const k of ["name", "phone", "email", "nationality"] as const) {
    const v = input[k]?.trim();
    if (!v) continue;
    const cur = current[k]?.trim() ?? "";
    if (mode === "fill" ? !cur : v !== cur) out[k] = v;
  }
  if (out.phone) out.phoneKey = phoneKey(out.phone);
  return out;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();

/** Tìm khách theo tên (gõ không dấu được) / SĐT (≥3 số) / email. Khớp đầu tên xếp trước. */
export function searchCustomers<T extends CustomerLike & { createdAt?: string }>(customers: T[], query: string, limit = 8): T[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const digits = query.replace(/\D/g, "");
  const mail = query.trim().toLowerCase();
  const out: { c: T; score: number }[] = [];
  for (const c of customers) {
    const name = fold(c.name);
    let score = 0;
    if (name.startsWith(q)) score = 4;
    else if (name.split(" ").some((w) => w.startsWith(q))) score = 3;
    else if (digits.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(digits)) score = 3;
    else if (mail.length >= 3 && (c.email ?? "").toLowerCase().includes(mail)) score = 2;
    else if (name.includes(q)) score = 1;
    if (score) out.push({ c, score });
  }
  return out
    .sort((a, b) => b.score - a.score || (b.c.createdAt ?? "").localeCompare(a.c.createdAt ?? ""))
    .slice(0, limit)
    .map((x) => x.c);
}
