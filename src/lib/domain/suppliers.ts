import type { Supplier } from "./catalog";
import { addDays } from "./dates";
import type { ISODate } from "./types";

/**
 * Tên nhà cung cấp nhập tự do trên Phiếu điều tour: gợi ý tên đã dùng + cảnh báo gần trùng
 * (tránh "Xe Minh Phát" / "xe minh phat" / "Minh Phat" thành 3 NCC khác nhau ở trang Trả NCC, công nợ).
 */

/** Khoá so trùng: bỏ dấu, đ→d, chữ thường, bỏ ký tự không phải chữ/số */
export function supplierKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Tên đã dùng, sắp theo số lần dùng (nhiều trước); gộp các biến thể cùng khoá về cách viết dùng nhiều nhất */
export function knownSupplierNames(names: (string | undefined | null)[]): string[] {
  const byKey = new Map<string, Map<string, number>>();
  for (const raw of names) {
    const n = raw?.trim();
    if (!n) continue;
    const k = supplierKey(n);
    if (!k) continue;
    const m = byKey.get(k) ?? new Map<string, number>();
    m.set(n, (m.get(n) ?? 0) + 1);
    byKey.set(k, m);
  }
  return [...byKey.values()]
    .map((m) => {
      const [best] = [...m.entries()].sort((a, b) => b[1] - a[1]);
      const total = [...m.values()].reduce((t, x) => t + x, 0);
      return { name: best[0], total };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "vi"))
    .map((x) => x.name);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Tên đang nhập có trùng / gần trùng tên đã có không (khác cách viết).
 * Trả về tên đã có để gợi ý "Có phải …?"; undefined nếu khớp đúng hoặc không giống tên nào.
 */
export function similarSupplier(input: string, known: string[]): string | undefined {
  const v = input.trim();
  const k = supplierKey(v);
  if (k.length < 3) return undefined;
  if (known.includes(v)) return undefined;
  const same = known.find((n) => supplierKey(n) === k);
  if (same) return same;
  // Gần trùng: lệch ≤ 1 ký tự (tên ngắn) / ≤ 2 ký tự (tên ≥ 8 ký tự), hoặc tên này nằm gọn trong tên kia
  const max = k.length >= 8 ? 2 : 1;
  let best: { name: string; d: number } | undefined;
  for (const n of known) {
    const nk = supplierKey(n);
    if (nk.length < 3) continue;
    const contains = (nk.length >= 4 && k.includes(nk)) || (k.length >= 4 && nk.includes(k));
    const d = contains ? 0.5 : Math.abs(nk.length - k.length) > max ? 99 : levenshtein(k, nk);
    if (d <= max && (!best || d < best.d)) best = { name: n, d };
  }
  return best?.name;
}

/** Dòng chi phí tổng do import từ Manage Bookings tạo (1 dòng / booking) */
export const IMPORT_COST_DESCRIPTION = "Chi phí chuẩn (import)";
export const isImportCostLine = (s: { description?: string | null }) => s.description === IMPORT_COST_DESCRIPTION;

// ---------------- D22: NCC chuẩn (mã, loại, điều khoản, liên hệ, ngân hàng, hợp đồng) ----------------


export const SUPPLIER_TYPES = ["HOTEL", "CRUISE", "TRANSPORT", "GUIDE", "RESTAURANT", "ATTRACTION", "TOUR_OPERATOR", "TICKETING", "OVERSEAS_DMC", "INSURANCE", "OTHER"] as const;
export type SupplierType = (typeof SUPPLIER_TYPES)[number];
export const SUPPLIER_TYPE_LABEL: Record<SupplierType, string> = {
  HOTEL: "Khách sạn", CRUISE: "Du thuyền", TRANSPORT: "Xe", GUIDE: "Guide", RESTAURANT: "Nhà hàng", ATTRACTION: "Điểm tham quan / vé",
  TOUR_OPERATOR: "Hãng tour", TICKETING: "Đại lý vé", OVERSEAS_DMC: "Đối tác nước ngoài", INSURANCE: "Bảo hiểm", OTHER: "Khác",
};
/** Tab của trang Nhà cung cấp: NCC nhiều loại hiện ở mỗi tab tương ứng */
export const SUPPLIER_TABS: { key: string; label: string; types: SupplierType[] }[] = [
  { key: "hotels", label: "Khách sạn", types: ["HOTEL"] },
  { key: "cruises", label: "Du thuyền", types: ["CRUISE"] },
  { key: "transport", label: "Nhà xe", types: ["TRANSPORT"] },
  { key: "tours", label: "Tour ghép & đối tác", types: ["TOUR_OPERATOR", "OVERSEAS_DMC"] },
  { key: "other", label: "Khác", types: ["GUIDE", "RESTAURANT", "ATTRACTION", "TICKETING", "INSURANCE", "OTHER"] },
];
/** Tab của 1 NCC (chưa ghi loại → Khác) */
export const supplierTabsOf = (types: SupplierType[]) => {
  const hit = SUPPLIER_TABS.filter((t) => t.types.some((x) => types.includes(x))).map((t) => t.key);
  return hit.length ? hit : ["other"];
};

/** Tiền tố mã NCC theo loại chính */
export const SUPPLIER_TYPE_PREFIX: Record<SupplierType, string> = {
  HOTEL: "HTL", CRUISE: "CRU", TRANSPORT: "TRN", GUIDE: "GDE", RESTAURANT: "RES", ATTRACTION: "ATT", TOUR_OPERATOR: "TOP", TICKETING: "TKG", OVERSEAS_DMC: "DMC", INSURANCE: "INS", OTHER: "OTH",
};

export const SUPPLIER_STATUSES = ["DRAFT", "ACTIVE", "INACTIVE", "BLOCKED"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];
export const SUPPLIER_STATUS_LABEL: Record<SupplierStatus, string> = { DRAFT: "Nháp", ACTIVE: "Đang dùng", INACTIVE: "Ngưng dùng", BLOCKED: "Chặn" };

export const PAYMENT_METHODS = ["PREPAY", "ON_SERVICE", "AFTER_SERVICE", "MONTHLY"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  PREPAY: "Trả trước", ON_SERVICE: "Trả khi dùng dịch vụ", AFTER_SERVICE: "Trả sau dịch vụ", MONTHLY: "Gộp cuối tháng",
};

export const CONTACT_ROLES = ["RESERVATION", "SALES", "ACCOUNTING", "OPERATION", "OTHER"] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
export const CONTACT_ROLE_LABEL: Record<ContactRole, string> = { RESERVATION: "Đặt dịch vụ", SALES: "Sales", ACCOUNTING: "Kế toán", OPERATION: "Điều phối", OTHER: "Khác" };

export interface SupplierContact {
  id: string;
  supplierId: string;
  name: string;
  role: ContactRole;
  phone?: string;
  email?: string;
  whatsapp?: string;
  isPrimary: boolean;
  note?: string;
}

export interface SupplierBankAccount {
  id: string;
  supplierId: string;
  bankName: string;
  accountNo: string;
  accountName?: string;
  branch?: string;
  currency: "VND" | "USD";
  isDefault: boolean;
  note?: string;
  /** Người nhập / đổi số gần nhất — không tự xác minh */
  enteredById?: string;
  verifiedById?: string;
  verifiedAt?: string;
}

export interface SupplierContract {
  id: string;
  code: string;
  supplierId: string;
  title?: string;
  validFrom: ISODate;
  validTo: ISODate;
  currency: "VND" | "USD";
  fileUrl?: string;
  cancellationPolicy?: string;
  childPolicy?: string;
  note?: string;
  active: boolean;
}

const CATEGORY_TYPE: Record<string, SupplierType> = {
  TRANSPORT: "TRANSPORT", HOTEL: "HOTEL", CRUISE: "CRUISE", GUIDE: "GUIDE", TICKET: "ATTRACTION", MEAL: "RESTAURANT",
  JOIN_TOUR: "TOUR_OPERATOR", FLIGHT: "TICKETING", OVERSEAS_TOUR: "OVERSEAS_DMC", INSURANCE: "INSURANCE",
};

/** Loại NCC; NCC cũ / import cũ chưa có `types` → suy từ nhóm sản phẩm `category` */
export function supplierTypes(s: Pick<Supplier, "types" | "category">): SupplierType[] {
  const t = (s.types ?? []).filter((x): x is SupplierType => (SUPPLIER_TYPES as readonly string[]).includes(x));
  if (t.length) return t;
  return s.category ? [CATEGORY_TYPE[s.category] ?? "OTHER"] : [];
}

export function supplierStatus(s: Pick<Supplier, "status" | "active">): SupplierStatus {
  return s.status ?? (s.active ? "ACTIVE" : "INACTIVE");
}

/** NCC chọn được trong điều hành / báo giá */
export const selectableSupplier = (s: Pick<Supplier, "status" | "active">) => {
  const st = supplierStatus(s);
  return st === "ACTIVE" || st === "DRAFT";
};

/** Dịch vụ điều tour (ServiceCategory) → loại NCC phù hợp, để lọc / xếp gợi ý */
export const SERVICE_SUPPLIER_TYPES: Record<string, SupplierType[]> = {
  HOTEL: ["HOTEL", "CRUISE"], TRANSPORT: ["TRANSPORT"], GUIDE: ["GUIDE"], JOIN_TOUR: ["TOUR_OPERATOR", "CRUISE"], FLIGHT: ["TICKETING"], TICKET: ["ATTRACTION"],
  MEAL: ["RESTAURANT"], VISA: ["OTHER"],
  OTHER: ["RESTAURANT", "ATTRACTION", "INSURANCE", "OTHER"], CANCELLATION: [],
};

export const SUPPLIER_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;

/** Phần chữ của mã từ tên: bỏ dấu, bỏ từ loại hình ở đầu ("Khách sạn", "Xe"…), in hoa, tối đa 14 ký tự */
export function codeSlug(name: string): string {
  const words = name
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d")
    .toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const STOP = new Set(["KHACH", "SAN", "XE", "NHA", "HANG", "DU", "THUYEN", "CONG", "TY", "TNHH", "CTY", "VAN", "TAI", "HOTEL", "RESORT", "THE", "VE", "TOUR", "GUIDE", "HDV"]);
  const core = words.filter((w) => !STOP.has(w));
  return (core.length ? core : words).join("").slice(0, 14) || "NCC";
}

/** Gợi ý mã NCC: {LOẠI}-{THÀNH PHỐ}-{TÊN}, thêm số nếu trùng */
export function suggestSupplierCode(name: string, type: SupplierType | undefined, cityCode: string | undefined, existing: string[]): string {
  const base = [SUPPLIER_TYPE_PREFIX[type ?? "OTHER"], cityCode?.toUpperCase(), codeSlug(name)].filter(Boolean).join("-").slice(0, 36);
  const taken = new Set(existing.map((c) => c.toUpperCase()));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export type PayTerms = Pick<Supplier, "paymentMethod" | "paymentDays" | "depositPct">;

/**
 * Hạn trả NCC cho 1 dịch vụ theo điều khoản của NCC: Trả trước → N ngày trước ngày dùng; Khi dùng → ngày dùng; Sau dịch vụ → N ngày sau khi
 * dùng xong (khách sạn: ngày trả phòng); Cuối tháng → cuối tháng dùng xong + N ngày. Hạn cọc điều hành nhập trên dịch vụ được ưu tiên,
 * tới khi đã trả đủ cọc (`depositMet`). Không rõ ngày → undefined.
 */
export function supplierDueDate(terms: Pick<PayTerms, "paymentMethod" | "paymentDays"> | undefined, used: { date?: ISODate; checkOut?: ISODate }, depositDue?: ISODate): ISODate | undefined {
  if (depositDue) return depositDue;
  if (!used.date) return undefined;
  const n = terms?.paymentDays ?? 0, done = used.checkOut && used.checkOut > used.date ? used.checkOut : used.date;
  switch (terms?.paymentMethod) {
    case "PREPAY":
      return addDays(used.date, -n);
    case "AFTER_SERVICE":
      return addDays(done, n);
    case "MONTHLY": {
      const [y, m] = done.split("-").map(Number);
      return addDays(new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), n);
    }
    default:
      return used.date;
  }
}

/** Đã trả (hoặc đang đề nghị) đủ cọc: đủ % cọc của NCC; NCC chưa ghi % thì có trả là tính đã cọc. Phần còn lại theo điều khoản, không theo hạn cọc nữa */
export const depositMet = (amount: number, paid: number, depositPct?: number) => (depositPct ? paid >= (amount * depositPct) / 100 - 1000 : paid > 0.5) || paid >= amount - 0.5;

/** % cọc điền sẵn khi hồ sơ NCC chưa ghi */
export const DEFAULT_DEPOSIT_PCT = 30;

/** Số tiền đề nghị khi chọn loại Cọc: % cọc của thành tiền − phần đã trả / đang đề nghị, làm tròn nghìn, không quá số còn lại */
export function depositAsk(amount: number, left: number, pct: number): number {
  const done = Math.max(0, amount - left);
  return Math.max(0, Math.min(left, Math.round((amount * pct) / 100 / 1000) * 1000 - done));
}

export interface AgingBuckets { notDue: number; d1_30: number; d31_60: number; d60: number }

/** Chia số còn phải trả theo tuổi nợ (so với hạn) */
export function agingBuckets(items: { due: number; dueDate?: ISODate }[], today: ISODate): AgingBuckets {
  const b: AgingBuckets = { notDue: 0, d1_30: 0, d31_60: 0, d60: 0 };
  const day = (s: ISODate) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
  for (const it of items) {
    const late = it.dueDate ? day(today) - day(it.dueDate) : 0;
    if (late <= 0) b.notDue += it.due;
    else if (late <= 30) b.d1_30 += it.due;
    else if (late <= 60) b.d31_60 += it.due;
    else b.d60 += it.due;
  }
  return b;
}

export type ContractState = "FUTURE" | "ACTIVE" | "EXPIRING" | "EXPIRED" | "INACTIVE";

/** Trạng thái hợp đồng; sắp hết hạn = còn ≤ 60 ngày */
export function contractState(c: Pick<SupplierContract, "validFrom" | "validTo" | "active">, today: ISODate, warnDays = 60): ContractState {
  if (!c.active) return "INACTIVE";
  if (c.validTo < today) return "EXPIRED";
  if (c.validFrom > today) return "FUTURE";
  return c.validTo <= addDays(today, warnDays) ? "EXPIRING" : "ACTIVE";
}

/** Hợp đồng đang áp dụng (mới nhất), không có thì hợp đồng sắp tới gần nhất */
export function currentContract<C extends Pick<SupplierContract, "validFrom" | "validTo" | "active">>(contracts: C[], today: ISODate): C | undefined {
  const live = contracts.filter((c) => c.active && c.validTo >= today);
  return live.filter((c) => c.validFrom <= today).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? live.sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0];
}

