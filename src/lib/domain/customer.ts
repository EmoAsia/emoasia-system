import { isSale } from "./booking-state";

/** Khách hàng: so trùng theo SĐT (bỏ mã nước / số 0 đầu, không khác mã nước) hoặc email. */

export interface CustomerLike {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  phoneKey?: string;
}

/** "(0)" sau mã nước ("+44 (0)7700…") chỉ là cách viết, không phải số để bấm */
const digitsOf = (phone: string) => phone.replace(/\(0\)/g, "").replace(/\D/g, "");

/**
 * 7 số cuối — khoá tra nhanh các hồ sơ có thể trùng (cột customer.phone_key), còn trùng thật hay không do `samePhone` quyết.
 * Lấy 7 vì nhiều nước chỉ có 8 số (Singapore, Hong Kong, Đan Mạch…): lấy dài hơn là dính mã nước. Dưới 7 số coi như không có.
 */
export function phoneKey(phone?: string | null): string | undefined {
  const digits = digitsOf(phone ?? "");
  return digits.length < 7 ? undefined : digits.slice(-7);
}

/** Mã nước 1–2 số; còn lại là 3 số (ITU E.164) */
const SHORT_CC = "1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]";
const CC_START = new RegExp(`^(?:${SHORT_CC})`);
const CC_ONLY = new RegExp(`^(?:${SHORT_CC}|\\d{3})$`);

/** Mã nước (chỉ biết khi viết +… / 00…) và phần trong nước, bỏ số 0 đầu */
interface PhoneParts { cc?: string; rest: string }

const parsed = new Map<string, PhoneParts[]>();
/** Các số trong 1 ô SĐT (ô có thể ghi "0912… / 0987…"). Nhớ kết quả: import so hàng nghìn dòng với hàng nghìn khách */
function phonesIn(v?: string | null): PhoneParts[] {
  if (!v) return [];
  let out = parsed.get(v);
  if (out) return out;
  out = v.split(/[/,;|\n]|\s(?:or|hoặc|và|and)\s/i).filter((x) => phoneKey(x)).map((x) => {
    const digits = digitsOf(x);
    if (!x.trim().startsWith("+") && !digits.startsWith("00")) return { rest: digits.replace(/^0+/, "") };
    const full = digits.replace(/^00/, "");
    const cc = CC_START.exec(full)?.[0] ?? full.slice(0, 3);
    return { cc, rest: full.slice(cc.length).replace(/^0+/, "") };
  });
  if (parsed.size > 20_000) parsed.clear();
  parsed.set(v, out);
  return out;
}

function sameNumber(x: PhoneParts, y: PhoneParts): boolean {
  if (x.cc && y.cc) return x.cc === y.cc && x.rest === y.rest;
  if (x.rest === y.rest) return true;
  // Một bên viết liền mã nước mà quên dấu +: "84912345678", "840912345678"
  const [long, short] = x.rest.length > y.rest.length ? [x, y] : [y, x];
  if (long.cc || !long.rest.endsWith(short.rest)) return false;
  const prefix = long.rest.slice(0, -short.rest.length).replace(/(?<=\d)0$/, "");
  return short.cc ? prefix === short.cc : CC_ONLY.test(prefix);
}

/**
 * 2 số là cùng một SĐT: "0912 345 678" = "+84 912 345 678" = "0084912345678", "9123 4567" = "+65 9123 4567",
 * nhưng "+61 912 345 678" là người khác (số trong nước trùng nhau giữa các nước). Ô ghi nhiều số: trùng 1 số là đủ.
 */
export const samePhone = (a?: string | null, b?: string | null): boolean => phonesIn(a).some((x) => phonesIn(b).some((y) => sameNumber(x, y)));

/** SĐT của khách (hồ sơ cũ có thể chỉ còn phoneKey) trùng số đang xét */
export const customerHasPhone = (c: { phone?: string; phoneKey?: string }, phone?: string | null): boolean =>
  c.phone ? samePhone(c.phone, phone) : !!c.phoneKey && c.phoneKey === phoneKey(phone);

export function emailKey(email?: string | null): string | undefined {
  const e = (email ?? "").trim().toLowerCase();
  return e.includes("@") ? e : undefined;
}

/**
 * Hai tên không có chữ nào chung → có thể là 2 người dùng chung SĐT / email (người đặt hộ, trưởng đoàn) — hỏi lại, không tự gộp vào một hồ sơ.
 * "Mr. Noah Wilson" và "Noah W" là một; "Anna Lee" và "Test Bravo" thì không chắc.
 */
export function otherPerson(a: string, b: string): boolean {
  const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !/^(mr|mrs|ms|miss|dr)$/.test(w));
  const x = words(a), y = new Set(words(b));
  return x.length > 0 && y.size > 0 && !x.some((w) => y.has(w));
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

/** Các hồ sơ trùng SĐT / email với nhau: id → id các hồ sơ kia (cần gộp) */
export function duplicateContacts(customers: CustomerLike[]): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const link = (a: string, b: string) => { if (a !== b) (out.get(a) ?? out.set(a, new Set()).get(a)!).add(b); };
  const group = (key: (c: CustomerLike) => string | undefined, same: (a: CustomerLike, b: CustomerLike) => boolean) => {
    const by = new Map<string, CustomerLike[]>();
    for (const c of customers) {
      const k = key(c);
      if (!k) continue;
      const xs = by.get(k) ?? by.set(k, []).get(k)!;
      for (const o of xs) if (same(o, c)) { link(o.id, c.id); link(c.id, o.id); }
      xs.push(c);
    }
  };
  group((c) => phoneKey(c.phone), (a, b) => samePhone(a.phone, b.phone));
  group((c) => emailKey(c.email), () => true);
  return new Map([...out].map(([id, xs]) => [id, [...xs]]));
}

