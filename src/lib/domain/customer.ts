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