/** Che số tài khoản: chỉ hiện 4 số cuối */
export function maskAccount(no: string): string {
  const d = no.replace(/\s+/g, "");
  return d.length <= 4 ? "••••" : `•••• ${d.slice(-4)}`;
}

/** Người liên hệ để gửi yêu cầu đặt dịch vụ: Đặt dịch vụ → người chính → người đầu tiên */
export function bookingContact<C extends Pick<SupplierContact, "role" | "isPrimary">>(contacts: C[]): C | undefined {
  return contacts.find((c) => c.role === "RESERVATION" && c.isPrimary) ?? contacts.find((c) => c.role === "RESERVATION") ?? contacts.find((c) => c.isPrimary) ?? contacts[0];
}

/** Những thông tin NCC nháp / đang dùng còn thiếu (hiện để hoàn thiện) */
export function missingInfo(s: Pick<Supplier, "types" | "category" | "paymentMethod">, contacts: unknown[]): string[] {
  const out: string[] = [];
  if (!supplierTypes(s).length) out.push("loại NCC");
  if (!contacts.length) out.push("người liên hệ");
  if (!s.paymentMethod) out.push("điều khoản thanh toán");
  return out;
}

/** Điều khoản thanh toán dạng chữ ngắn, vd "Sau dịch vụ 15 ngày · cọc 30%"; NCC cũ chưa có → chữ cũ `paymentTerms` */
export function paymentTermsLabel(s: Pick<Supplier, "paymentMethod" | "paymentDays" | "depositPct" | "paymentTerms">): string | undefined {
  if (!s.paymentMethod) return s.paymentTerms || undefined;
  const days = s.paymentDays && s.paymentMethod !== "ON_SERVICE" ? ` ${s.paymentDays} ngày` : "";
  const dep = s.depositPct ? ` · cọc ${s.depositPct}%` : "";
  return `${PAYMENT_METHOD_LABEL[s.paymentMethod]}${days}${dep}`;
}