/** Lead: chưa chốt booking nào (chỉ có request, booking đã huỷ hoặc mới giữ chỗ). Khách hàng: có ít nhất 1 booking đã chốt. */
export type CustomerKind = "LEAD" | "CUSTOMER";
export const CUSTOMER_KIND_LABEL: Record<CustomerKind, string> = { LEAD: "Lead", CUSTOMER: "Khách hàng" };

export function customerKind(bookings: { status: string; holdUntil?: string }[]): CustomerKind {
  return bookings.some(isSale) ? "CUSTOMER" : "LEAD";
}

/** Lịch sử ngắn của khách: "2 booking · 3 request", "đã hỏi 2 lần" (chưa mua lần nào), "chưa có chuyến" */
export const customerHistory = (c: { requests: number; bookings: number }): string =>
  c.bookings ? `${c.bookings} booking · ${c.requests} request` : c.requests ? `đã hỏi ${c.requests} lần` : "chưa có chuyến";

/** Nhãn khách cũ trên 1 chuyến, theo các chuyến KHÁC của khách: đã từng đặt → "Khách quay lại"; mới chỉ hỏi → "Đã hỏi N lần" */
export function returningLabel(other: { requests: number; bookings: number }): { text: string; tone: "violet" | "gray" } | undefined {
  if (other.bookings) return { text: `Khách quay lại · ${other.bookings} booking khác`, tone: "violet" };
  return other.requests ? { text: `Đã hỏi ${other.requests} lần trước`, tone: "gray" } : undefined;
}

/** Loại của 1 khách theo các request của khách (tra booking qua id) */
export function customerKindOf(
  customerId: string | undefined,
  requests: { customerId?: string; bookingId?: string }[],
  bookingById: Map<string, { status: string; holdUntil?: string }>,
): CustomerKind {
  if (!customerId) return "LEAD";
  const bks = requests
    .filter((r) => r.customerId === customerId && r.bookingId)
    .map((r) => bookingById.get(r.bookingId!))
    .filter((b) => !!b);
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

/** SĐT / email không ghi được vì đã thuộc hồ sơ khác */
export interface ContactConflict { field: "phone" | "email"; owner: string; ownerId: string }

/**
 * Bỏ SĐT / email trong patch nếu đã thuộc hồ sơ khách khác (tránh 2 hồ sơ trùng liên hệ — app không tự gộp).
 * Trả patch đã lọc + các ô bị bỏ.
 */
export function withoutContactConflicts<P extends CustomerFields & { phoneKey?: string }>(
  patch: P,
  selfId: string,
  customers: CustomerLike[],
): { patch: P; conflicts: ContactConflict[] } {
  const out = { ...patch };
  const conflicts: ContactConflict[] = [];
  const phoneOwner = phoneKey(out.phone) ? customers.find((c) => c.id !== selfId && customerHasPhone(c, out.phone)) : undefined;
  if (phoneOwner) {
    delete out.phone;
    delete out.phoneKey;
    conflicts.push({ field: "phone", owner: phoneOwner.name, ownerId: phoneOwner.id });
  }
  const ek = emailKey(out.email);
  const emailOwner = ek ? customers.find((c) => c.id !== selfId && emailKey(c.email) === ek) : undefined;
  if (emailOwner) {
    delete out.email;
    conflicts.push({ field: "email", owner: emailOwner.name, ownerId: emailOwner.id });
  }
  return { patch: out, conflicts };
}

/** Các ô người gộp chọn giữ bên nào khi hai hồ sơ khác nhau */
export const MERGE_FIELDS = ["name", "phone", "email", "nationality"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
type Profile = CustomerFields & { note?: string };

/**
 * Gộp 2 hồ sơ: ô chỉ một bên có thì lấy bên đó; cả hai có thì theo bên giữ, trừ ô nằm trong `useDrop`.
 * SĐT / email không dùng ghi vào ghi chú (khách vẫn có thể nhắn từ số cũ), ghi chú hai bên nối lại.
 */
export function mergeCustomer(keep: Profile, drop: Profile, useDrop: readonly MergeField[] = []): Profile {
  const out: Profile = {}, extra: string[] = [];
  for (const f of MERGE_FIELDS) {
    const a = keep[f]?.trim(), b = drop[f]?.trim();
    out[f] = (a && b ? (useDrop.includes(f) ? b : a) : a || b) || undefined;
    const lost = a && b ? (useDrop.includes(f) ? a : b) : undefined;
    if (lost && ((f === "phone" && !samePhone(a, b)) || (f === "email" && emailKey(a) !== emailKey(b)))) extra.push(`${f === "phone" ? "SĐT" : "Email"} khác: ${lost}`);
  }
  out.note = [...new Set([keep.note?.trim(), drop.note?.trim(), ...extra].filter(Boolean))].join("\n") || undefined;
  return out;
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
  return `Chưa cập nhật hồ sơ khách: ${what}. Cùng một người thì Sales Manager gộp 2 hồ sơ ở trang Khách hàng`;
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
