/** Khách hàng: so trùng theo SĐT (9 số cuối, không khác mã nước) hoặc email. */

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

/** Phần trước 9 số cuối (mã nước / vùng), bỏ 00 quốc tế và số 0 đầu; `intl` = số viết kèm mã nước (+… / 00…) */
function phonePrefix(phone: string): { intl: boolean; prefix: string } {
  const digits = phone.replace(/\D/g, "");
  const intl = phone.trim().startsWith("+") || digits.startsWith("00");
  return { intl, prefix: digits.slice(0, -9).replace(/^0+/, "").replace(/0+$/, "") };
}

/**
 * 2 số là cùng một SĐT: trùng 9 số cuối và phần mã nước không mâu thuẫn. "0912 345 678" = "+84 912 345 678" = "0084912345678",
 * nhưng "+61 912 345 678" là người khác (9 số cuối trùng nhau giữa các nước).
 */
export function samePhone(a?: string | null, b?: string | null): boolean {
  const key = phoneKey(a);
  if (!key || key !== phoneKey(b)) return false;
  const x = phonePrefix(a!), y = phonePrefix(b!);
  // Ô ghi nhiều số một lúc → không tách được mã nước, chỉ so 9 số cuối
  if (x.prefix.length > 5 || y.prefix.length > 5) return true;
  if (x.intl && y.intl) return x.prefix === y.prefix;
  return x.prefix.endsWith(y.prefix) || y.prefix.endsWith(x.prefix);
}

/** SĐT của khách (hồ sơ cũ có thể chỉ còn phoneKey) trùng số đang xét */
export const customerHasPhone = (c: { phone?: string; phoneKey?: string }, phone?: string | null): boolean =>
  c.phone ? samePhone(c.phone, phone) : !!c.phoneKey && c.phoneKey === phoneKey(phone);

export function emailKey(email?: string | null): string | undefined {
  const e = (email ?? "").trim().toLowerCase();
  return e.includes("@") ? e : undefined;
}

/** Tìm khách đã có: ưu tiên SĐT, sau đó email */
export function findCustomer<T extends CustomerLike>(customers: T[], q: { phone?: string; email?: string }): T | undefined {
  if (phoneKey(q.phone)) {
    const hit = customers.find((c) => customerHasPhone(c, q.phone));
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

/**
 * Bỏ SĐT / email trong patch nếu đã thuộc hồ sơ khách khác (tránh 2 hồ sơ trùng liên hệ — app không tự gộp).
 * Trả patch đã lọc + các ô bị bỏ.
 */
export function withoutContactConflicts<P extends CustomerFields & { phoneKey?: string }>(
  patch: P,
  selfId: string,
  customers: CustomerLike[],
): { patch: P; conflicts: { field: "phone" | "email"; owner: string }[] } {
  const out = { ...patch };
  const conflicts: { field: "phone" | "email"; owner: string }[] = [];
  const phoneOwner = phoneKey(out.phone) ? customers.find((c) => c.id !== selfId && customerHasPhone(c, out.phone)) : undefined;
  if (phoneOwner) {
    delete out.phone;
    delete out.phoneKey;
    conflicts.push({ field: "phone", owner: phoneOwner.name });
  }
  const ek = emailKey(out.email);
  const emailOwner = ek ? customers.find((c) => c.id !== selfId && emailKey(c.email) === ek) : undefined;
  if (emailOwner) {
    delete out.email;
    conflicts.push({ field: "email", owner: emailOwner.name });
  }
  return { patch: out, conflicts };
}

/**
 * Sửa request / booking → hồ sơ khách: SĐT / email / quốc tịch ghi đè (ô trống không xoá), tên chỉ điền khi hồ sơ trống
 * (tên trên chuyến có thể là "Smith family"… — đổi tên khách ở trang Khách hàng). SĐT / email đã thuộc khách khác thì bỏ.
 */
export function tripProfilePatch(current: CustomerLike & CustomerFields, input: CustomerFields, customers: CustomerLike[]) {
  const { name, ...contact } = input;
  const patch = { ...customerPatch(current, { name }, "fill"), ...customerPatch(current, contact, "overwrite") };
  return withoutContactConflicts(patch, current.id, customers);
}

/** Câu báo khi SĐT / email không ghi được vào hồ sơ khách vì đã thuộc khách khác */
export function contactConflictNotice(conflicts: { field: "phone" | "email"; owner: string }[]): string | undefined {
  if (!conflicts.length) return undefined;
  const what = conflicts.map((c) => `${c.field === "phone" ? "SĐT" : "email"} đã thuộc khách ${c.owner}`).join(", ");
  return `Chưa cập nhật hồ sơ khách: ${what} — kiểm tra ở trang Khách hàng (app không tự gộp 2 hồ sơ)`;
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