/** Tài khoản để trả tiền: mặc định → đầu tiên */
export function payBank<B extends Pick<SupplierBankAccount, "isDefault">>(banks: B[]): B | undefined {
  return banks.find((b) => b.isDefault) ?? banks[0];
}

/** Tình trạng dịch vụ cần đã gắn hồ sơ NCC (D22): đã gửi yêu cầu / giữ chỗ / chờ / xác nhận */
export const SUPPLIER_REQUIRED_STATUSES = ["REQUESTED", "ON_HOLD", "WAITLIST", "BOOKED"] as const;

/** Guide trong ô chọn NCC mang id `guide:<id danh bạ>`; cùng tiền tố cho khoá gom công nợ */
export const GUIDE_PREFIX = "guide:";
export const guideIdOf = (key?: string | null) => (key?.startsWith(GUIDE_PREFIX) ? key.slice(GUIDE_PREFIX.length) : undefined);
/** Nhóm dịch vụ chọn được guide làm người nhận tiền (công guide, vé / chi phí guide mua hộ) */
export const GUIDE_PAYEE_CATEGORIES: readonly string[] = ["GUIDE", "MEAL", "TICKET", "OTHER"];

type PayeeRef = { supplierId?: string | null; resourceId?: string | null };
/** Người nhận tiền của dịch vụ: hồ sơ NCC hoặc guide trong danh bạ; chưa gắn → undefined */
export const payeeKey = (s: PayeeRef): string | undefined => s.supplierId ?? (s.resourceId ? `${GUIDE_PREFIX}${s.resourceId}` : undefined);
/** Chưa gắn NCC / guide nên chưa trả tiền được (phí huỷ thì không cần) */
export const missingPayee = (s: PayeeRef & { category: string }) => !payeeKey(s) && s.category !== "CANCELLATION";
/**
 * Dịch vụ là khoản phải trả NCC — một quy tắc cho Trả NCC, công nợ, tiền từng booking: không huỷ, NCC không từ chối, không phải dòng
 * Chi phí chuẩn của booking import (số ước tính cả tour, chưa biết trả ai). Chi phí / lãi tour vẫn tính các dòng đó.
 */
export const owesSupplier = (s: PayeeRef & { status: string; description?: string | null; partnerPaid?: boolean }) =>
  !s.partnerPaid && s.status !== "CANCELLED" && s.status !== "DECLINED" && (!!payeeKey(s) || !isImportCostLine(s));

/** Dịch vụ này có cần NCC trong danh sách không — bỏ qua phí huỷ, dòng chi phí chuẩn import và dịch vụ đã gắn guide */
export function needsSupplier(s: { category: string; status: string; description?: string | null; resourceId?: string | null; selfBooked?: boolean }): boolean {
  if (s.selfBooked || s.category === "CANCELLATION" || s.resourceId || isImportCostLine(s)) return false;
  return (SUPPLIER_REQUIRED_STATUSES as readonly string[]).includes(s.status);
}
