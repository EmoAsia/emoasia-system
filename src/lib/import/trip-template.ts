/**
 * Import / xuất request · follow-up · booking · tiền khách · chi phí theo mẫu chuẩn .xlsx (docs/IMPORT.md).
 * Phần thuần: định nghĩa mẫu, đọc các tab đã chuyển thành chữ, kiểm tra, so với dữ liệu hiện có và lập kế hoạch ghi.
 * Không đụng DB (writer ở trip-write.ts). Nguyên tắc: tạo mới hoặc sửa theo mã, KHÔNG xoá gì.
 */
import { CHANNELS } from "@/lib/domain/channel";
import { SALE_FIELDS, saleLock } from "../domain/booking-state";
import { LOST_CODES, LOST_LABEL } from "../domain/lost";
import { foldText } from "../domain/catalog-grid";
import { diffDays } from "../domain/dates";
import { findCustomer, otherPerson, phoneKey } from "../domain/customer";
import type { DocumentLink, Booking, Customer, FollowUp, Lead, OpsService, Payment } from "../domain/types";
import {
  BOOKING_STATUSES, FOLLOW_UP_CHANNELS, OPS_STATUSES, PAYMENT_KINDS, REQUEST_STATUSES, SERVICE_CATEGORIES, SERVICE_STATUSES,
} from "../domain/types";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import type { ExportCell, FieldChange, TabSummary, TemplateRow, TemplateSheet } from "./catalog-template";
import { codeEq, normalizeBookingNo } from "../domain/code";
import { codeKey, parseBoolStrict, parseDate, parseMoney, numText, plainText as text } from "./parse";
import type { ImportPlan } from "./plan";

// ---------------- Định nghĩa mẫu ----------------

export const TRIP_TABS = ["REQUESTS", "FOLLOW_UPS", "BOOKINGS", "PAYMENTS", "COSTS"] as const;
export type TripTab = (typeof TRIP_TABS)[number];
export const TRIP_TAB_LABEL: Record<TripTab, string> = {
  REQUESTS: "Request", FOLLOW_UPS: "Follow-up", BOOKINGS: "Booking", PAYMENTS: "Tiền khách", COSTS: "Chi phí",
};

/** Danh sách chọn cố định ở tab _REF */
export const TRIP_REF_LISTS = {
  request_status: REQUEST_STATUSES,
  lost_code: LOST_CODES,
  booking_status: BOOKING_STATUSES,
  ops_status: OPS_STATUSES,
  follow_up_channel: FOLLOW_UP_CHANNELS,
  payment_kind: PAYMENT_KINDS,
  currency: ["VND", "USD"],
  channel: CHANNELS,
  service_category: SERVICE_CATEGORIES,
  service_status: SERVICE_STATUSES,
  bool: ["TRUE", "FALSE"],
} as const;
/** Danh sách lấy từ dữ liệu hiện có (tài khoản, nguồn, phương thức, quỹ, NCC) */
export type TripDynList = "user_code" | "source" | "payment_method" | "account" | "supplier_code";

type Kind = "text" | "date" | "int" | "money" | "enum" | "user" | "bool" | "special";
export interface TripColumn {
  key: string;
  kind: Kind;
  /** Trường của entity (không có = cột đặc biệt, xử lý riêng) */
  field?: string;
  required?: boolean;
  /** Không để trống được trong DB: ô trống = giữ nguyên (khi sửa) / giá trị mặc định (khi tạo) */
  keep?: boolean;
  def?: unknown;
  list?: readonly string[];
  /** Danh sách chọn ở _REF */
  ref?: keyof typeof TRIP_REF_LISTS | TripDynList;
  /** Tài khoản phải có sẵn (không tạo tài khoản tạm) */
  strictUser?: boolean;
  help?: string;
}

const C = (key: string, kind: Kind, o: Omit<TripColumn, "key" | "kind"> = {}): TripColumn => ({ key, kind, ...o });
const E = (key: string, field: string, ref: keyof typeof TRIP_REF_LISTS, o: Omit<TripColumn, "key" | "kind" | "field" | "list" | "ref"> = {}) =>
  C(key, "enum", { field, ref, list: TRIP_REF_LISTS[ref], ...o });

export const TRIP_COLUMNS: Record<TripTab, TripColumn[]> = {
  REQUESTS: [
    C("request_id", "special", { help: "Mã request (8 ký tự đầu id, có sẵn khi xuất) — khoá để sửa. Trống = tạo mới / ghép theo code" }),
    C("code", "special", { required: true, help: "Code tour. Có request_id thì sửa được; trống = giữ nguyên" }),
    C("received_at", "date", { field: "receivedAt", required: true, keep: true }),
    C("sales_code", "user", { field: "salesId", ref: "user_code", help: "Mã sales hoặc email tài khoản. Mã chưa có → tạo tài khoản tạm đã khoá" }),
    C("customer_name", "text", { field: "customerName", required: true, keep: true }),
    C("phone", "text", { field: "phone" }),
    C("email", "text", { field: "email" }),
    C("nationality", "special", { help: "Lưu vào hồ sơ khách" }),
    C("source", "text", { field: "source", ref: "source" }),
    E("channel", "channel", "channel", { keep: true, def: "B2C", help: "Kênh bán: B2C / B2B / OTA. Trống = B2C (tạo) / giữ nguyên (sửa). Đối tác chọn trong app" }),
    C("ref_package", "text", { field: "refPackage" }),
    C("travel_start", "date", { field: "travelStart" }),
    C("travel_date_text", "text", { field: "travelDateText", help: "Thời gian đi ghi tự do khi chưa có ngày cụ thể" }),
    C("pax", "int", { field: "pax", help: "Khách nói một khoảng (4–6 người): ghi số ít nhất, số nhiều nhất ở pax_max" }),
    C("pax_max", "int", { field: "paxMax" }),
    C("days", "int", { field: "days" }),
    C("star", "text", { field: "star" }),
    C("customer_type", "text", { field: "customerType" }),
    C("customer_notes", "text", { field: "customerNotes" }),
    E("status", "status", "request_status", { keep: true, def: "NEW", help: "Trống = NEW (tạo) / giữ nguyên (sửa)" }),
    E("lost_code", "lostCode", "lost_code", { help: `Lý do khi status = LOST: ${LOST_CODES.map((c) => `${c} = ${LOST_LABEL[c]}`).join(", ")}` }),
    C("lost_reason", "text", { field: "lostReason", help: "Ghi chú thêm cho lost_code" }),
    C("priority", "bool", { field: "priority", ref: "bool", keep: true, def: false, help: "TRUE = khách ưu tiên (sao)" }),
    C("quote_sent_at", "date", { field: "quoteSentAt" }),
    C("internal_note", "special", { help: "Thêm 1 ghi chú nội bộ (không sửa / xoá được); bỏ qua nếu request đã có ghi chú cùng nội dung" }),
  ],
  FOLLOW_UPS: [
    C("request_id", "special", { help: "Mã request (có sẵn khi xuất). Trống = tìm theo request_code" }),
    C("request_code", "special"),
    C("date", "date", { field: "date", required: true }),
    C("feedback", "text", { field: "feedback", keep: true, def: "", help: "Trống = đã liên hệ, khách chưa phản hồi" }),
    C("by_code", "user", { field: "byId", ref: "user_code", help: "Người follow-up (mã sales / email)" }),
    E("channel", "channel", "follow_up_channel"),
    C("no_reply", "bool", { field: "noReply", ref: "bool", keep: true, def: false }),
  ],
  BOOKINGS: [
    C("booking_no", "special", { help: "Số booking (EA26-0142, app tự cấp) — khoá để sửa. Trống = tạo mới / ghép theo code" }),
    C("code", "special", { required: true, help: "Code tour. Có booking_no thì sửa được; trống = giữ nguyên" }),
    C("request_id", "special", { help: "Gắn với request (1-1) theo mã request. Trống = theo request_code" }),
    C("request_code", "special", { help: "Gắn với request (1-1) theo code. Trống cả 2 = không đổi; đổi request đã gắn làm trong app" }),
    C("sales_code", "user", { field: "salesId", required: true, keep: true, ref: "user_code" }),
    C("support_sales_code", "user", { field: "supportSalesId", ref: "user_code" }),
    C("ops_code", "user", { field: "opsOwnerId", ref: "user_code", strictUser: true, help: "Điều hành phụ trách — tài khoản phải có sẵn" }),
    C("customer_name", "text", { field: "customerName", required: true, keep: true }),
    C("phone", "text", { field: "phone" }),
    C("email", "text", { field: "email" }),
    C("nationality", "text", { field: "nationality" }),
    E("channel", "channel", "channel", { keep: true, def: "B2C", help: "Kênh bán: B2C / B2B / OTA. Trống = B2C (tạo) / giữ nguyên (sửa). Đối tác chọn trong app" }),
    C("adults", "int", { field: "adults", required: true, keep: true }),
    C("children", "int", { field: "children", keep: true, def: 0, help: "Trẻ em theo mốc tuổi ở Thông số kinh doanh; lớn hơn ghi ở adults" }),
    C("infants", "int", { field: "infants", keep: true, def: 0, help: "Em bé (nhỏ hơn mốc trẻ em), không tính vào số khách" }),
    C("closed_at", "date", { field: "closedAt", required: true, keep: true, help: "Ngày chốt booking" }),
    C("start_date", "date", { field: "startDate", required: true, keep: true }),
    C("end_date", "date", { field: "endDate", required: true, keep: true }),
    E("status", "status", "booking_status", { keep: true, def: "ACTIVE", help: "ACTIVE = đang chạy, CANCELLED = booking cũ đã huỷ. Chỉ dùng khi tạo; booking có sẵn huỷ / khôi phục trong app" }),
    E("ops_status", "opsStatus", "ops_status", { keep: true, def: "NOT_SENT" }),
    E("currency", "currency", "currency", { keep: true, def: "VND", help: "Tiền tệ của 3 cột giá bán (USD / VND). Trống = VND (tạo) / giữ nguyên (sửa)" }),
    C("fx_rate", "money", { field: "fxRate", keep: true, help: "Tỷ giá VND / 1 USD khi currency = USD; trống = giữ nguyên / tỷ giá trong Thông số kinh doanh" }),
    C("land_tour_vn", "money", { field: "landTourVN", keep: true, def: 0, help: "Giá bán land tour VN (theo currency)" }),
    C("land_tour_intl", "money", { field: "landTourIntl", keep: true, def: 0 }),
    C("airfare", "money", { field: "airfare", keep: true, def: 0, help: "Giá bán vé máy bay (theo currency)" }),
    C("bkk_status", "text", { field: "bkkStatus" }),
    C("cut_off_date", "date", { field: "cutOffDate" }),
    C("note", "text", { field: "note" }),
    C("other_notes", "text", { field: "otherNotes" }),
    C("program_url", "special", { help: "Link chương trình — thêm vào tài liệu nếu chưa có" }),
    C("commission_profit", "special", { help: "Chốt hoa hồng theo số này (tour cũ): lợi nhuận, hoa hồng sales chính, sales hỗ trợ. Trống cả 3 = không chốt" }),
    C("commission_main", "special"),
    C("commission_support", "special"),
  ],
  PAYMENTS: [
    C("booking_no", "special", { help: "Số booking. Trống = tìm theo booking_code" }),
    C("booking_code", "special", { help: "Code tour. Khoản đã có (cùng booking, ngày, thu / hoàn, số tiền) giữ nguyên; sửa / huỷ làm trong app" }),
    C("date", "date", { required: true }),
    C("amount", "money", { required: true, help: "Số tiền theo currency, luôn dương (hoàn tiền: kind REFUND)" }),
    C("currency", "enum", { ref: "currency", list: TRIP_REF_LISTS.currency, help: "Trống = VND" }),
    C("fx_rate", "money", { help: "Tỷ giá khi USD; trống = tỷ giá trong Thông số kinh doanh" }),
    C("kind", "enum", { required: true, ref: "payment_kind", list: PAYMENT_KINDS }),
    C("method", "text", { ref: "payment_method" }),
    C("account", "text", { ref: "account", help: "Tên quỹ nhận tiền" }),
    C("note", "text"),
  ],
  COSTS: [
    C("booking_no", "special", { help: "Số booking. Trống = tìm theo booking_code" }),
    C("booking_code", "special"),
    C("line_id", "special", { help: "Mã dòng chi phí (có sẵn khi xuất). Trống = ghép theo mô tả, không thấy thì thêm mới" }),
    C("description", "text", { field: "description", required: true, keep: true }),
    E("category", "category", "service_category", { keep: true, def: "OTHER" }),
    C("supplier_code", "special", { ref: "supplier_code" }),
    C("date", "date", { field: "date" }),
    C("unit_price", "money", { field: "unitPrice", required: true, keep: true, help: "Đơn giá (VND)" }),
    C("quantity", "money", { field: "quantity", keep: true, def: 1 }),
    E("status", "status", "service_status", { keep: true, def: "BOOKED" }),
    C("note", "text", { field: "note" }),
  ],
};

/** Cột cho file .xlsx (kiểu ô + danh sách chọn) */
export const TRIP_XLSX_COLUMNS: Record<string, { key: string; required?: boolean; ref?: string; type?: "date" | "number"; help?: string }[]> = Object.fromEntries(
  TRIP_TABS.map((t) => [t, TRIP_COLUMNS[t].map((c) => ({
    key: c.key, required: c.required, ref: c.ref, help: c.help,
    type: c.kind === "date" ? ("date" as const) : c.kind === "int" || c.kind === "money" || c.key.startsWith("commission_") ? ("number" as const) : undefined,
  }))]),
);

export const TRIP_INTRO = [
  "Tên tab và tên cột cố định; dòng 1 là tiêu đề. Ngày: yyyy-mm-dd (hoặc dd/mm/yyyy). Số: không dấu phân cách. Đúng / sai: TRUE / FALSE.",
  "Thứ tự xử lý: REQUESTS → FOLLOW_UPS → BOOKINGS → PAYMENTS → COSTS. Tab bắt đầu bằng _ và tab này bị bỏ qua khi nhập. Có thể chỉ để lại các tab cần nhập.",
  "Sửa theo request_id / booking_no (có sẵn khi xuất); dòng không có thì ghép theo code — code tour sửa được khi có mã. Ô trống ở cột có trong file = xoá giá trị cũ (cột bắt buộc: giữ nguyên); cột không có trong file = giữ nguyên.",
  "Import không xoá gì: follow-up, tiền khách đã có giữ nguyên, chỉ thêm khoản mới. Muốn sửa / huỷ khoản tiền: làm trong app.",
];

// ---------------- Dữ liệu hiện có ----------------

export interface TripUser { id: string; name: string; email: string; salesCode?: string; active: boolean }
export interface TripExisting {
  users: TripUser[];
  customers: Customer[];
  requests: Lead[];
  followUps: FollowUp[];
  bookings: Booking[];
  /** Tiền khách còn hiệu lực (không gồm khoản đã huỷ) */
  payments: Payment[];
  /** Tiền khách sales đã ghi, chờ Kế toán xác nhận — chưa tính vào đã thu nhưng không được ghi trùng */
  pendingPayments?: Payment[];
  /** Số lần nhập đã có lúc đọc dữ liệu (chống 2 lần nhập chồng nhau) */
  batches?: number;
  services: OpsService[];
  suppliers: { id: string; code: string; name: string }[];
  accounts: { id: string; name: string; active: boolean }[];
  documents: DocumentLink[];
  /** Ghi chú nội bộ của request (để không ghi trùng) */
  notes: { requestId?: string; body: string }[];
  usdRate: number;
  requestSources: string[];
  paymentMethods: string[];
}

export function tripRefLists(ex: Pick<TripExisting, "users" | "requestSources" | "paymentMethods" | "accounts" | "suppliers">): [string, readonly string[]][] {
  const dyn: [TripDynList, string[]][] = [
    ["user_code", ex.users.filter((u) => u.active).map(userCode)],
    ["source", ex.requestSources],
    ["payment_method", ex.paymentMethods],
    ["account", ex.accounts.filter((a) => a.active).map((a) => a.name)],
    ["supplier_code", ex.suppliers.map((s) => s.code)],
  ];
  return [...dyn, ...(Object.entries(TRIP_REF_LISTS) as [string, readonly string[]][])];
}

// ---------------- Kế hoạch ----------------

export type TripBook = Partial<Record<TripTab, TemplateSheet>>;
export interface TripIssue { level: "error" | "warning"; tab: TripTab | "FILE"; row?: number; message: string }

type Vals = Record<string, unknown>;
/** Tài khoản chưa có: writer tạo tài khoản tạm (đã khoá) rồi thay bằng id */
export interface PlaceholderUser { $user: string }
export const isPlaceholder = (v: unknown): v is PlaceholderUser => !!v && typeof v === "object" && "$user" in v;

export interface TripPlan {
  tabs: Partial<Record<TripTab, TabSummary>>;
  issues: TripIssue[];
  /** Mã sales chưa có tài khoản → tạo tài khoản tạm đã khoá */
  placeholders: string[];
  /** id của request / booking đã có được tham chiếu (key = codeKey) */
  refs: { requests: Record<string, string>; bookings: Record<string, string> };
  ops: {
    /** Khách hàng mới (key nội bộ) */
    customers: { key: string; values: Vals }[];
    customerPatches: { id: string; values: Vals }[];
    requests: { key: string; code: string; id?: string; values: Vals; customer?: { id?: string; key?: string }; note?: string }[];
    followUps: { requestKey: string; values: Vals }[];
    bookings: { key: string; code: string; id?: string; values: Vals; linkRequestKey?: string; programUrl?: string }[];
    payments: { bookingKey: string; values: Vals }[];
    costs: { bookingKey: string; id?: string; values: Vals }[];
  };
}

const emptySummary = (): TabSummary => ({ create: 0, update: 0, unchanged: 0, deactivate: 0, changes: [] });
const pushChange = (s: TabSummary, ch: TabSummary["changes"][number]) => { if (s.changes.length < 50) s.changes.push(ch); };

export const userCode = (u: Pick<TripUser, "salesCode" | "email">) => u.salesCode || u.email;
const num = (v: unknown) => (v === undefined || v === null || v === "" ? "" : String(Math.round(Number(v) * 100) / 100));
/** So feedback / mô tả / ghi chú: không phân biệt hoa thường, kiểu xuống dòng */
const same = (a: unknown, b: unknown) => text(a).toLowerCase() === text(b).toLowerCase();
/** Tỷ giá USD dưới mức này chắc chắn là gõ sai (25.400 ở Excel tiếng Anh thành 25,4) */
const MIN_USD_RATE = 1000;
/** Mã trong file (id rút gọn) khớp bản ghi: đủ 8 ký tự hoặc đúng cả id — ngắn hơn dễ khớp bừa */
const refHits = (id: string, ref: string) => id.toLowerCase() === ref.toLowerCase() || (ref.length >= 8 && id.toLowerCase().startsWith(ref.toLowerCase()));
class Ctx {
  constructor(public issues: TripIssue[], public tab: TripTab, public row: number) {}
  err(m: string) { this.issues.push({ level: "error", tab: this.tab, row: this.row, message: m }); }
  warn(m: string) { this.issues.push({ level: "warning", tab: this.tab, row: this.row, message: m }); }
}

interface Users { byKey: Map<string, TripUser>; byId: Map<string, TripUser>; placeholders: Map<string, string> }

/** Ô trong file → chữ chuẩn (để so) + giá trị ghi DB. undefined = lỗi (đã báo) */
function readCell(col: TripColumn, raw: string, c: Ctx, users: Users): { s: string; v: unknown } | undefined {
  const t = text(raw);
  if (!t) return { s: "", v: null };
  switch (col.kind) {
    case "date": {
      const d = parseDate(t);
      if (!d) { c.err(`${col.key}: ngày không đọc được "${t}"`); return undefined; }
      return { s: d, v: d };
    }
    case "int":
    case "money": {
      const n = parseMoney(t);
      if (n === null) { c.err(`${col.key}: số không đọc được "${t}"`); return undefined; }
      if (n < 0) { c.err(`${col.key}: không nhận số âm "${t}"`); return undefined; }
      if (col.kind === "int" && !Number.isInteger(n)) { c.err(`${col.key}: phải là số nguyên "${t}"`); return undefined; }
      return { s: num(n), v: n };
    }
    case "enum": {
      const u = t.toUpperCase();
      if (!col.list!.includes(u)) { c.err(`${col.key} "${t}" không hợp lệ (${col.list!.join(" · ")})`); return undefined; }
      return { s: u, v: u };
    }
    case "bool": {
      const b = parseBoolStrict(t);
      if (b === null) { c.err(`${col.key} "${t}" phải là TRUE / FALSE`); return undefined; }
      return { s: b ? "TRUE" : "FALSE", v: b };
    }
    case "user": {
      const u = users.byKey.get(t.toLowerCase());
      if (u) return { s: userCode(u), v: u.id };
      if (col.strictUser) { c.err(`${col.key}: không có tài khoản "${t}"`); return undefined; }
      const k = t.toLowerCase();
      if (!users.placeholders.has(k)) users.placeholders.set(k, t);
      return { s: users.placeholders.get(k)!, v: { $user: users.placeholders.get(k)! } satisfies PlaceholderUser };
    }
    default:
      return { s: t, v: t };
  }
}

/** Giá trị đang có → chữ chuẩn (cùng cách với readCell) */
function existingCell(col: TripColumn, v: unknown, users: Users): string {
  switch (col.kind) {
    case "int":
    case "money":
      return num(v);
    case "bool":
      return v === undefined || v === null ? "" : v ? "TRUE" : "FALSE";
    case "user": {
      const u = typeof v === "string" ? users.byId.get(v) : undefined;
      return u ? userCode(u) : "";
    }
    default:
      return text(v);
  }
}

/** Tab tham chiếu request / booking: cần ít nhất 1 trong 2 cột */
const EITHER: Partial<Record<TripTab, string[]>> = { FOLLOW_UPS: ["request_id", "request_code"], PAYMENTS: ["booking_no", "booking_code"], COSTS: ["booking_no", "booking_code"] };
const cellOf = (r: TemplateRow, present: Set<string>, key: string) => (present.has(key) ? (r[key] ?? "").trim() : "");

/** Rút gọn id cho file: 8 ký tự đầu, dài thêm nếu trùng */
export function shortIds(ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of ids) {
    let n = 8;
    while (n < id.length && ids.some((x) => x !== id && x.toLowerCase().startsWith(id.slice(0, n).toLowerCase()))) n++;
    out.set(id, id.slice(0, n));
  }
  return out;
}

const headerRequired = (tab: TripTab, c: TripColumn) => c.kind === "special" || tab === "FOLLOW_UPS" || tab === "PAYMENTS";

function checkHeaders(book: TripBook, issues: TripIssue[]) {
  for (const tab of TRIP_TABS) {
    const sh = book[tab];
    if (!sh) continue;
    const known = new Set(TRIP_COLUMNS[tab].map((c) => c.key));
    // Cột phải có trong tiêu đề: cột khoá (+ cột của dòng chỉ-thêm). Cột bắt buộc khác chỉ cần khi tạo mới (báo ở từng dòng)
    const missing = TRIP_COLUMNS[tab].filter((c) => c.required && headerRequired(tab, c) && !sh.headers.includes(c.key)).map((c) => c.key);
    if (missing.length) issues.push({ level: "error", tab, message: `Thiếu cột bắt buộc: ${missing.join(", ")}` });
    const pair = EITHER[tab];
    if (pair && !pair.some((h) => sh.headers.includes(h))) issues.push({ level: "error", tab, message: `Thiếu cột ${pair.join(" hoặc ")}` });
    const extra = sh.headers.filter((h) => h && !known.has(h));
    if (extra.length) issues.push({ level: "warning", tab, message: `Cột lạ (bỏ qua): ${extra.join(", ")}` });
  }
}

/**
 * Đọc các cột có trường (field) của một dòng: trả về giá trị đã đọc theo cột, lỗi → null.
 * `prev`: bản ghi đang có (sửa) — cột keep để trống thì bỏ qua.
 */
function readFields(tab: TripTab, r: TemplateRow, c: Ctx, users: Users, present: Set<string>, creating: boolean) {
  const vals: Vals = {};
  const strs: Record<string, string> = {};
  let ok = true;
  for (const col of TRIP_COLUMNS[tab]) {
    if (!col.field || !present.has(col.key)) continue;
    const cell = readCell(col, r[col.key] ?? "", c, users);
    if (!cell) { ok = false; continue; }
    if (cell.s === "" && col.keep) {
      if (creating) {
        if (col.required) { c.err(`Thiếu ${col.key}`); ok = false; }
        else if (col.def !== undefined) { vals[col.field] = col.def; strs[col.key] = String(col.def); }
      }
      continue;
    }
    vals[col.field] = cell.v;
    strs[col.key] = cell.s;
  }
  if (creating) {
    for (const col of TRIP_COLUMNS[tab]) {
      if (!col.field || present.has(col.key)) continue;
      if (col.required) { c.err(`Thiếu cột ${col.key}`); ok = false; }
      else if (col.def !== undefined) vals[col.field] = col.def;
    }
  }
  return ok ? { vals, strs } : null;
}

/** So cột có trong file với bản ghi đang có → chỉ giữ trường đổi */
function diffFields(tab: TripTab, prev: Record<string, unknown>, read: { vals: Vals; strs: Record<string, string> }, users: Users) {
  const values: Vals = {};
  const fields: FieldChange[] = [];
  for (const col of TRIP_COLUMNS[tab]) {
    if (!col.field || !(col.field in read.vals)) continue;
    const from = existingCell(col, prev[col.field], users);
    const to = read.strs[col.key] ?? "";
    if (from !== to) {
      values[col.field] = read.vals[col.field];
      fields.push({ field: col.key, from, to });
    }
  }
  return { values, fields };
}

const groupBy = <T,>(xs: T[], key: (x: T) => string | undefined) => {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (k) m.set(k, [...(m.get(k) ?? []), x]);
  }
  return m;
};

export function planTripImport(book: TripBook, ex: TripExisting, today: string): TripPlan {
  const issues: TripIssue[] = [];
  checkHeaders(book, issues);
  const users: Users = {
    byKey: new Map(),
    byId: new Map(ex.users.map((u) => [u.id, u])),
    placeholders: new Map(),
  };
  for (const u of ex.users) {
    users.byKey.set(u.email.toLowerCase(), u);
    if (u.salesCode) users.byKey.set(u.salesCode.toLowerCase(), u);
  }
  const tabs: TripPlan["tabs"] = {};
  const ops: TripPlan["ops"] = { customers: [], customerPatches: [], requests: [], followUps: [], bookings: [], payments: [], costs: [] };
  const sheet = (tab: TripTab) => {
    const sh = book[tab];
    if (!sh || issues.some((i) => i.tab === tab && i.level === "error" && !i.row)) return undefined;
    tabs[tab] = emptySummary();
    return { sh, present: new Set(sh.headers), sum: tabs[tab]! };
  };

  const customerById = new Map(ex.customers.map((c) => [c.id, c]));
  const reqByCode = groupBy(ex.requests, (r) => (r.code ? codeKey(r.code) : undefined));
  const bookingByCode = groupBy(ex.bookings, (b) => codeKey(b.code));
  const findBooking = (k: string): Booking | "AMBIGUOUS" | undefined => {
    const xs = bookingByCode.get(k) ?? [];
    const live = xs.filter((b) => b.status !== "CANCELLED");
    if (live.length === 1) return live[0];
    if (live.length > 1) return "AMBIGUOUS";
    return xs.length === 1 ? xs[0] : xs.length ? "AMBIGUOUS" : undefined;
  };
  /** Key nội bộ: bản ghi đã có = "r:<id>" / "b:<id>", tạo mới = "c:<codeKey>"; code trong file → key (code được đổi trong file vẫn tìm được) */
  const reqKnown = new Map<string, { id?: string; bookingId?: string }>();
  const bookingKnown = new Map<string, { id?: string; requestId?: string; status?: string }>();
  const reqAlias = new Map<string, string>();
  const bkAlias = new Map<string, string>();
  /**
   * Ghi code → key. Hai bản ghi đã có, không đổi code, vốn trùng code trong app (booking huỷ + đặt lại, request trùng code):
   * không phải lỗi của file → để trống, tham chiếu theo code thì tra như trong app. Trường hợp khác trùng → false.
   */
  const setAlias = (alias: Map<string, string>, ck: string, k: string, unchanged: boolean): boolean => {
    const cur = alias.get(ck);
    if (cur === undefined) { alias.set(ck, k); if (unchanged) asIs.add(k); return true; }
    if (cur === k) return true;
    if (!unchanged || (cur && !asIs.has(cur))) return false;
    asIs.add(k);
    alias.set(ck, "");
    return true;
  };
  const asIs = new Set<string>();
  const findRequestById = (ref: string): Lead | "AMBIGUOUS" | undefined => {
    const hits = ex.requests.filter((x) => refHits(x.id, ref));
    return hits.length === 1 ? hits[0] : hits.length ? "AMBIGUOUS" : undefined;
  };
  const bookingByNo = new Map(ex.bookings.map((b) => [b.bookingNo, b]));

  /* ---------- REQUESTS ---------- */
  const wonUnlinked: { k: string; row: number }[] = [];
  const newCustomers: { id: string; key: string; name: string; phone?: string; email?: string; phoneKey?: string }[] = [];
  /** Khách của request mới: ghép theo SĐT / email với khách đã có, rồi khách mới ở dòng trên, không thấy thì tạo */
  const customerRef = (c: Ctx, what: "request" | "booking", name: string, phoneRaw: unknown, emailRaw: unknown, nat?: string): { id?: string; key?: string } => {
    const phone = (phoneRaw as string | null) || undefined, email = (emailRaw as string | null) || undefined;
    const hit = findCustomer(ex.customers, { phone, email });
    if (hit) {
      if (otherPerson(name, hit.name)) c.warn(`Trùng SĐT / email với khách "${hit.name}" — ${what} sẽ gắn vào khách này; khác người thì sửa SĐT / email trong file`);
      if (nat && !hit.nationality) ops.customerPatches.push({ id: hit.id, values: { nationality: nat } });
      return { id: hit.id };
    }
    const nk = findCustomer(newCustomers, { phone, email });
    if (nk) {
      if (otherPerson(name, nk.name)) c.warn(`Trùng SĐT / email với khách "${nk.name}" ở dòng trên — hai dòng sẽ chung một khách`);
      return { key: nk.key };
    }
    const key = `c${newCustomers.length + 1}`;
    newCustomers.push({ id: key, key, name, phone, email, phoneKey: phoneKey(phone) });
    ops.customers.push({ key, values: { name, phone, email, phoneKey: phoneKey(phone), nationality: nat || undefined } });
    return { key };
  };
  const t1 = sheet("REQUESTS");
  if (t1) {
    const { sh, present, sum } = t1;
    for (const r of sh.rows) {
      const c = new Ctx(issues, "REQUESTS", Number(r.__row));
      const rid = cellOf(r, present, "request_id");
      let code = (r.code ?? "").trim();
      let prev: Lead | undefined;
      if (rid) {
        const hit = findRequestById(rid);
        if (hit === "AMBIGUOUS") { c.err(`request_id "${rid}" khớp nhiều request — điền dài hơn`); continue; }
        if (!hit) { c.err(`Không có request_id "${rid}" trong app — để trống để tạo mới`); continue; }
        prev = hit;
        if (!code) code = prev.code ?? "";
      } else {
        if (!code) { c.err("Thiếu code"); continue; }
        const found = reqByCode.get(codeKey(code)) ?? [];
        if (found.length > 1) { c.err(`Code "${code}" trùng ${found.length} request trong app — điền request_id`); continue; }
        prev = found[0];
      }
      const k = prev ? `r:${prev.id}` : `c:${codeKey(code)}`;
      if (reqKnown.has(k)) { c.err(prev ? "Request này đã có ở dòng khác trong file" : `Trùng code "${code}" trong file`); continue; }
      const ck = code ? codeKey(code) : "";
      if (ck && !setAlias(reqAlias, ck, k, !!prev && codeEq(code, prev.code))) { c.err(`Trùng code "${code}" trong file`); continue; }
      const read = readFields("REQUESTS", r, c, users, present, !prev);
      reqKnown.set(k, { id: prev?.id, bookingId: prev?.bookingId });
      const natRaw = present.has("nationality") ? (r.nationality ?? "").trim() : undefined;
      const note = present.has("internal_note") ? text(r.internal_note).slice(0, 5000) : "";
      if (!read) continue;
      if (read.vals.status === "WON" && !prev?.bookingId) wonUnlinked.push({ k, row: c.row });
      if (read.vals.status === "LOST" && !read.vals.lostCode && !prev?.lostCode) {
        if (present.has("lost_code") || present.has("lost_reason")) c.warn("LOST nhưng chưa có lost_code, tạm ghi OTHER");
        read.vals.lostCode = "OTHER"; read.strs.lost_code = "OTHER";
      }
      // pax_max chỉ có nghĩa khi lớn hơn pax (DB cũng chặn)
      const pax = (read.vals.pax ?? prev?.pax) as number | undefined;
      if (read.vals.paxMax && !(pax && Number(read.vals.paxMax) > pax)) { c.warn("pax_max không lớn hơn pax, bỏ qua"); read.vals.paxMax = null; read.strs.pax_max = ""; }
      else if (prev?.paxMax && !("paxMax" in read.vals) && !(pax && prev.paxMax > pax)) { read.vals.paxMax = null; read.strs.pax_max = ""; }
      const noteNew = note && !ex.notes.some((n) => n.requestId === prev?.id && text(n.body) === note) ? note : undefined;
      if (!prev) {
        const customer = customerRef(c, "request", String(read.vals.customerName), read.vals.phone, read.vals.email, natRaw);
        ops.requests.push({ key: k, code, values: { ...read.vals, code }, customer, note: noteNew });
        sum.create++;
        pushChange(sum, { row: c.row, key: code, kind: "create" });
        continue;
      }
      const { values, fields } = diffFields("REQUESTS", prev as unknown as Record<string, unknown>, read, users);
      if (code && !codeEq(code, prev.code)) {
        values.code = code;
        fields.push({ field: "code", from: prev.code ?? "", to: code });
        if (ex.requests.some((x) => x.id !== prev!.id && codeEq(x.code, code))) c.warn(`Code "${code}" trùng request khác trong app`);
      }
      const cus = prev.customerId ? customerById.get(prev.customerId) : undefined;
      if (natRaw !== undefined && cus && natRaw && natRaw !== text(cus.nationality ?? prev.nationality)) {
        ops.customerPatches.push({ id: cus.id, values: { nationality: natRaw } });
        fields.push({ field: "nationality", from: cus.nationality ?? "", to: natRaw });
      }
      if (noteNew) fields.push({ field: "internal_note", from: "", to: noteNew.slice(0, 80) });
      if (!fields.length) { sum.unchanged++; continue; }
      ops.requests.push({ key: k, code, id: prev.id, values, note: noteNew });
      sum.update++;
      pushChange(sum, { row: c.row, key: code, kind: "update", fields });
    }
  }
  /** Request theo mã request (id) hoặc code — code trong file trước, rồi đến app */
  const resolveRequest = (ref: string, byId: boolean): { k: string; id?: string; bookingId?: string } | "AMBIGUOUS" | undefined => {
    const known = (x: Lead) => {
      const k = `r:${x.id}`;
      if (!reqKnown.has(k)) reqKnown.set(k, { id: x.id, bookingId: x.bookingId });
      return { k, ...reqKnown.get(k)! };
    };
    if (byId) {
      const hit = findRequestById(ref);
      return hit === "AMBIGUOUS" || !hit ? hit : known(hit);
    }
    const alias = reqAlias.get(codeKey(ref));
    if (alias) return { k: alias, ...reqKnown.get(alias)! };
    const found = reqByCode.get(codeKey(ref)) ?? [];
    if (found.length === 1) return known(found[0]);
    return found.length > 1 ? "AMBIGUOUS" : undefined;
  };

  /* ---------- FOLLOW_UPS ---------- */
  const t2 = sheet("FOLLOW_UPS");
  if (t2) {
    const { sh, present, sum } = t2;
    const seen = new Map<string, number>();
    for (const r of sh.rows) {
      const c = new Ctx(issues, "FOLLOW_UPS", Number(r.__row));
      const byId = !!cellOf(r, present, "request_id");
      const rc = cellOf(r, present, "request_id") || cellOf(r, present, "request_code");
      if (!rc) { c.err("Thiếu request_id / request_code"); continue; }
      const req = resolveRequest(rc, byId);
      if (req === "AMBIGUOUS") { c.err(`"${rc}" khớp nhiều request trong app — điền request_id`); continue; }
      if (!req) { c.err(`Không có request "${rc}" (trong app hoặc tab REQUESTS)`); continue; }
      const read = readFields("FOLLOW_UPS", r, c, users, present, true);
      if (!read) continue;
      if (!read.vals.date) { c.err("Thiếu date"); continue; }
      read.vals.feedback ??= "";
      const key = `${req.k}|${read.vals.date}|${String(read.vals.feedback).trim().toLowerCase()}`;
      const dupInFile = seen.get(key) ?? 0;
      seen.set(key, dupInFile + 1);
      const existing = req.id ? ex.followUps.filter((f) => f.requestId === req.id && f.date === read.vals.date && same(f.feedback, read.vals.feedback)).length : 0;
      if (dupInFile < existing) { sum.unchanged++; continue; }
      ops.followUps.push({ requestKey: req.k, values: read.vals });
      sum.create++;
      pushChange(sum, { row: c.row, key: `${rc} · ${read.vals.date}`, kind: "create" });
    }
  }

  /* ---------- BOOKINGS ---------- */
  const t3 = sheet("BOOKINGS");
  const linkedRequests = new Map<string, string>(); // request key → booking code (trong file)
  if (t3) {
    const { sh, present, sum } = t3;
    const commCols = ["commission_profit", "commission_main", "commission_support"].filter((x) => present.has(x));
    for (const r of sh.rows) {
      const c = new Ctx(issues, "BOOKINGS", Number(r.__row));
      const noRaw = cellOf(r, present, "booking_no");
      let code = (r.code ?? "").trim();
      let prev: Booking | undefined;
      if (noRaw) {
        const no = normalizeBookingNo(noRaw);
        prev = no ? bookingByNo.get(no) : undefined;
        if (!prev) { c.err(`Không có booking_no "${noRaw}" trong app — để trống để tạo booking mới`); continue; }
        if (!code) code = prev.code;
      } else {
        if (!code) { c.err("Thiếu code"); continue; }
        const hit = findBooking(codeKey(code));
        if (hit === "AMBIGUOUS") { c.err(`Code "${code}" trùng nhiều booking trong app — điền booking_no`); continue; }
        prev = hit;
      }
      const k = prev ? `b:${prev.id}` : `c:${codeKey(code)}`;
      if (bookingKnown.has(k)) { c.err(prev ? `Booking ${prev.bookingNo} đã có ở dòng khác trong file` : `Trùng code "${code}" trong file`); continue; }
      const ck = codeKey(code);
      if (!setAlias(bkAlias, ck, k, !!prev && codeEq(code, prev.code))) { c.err(`Trùng code "${code}" trong file`); continue; }
      if ((!prev || !codeEq(prev.code, code)) && ex.bookings.some((x) => x.id !== prev?.id && x.status !== "CANCELLED" && codeEq(x.code, code))) {
        c.err(`Code "${code}" đã dùng cho booking khác trong app`); bookingKnown.set(k, { id: prev?.id }); continue;
      }
      const read = readFields("BOOKINGS", r, c, users, present, !prev);
      if (!read) { bookingKnown.set(k, { id: prev?.id }); continue; }
      // Đổi tiền tệ mà tỷ giá để nguyên 1 thì lấy tỷ giá mặc định ở dưới
      const usd = ((read.vals.currency as string | undefined) ?? prev?.currency) === "USD";
      const fx = read.vals.fxRate as number | undefined;
      if (usd && fx !== undefined && fx < MIN_USD_RATE && !(prev && prev.currency !== "USD" && fx === 1)) {
        c.err(`fx_rate ${fx} không hợp lệ (VND / 1 USD, vd 25400)`); bookingKnown.set(k, { id: prev?.id }); continue;
      }
      if (!usd) delete read.vals.fxRate; // VND: tỷ giá luôn là 1
      const start = (read.vals.startDate as string | undefined) ?? prev?.startDate;
      const end = (read.vals.endDate as string | undefined) ?? prev?.endDate;
      if (start && end && end < start) { c.err(`end_date ${end} trước start_date ${start}`); bookingKnown.set(k, { id: prev?.id }); continue; }
      const closed = (read.vals.closedAt as string | undefined) ?? prev?.closedAt;
      if (closed && end && closed > end) c.warn(`Ngày chốt ${closed} sau ngày về ${end} — có thể gõ nhầm năm`);
      const fields: FieldChange[] = [];
      let values: Vals = read.vals;
      if (prev) {
        const d = diffFields("BOOKINGS", prev as unknown as Record<string, unknown>, read, users);
        values = d.values;
        fields.push(...d.fields);
        if (!codeEq(code, prev.code)) {
          values.code = code;
          fields.push({ field: "code", from: prev.code, to: code });
          c.warn(`Đổi code ${prev.code} → ${code} (file cũ sẽ ghi đè code đã đổi trong app)`);
        }
        // Huỷ / khôi phục trong app còn xử lý dịch vụ với NCC, đề nghị thanh toán, phí huỷ — import chỉ đổi trạng thái là bỏ sót
        if (values.status) {
          delete values.status;
          fields.splice(fields.findIndex((x) => x.field === "status"), 1);
          c.warn(`Trạng thái giữ nguyên ${prev.status} — huỷ / khôi phục booking trong app`);
        }
        // Hoàn tất / mở lại tour trong app chụp số liệu, chốt hoa hồng — import chỉ đổi chữ thì số chụp còn nguyên mà tour thành đang điều
        if (values.opsStatus && prev.closeSnapshot) {
          delete values.opsStatus;
          fields.splice(fields.findIndex((x) => x.field === "ops_status"), 1);
          c.warn("Tour đã hoàn tất trong app: giữ nguyên tình trạng điều hành, mở lại tour ở Phiếu điều tour");
        }
        // Hoàn tất trong app: lợi nhuận, hoa hồng đã chốt theo số cũ (tour cũ nhập từ sheet không có bản chốt thì vẫn sửa được)
        const frozen = prev.closeSnapshot || prev.status === "CANCELLED" ? SALE_FIELDS.filter((f) => f in values) : [];
        if (frozen.length) {
          for (const f of frozen) delete values[f];
          const keys = TRIP_COLUMNS.BOOKINGS.filter((x) => (frozen as string[]).includes(x.field ?? "")).map((x) => x.key);
          fields.splice(0, fields.length, ...fields.filter((x) => !keys.includes(x.field)));
          c.warn(`${saleLock(prev) ?? "Tour đã chốt"}: giữ nguyên ngày, số khách, giá bán`);
        }
        if (values.startDate && ex.services.some((s) => s.bookingId === prev!.id && s.date)) c.warn(`Đổi ngày đến ${prev.startDate} → ${values.startDate}: ${values.endDate ? "dịch vụ, chương trình, phân công dời theo, dịch vụ đã đặt về Chưa đặt" : "dịch vụ giữ ngày cũ (chỉ đổi ngày đến)"}`);
      }
      // Tiền tệ giá bán (db/0150): VND → tỷ giá 1; USD chưa có tỷ giá → theo Thông số kinh doanh
      const cur = (values.currency as string | undefined) ?? prev?.currency ?? "VND";
      if (cur === "VND" && (!prev || Number(prev.fxRate ?? 1) !== 1)) values.fxRate = 1;
      if (cur === "USD" && values.fxRate === undefined && prev?.currency !== "USD") {
        values.fxRate = ex.usdRate;
        c.warn(`USD không có fx_rate — dùng tỷ giá ${ex.usdRate}`);
      }
      if (!present.has("currency") && prev?.currency === "USD" && ["landTourVN", "landTourIntl", "airfare"].some((f) => values[f] !== undefined)) {
        c.warn("Booking tính giá bằng USD — giá bán trong file được hiểu là USD (thêm cột currency nếu là VND)");
      }
      // Gắn request
      let linkRequestKey: string | undefined;
      const byId = !!cellOf(r, present, "request_id");
      const rc = cellOf(r, present, "request_id") || cellOf(r, present, "request_code");
      if (rc) {
        const req = resolveRequest(rc, byId);
        if (req === "AMBIGUOUS") { c.err(`Request "${rc}" khớp nhiều request trong app — điền request_id`); bookingKnown.set(k, { id: prev?.id }); continue; }
        if (!req) { c.err(`Không có request "${rc}" (trong app hoặc tab REQUESTS)`); bookingKnown.set(k, { id: prev?.id }); continue; }
        const already = prev && prev.requestId && req.id === prev.requestId;
        if (!already) {
          if (prev?.requestId) { c.err("Booking đang gắn request khác — đổi trong app"); bookingKnown.set(k, { id: prev.id }); continue; }
          if (req.bookingId && req.bookingId !== prev?.id) { c.err(`Request "${rc}" đã gắn booking khác`); bookingKnown.set(k, { id: prev?.id }); continue; }
          if (linkedRequests.has(req.k)) { c.err(`Request "${rc}" đã gắn với booking ${linkedRequests.get(req.k)} ở dòng khác`); bookingKnown.set(k, { id: prev?.id }); continue; }
          linkRequestKey = req.k;
          linkedRequests.set(req.k, code);
          if (prev) fields.push({ field: "request", from: "", to: rc });
        }
      }
      // Chốt hoa hồng (tour cũ)
      if (commCols.length) {
        const snap = prev?.commissionSnapshot;
        const kept: Record<string, number | undefined> = { commission_profit: snap?.profit, commission_main: snap?.mainAmount, commission_support: snap?.supportAmount };
        const cell = (x: string) => {
          if (!present.has(x)) return kept[x] ?? null; // cột không có trong file = giữ nguyên
          const raw = (r[x] ?? "").trim();
          if (!raw) return null;
          const n = parseMoney(raw);
          if (n === null) c.err(`${x}: số không đọc được "${raw}"`);
          return n;
        };
        const [p, m, s] = ["commission_profit", "commission_main", "commission_support"].map(cell);
        const blank = commCols.every((x) => !(r[x] ?? "").trim());
        const from = snap ? `${num(snap.profit)} / ${num(snap.mainAmount)} / ${num(snap.supportAmount)}` : "";
        if (blank) {
          if (snap && commCols.length === 3) {
            values.commissionSnapshot = null;
            fields.push({ field: "commission", from, to: "" });
            c.warn("Bỏ chốt hoa hồng của booking (3 ô hoa hồng trống)");
          }
        } else {
          const profit = p ?? 0, main = m ?? 0, sup = s ?? 0;
          const to = `${num(profit)} / ${num(main)} / ${num(sup)}`;
          if (to !== from) {
            values.commissionSnapshot = {
              finalizedAt: snap?.finalizedAt ?? end ?? today, profit, mainRate: profit ? main / profit : 0, mainAmount: main,
              supportRate: profit && sup ? sup / profit : 0, supportAmount: sup,
            };
            if (prev) fields.push({ field: "commission", from, to });
          }
        }
      }
      // Ngày gửi / xong điều hành
      const opsStatus = (values.opsStatus as string | undefined) ?? (prev ? undefined : "NOT_SENT");
      if (opsStatus === "IN_PROGRESS" || opsStatus === "COMPLETED") {
        if (!prev?.sentToOpsAt) values.sentToOpsAt = closed;
        if (opsStatus === "COMPLETED" && !prev?.opsCompletedAt) values.opsCompletedAt = end;
      }
      const url = present.has("program_url") ? (r.program_url ?? "").trim() : "";
      let programUrl: string | undefined;
      if (url) {
        if (!/^https?:\/\//i.test(url)) c.warn(`program_url không phải link (http…) — bỏ qua`);
        else if (!ex.documents.some((d) => d.bookingId === prev?.id && prev && d.url === url)) {
          programUrl = url;
          if (prev) fields.push({ field: "program_url", from: "", to: url });
        }
      }
      bookingKnown.set(k, { id: prev?.id, requestId: prev?.requestId, status: (values.status as string | undefined) ?? prev?.status });
      if (!prev) {
        // Booking không ghi request: tạo request gốc (như Tạo booking trực tiếp trong app) — khách, chat, follow-up đều nối qua request
        if (!linkRequestKey) {
          const v = values as { customerName: string; phone?: string; email?: string; nationality?: string; salesId?: unknown; startDate: string; endDate: string; closedAt: string; adults: number; children?: number };
          linkRequestKey = `h:${k}`;
          ops.requests.push({
            key: linkRequestKey, code,
            values: {
              code, customerName: v.customerName, phone: v.phone, email: v.email, salesId: v.salesId, status: "WON",
              receivedAt: v.closedAt, travelStart: v.startDate, days: diffDays(v.startDate, v.endDate) + 1, pax: v.adults + (v.children ?? 0),
            },
            customer: customerRef(c, "booking", v.customerName, v.phone, v.email, v.nationality),
          });
        }
        ops.bookings.push({ key: k, code, values: { ...values, code }, linkRequestKey, programUrl });
        sum.create++;
        pushChange(sum, { row: c.row, key: code, kind: "create" });
        continue;
      }
      if (!fields.length) { sum.unchanged++; continue; }
      ops.bookings.push({ key: k, code, id: prev.id, values, linkRequestKey, programUrl });
      sum.update++;
      pushChange(sum, { row: c.row, key: `${prev.bookingNo} · ${code}`, kind: "update", fields });
    }
  }
  for (const w of wonUnlinked) {
    if (!linkedRequests.has(w.k)) issues.push({ level: "warning", tab: "REQUESTS", row: w.row, message: "Trạng thái WON nhưng chưa gắn booking (cột request_code ở tab BOOKINGS)" });
  }
  /** Booking theo số booking hoặc code — code trong file trước, rồi đến app */
  const resolveBooking = (ref: string, byNo: boolean): { k: string; id?: string } | "AMBIGUOUS" | undefined => {
    const known = (b: Booking) => {
      const k = `b:${b.id}`;
      if (!bookingKnown.has(k)) bookingKnown.set(k, { id: b.id });
      return { k, id: b.id };
    };
    if (byNo) {
      const no = normalizeBookingNo(ref);
      const hit = no ? bookingByNo.get(no) : undefined;
      return hit ? known(hit) : undefined;
    }
    const alias = bkAlias.get(codeKey(ref));
    if (alias) return { k: alias, id: bookingKnown.get(alias)?.id };
    const b = findBooking(codeKey(ref));
    return b === "AMBIGUOUS" || !b ? b : known(b);
  };

  /* ---------- PAYMENTS ---------- */
  const t4 = sheet("PAYMENTS");
  if (t4) {
    const { sh, present, sum } = t4;
    const seen = new Map<string, number>();
    const accountByName = new Map(ex.accounts.map((a) => [a.name.trim().toLowerCase(), a]));
    const cols = Object.fromEntries(TRIP_COLUMNS.PAYMENTS.map((x) => [x.key, x]));
    for (const r of sh.rows) {
      const c = new Ctx(issues, "PAYMENTS", Number(r.__row));
      const byNo = !!cellOf(r, present, "booking_no");
      const bc = cellOf(r, present, "booking_no") || cellOf(r, present, "booking_code");
      if (!bc) { c.err("Thiếu booking_no / booking_code"); continue; }
      const b = resolveBooking(bc, byNo);
      if (b === "AMBIGUOUS") { c.err(`Code "${bc}" trùng nhiều booking trong app — điền booking_no`); continue; }
      if (!b) { c.err(`Không có booking "${bc}" (trong app hoặc tab BOOKINGS)`); continue; }
      const get = (x: string) => (present.has(x) ? readCell(cols[x], r[x] ?? "", c, users) : { s: "", v: null });
      const date = get("date"), amount = get("amount"), cur = get("currency"), fx = get("fx_rate"), kind = get("kind");
      if (!date || !amount || !cur || !fx || !kind) continue;
      if (!date.v) { c.err("Thiếu date"); continue; }
      if (!kind.v) { c.err("Thiếu kind"); continue; }
      const currency = (cur.v as "VND" | "USD" | null) ?? "VND";
      // Làm tròn như lúc lưu (VND: đồng, USD: 2 số lẻ) → nhập lại cùng file nhận ra khoản đã ghi
      const amt = Math.round(((amount.v as number | null) ?? 0) * (currency === "USD" ? 100 : 1)) / (currency === "USD" ? 100 : 1);
      if (!amt || amt <= 0) { c.err("amount phải lớn hơn 0 (hoàn tiền: kind REFUND)"); continue; }
      let rate = 1;
      if (currency === "USD") {
        rate = (fx.v as number | null) ?? ex.usdRate;
        if (!fx.v) c.warn(`USD không có fx_rate — dùng tỷ giá ${ex.usdRate}`);
        if (!(rate >= MIN_USD_RATE)) { c.err(`fx_rate ${rate} không hợp lệ (VND / 1 USD, vd 25400)`); continue; }
      }
      const accName = present.has("account") ? (r.account ?? "").trim() : "";
      const acc = accName ? accountByName.get(accName.toLowerCase()) : undefined;
      if (accName && !acc) { c.err(`Không có quỹ "${accName}"`); continue; }
      if (acc && !acc.active) c.warn(`Quỹ "${acc.name}" đang ngưng`);
      const refund = kind.v === "REFUND";
      const key = `${b.k}|${date.v}|${refund ? "OUT" : "IN"}|${currency}|${num(amt)}`;
      const dupInFile = seen.get(key) ?? 0;
      seen.set(key, dupInFile + 1);
      const count = (xs: Payment[]) => b.id
        ? xs.filter((p) => p.bookingId === b.id && p.date === date.v && (p.kind === "REFUND") === refund && (p.currency ?? "VND") === currency &&
            num(currency === "USD" ? p.originalAmount : Math.round(p.amount)) === num(amt)).length
        : 0;
      const confirmed = count(ex.payments);
      if (dupInFile < confirmed + count(ex.pendingPayments ?? [])) {
        if (dupInFile >= confirmed) c.warn("Khoản này sales đã ghi, đang chờ Kế toán xác nhận tiền về (Thu chi) — không ghi thêm");
        sum.unchanged++;
        continue;
      }
      const vnd = Math.round(amt * rate);
      ops.payments.push({
        bookingKey: b.k,
        values: {
          kind: refund ? "CUSTOMER_REFUND" : "CUSTOMER_IN", payKind: refund ? undefined : kind.v, date: date.v, amount: vnd, currency,
          originalAmount: currency === "USD" ? amt : undefined, fxRate: currency === "USD" ? rate : undefined,
          method: text(r.method) || undefined, accountId: acc?.id, note: text(r.note) || undefined,
        },
      });
      sum.create++;
      pushChange(sum, { row: c.row, key: `${bc} · ${date.v} · ${refund ? "-" : ""}${amt.toLocaleString("vi-VN")} ${currency}`, kind: "create" });
    }
  }

  /* ---------- COSTS ---------- */
  const t5 = sheet("COSTS");
  if (t5) {
    const { sh, present, sum } = t5;
    const supByCode = new Map(ex.suppliers.map((s) => [s.code.toUpperCase(), s]));
    const closedInApp = new Set(ex.bookings.filter((x) => x.closeSnapshot).map((x) => x.id));
    const usedIds = new Set<string>();
    const usedDesc = new Set<string>();
    for (const r of sh.rows) {
      const c = new Ctx(issues, "COSTS", Number(r.__row));
      const byNo = !!cellOf(r, present, "booking_no");
      const bc = cellOf(r, present, "booking_no") || cellOf(r, present, "booking_code");
      if (!bc) { c.err("Thiếu booking_no / booking_code"); continue; }
      const b = resolveBooking(bc, byNo);
      if (b === "AMBIGUOUS") { c.err(`Code "${bc}" trùng nhiều booking trong app — điền booking_no`); continue; }
      if (!b) { c.err(`Không có booking "${bc}" (trong app hoặc tab BOOKINGS)`); continue; }
      const mine = b.id ? ex.services.filter((s) => s.bookingId === b.id) : [];
      const lineId = present.has("line_id") ? (r.line_id ?? "").trim().toLowerCase() : "";
      const desc = text(r.description);
      let prev: OpsService | undefined;
      if (lineId) {
        const hits = mine.filter((s) => refHits(s.id, lineId));
        if (hits.length !== 1) { c.err(`line_id "${lineId}" không khớp dòng chi phí nào của booking ${bc}`); continue; }
        prev = hits[0];
      } else if (desc) {
        const hits = mine.filter((s) => same(s.description, desc));
        if (hits.length > 1) { c.err(`Booking ${bc} có ${hits.length} dòng chi phí "${desc}" — điền line_id`); continue; }
        prev = hits[0];
        const dk = `${b.k}|${desc.toLowerCase()}`;
        if (prev && usedDesc.has(dk)) { c.err(`Trùng mô tả "${desc}" trong file — điền line_id`); continue; }
        usedDesc.add(dk);
      }
      if (prev && usedIds.has(prev.id)) { c.err("Dòng chi phí này đã có ở dòng khác trong file"); continue; }
      if (prev) usedIds.add(prev.id);
      // Lãi tour, hoa hồng đã chốt theo chi phí lúc hoàn tất (tour cũ nhập từ sheet không có bản chốt thì vẫn sửa được)
      if (b.id && closedInApp.has(b.id)) { c.warn(`${bc}: tour đã hoàn tất, chi phí đã khoá — mở lại tour trước khi nhập`); sum.unchanged++; continue; }
      const read = readFields("COSTS", r, c, users, present, !prev);
      if (!read) continue;
      let supplier: Vals = {};
      let supField: FieldChange | undefined;
      if (present.has("supplier_code")) {
        const sc = (r.supplier_code ?? "").trim();
        const s = sc ? supByCode.get(sc.toUpperCase()) : undefined;
        if (sc && !s) { c.err(`Không có NCC "${sc}"`); continue; }
        const from = prev?.supplierId ? ex.suppliers.find((x) => x.id === prev!.supplierId)?.code ?? "" : "";
        if ((s?.code ?? "") !== from) {
          supplier = { supplierId: s?.id ?? null, supplierName: s?.name ?? null, ...(prev?.resourceId ? { resourceId: null } : {}) };
          supField = { field: "supplier_code", from, to: s?.code ?? "" };
        }
      }
      if (!prev) {
        ops.costs.push({ bookingKey: b.k, values: { ...read.vals, ...supplier } });
        sum.create++;
        pushChange(sum, { row: c.row, key: `${bc} · ${desc}`, kind: "create" });
        continue;
      }
      const d = diffFields("COSTS", prev as unknown as Record<string, unknown>, read, users);
      if (supField) d.fields.push(supField);
      if (!d.fields.length) { sum.unchanged++; continue; }
      ops.costs.push({ bookingKey: b.k, id: prev.id, values: { ...d.values, ...supplier } });
      sum.update++;
      pushChange(sum, { row: c.row, key: `${bc} · ${prev.description}`, kind: "update", fields: d.fields });
    }
  }

  const placeholders = [...users.placeholders.values()];
  for (const p of placeholders) {
    issues.push({ level: "warning", tab: "FILE", message: `Mã "${p}" chưa gắn tài khoản — sẽ tạo tài khoản tạm đã khoá. Nên tạo tài khoản thật với mã sales này trước khi nhập.` });
  }
  const refs: TripPlan["refs"] = { requests: {}, bookings: {} };
  for (const [k, v] of reqKnown) if (v.id) refs.requests[k] = v.id;
  for (const [k, v] of bookingKnown) if (v.id) refs.bookings[k] = v.id;
  return { tabs, issues, placeholders, refs, ops };
}

export const tripPlanHasErrors = (p: Pick<TripPlan, "issues">) => p.issues.some((i) => i.level === "error");

// ---------------- Xuất ----------------

export function exportTripRows(ex: TripExisting): Record<TripTab, Record<string, ExportCell>[]> {
  const users: Users = { byKey: new Map(), byId: new Map(ex.users.map((u) => [u.id, u])), placeholders: new Map() };
  const cell = (tab: TripTab, rec: Record<string, unknown>) => {
    const o: Record<string, ExportCell> = {};
    for (const col of TRIP_COLUMNS[tab]) {
      if (!col.field) continue;
      const v = rec[col.field];
      o[col.key] = col.kind === "int" || col.kind === "money" ? (v === undefined || v === null || v === "" ? null : Number(v)) : existingCell(col, v, users) || null;
    }
    return o;
  };
  const customers = new Map(ex.customers.map((c) => [c.id, c]));
  const reqCode = new Map(ex.requests.filter((r) => r.code).map((r) => [r.id, r.code!]));
  const reqId = shortIds(ex.requests.map((r) => r.id));
  const bookingCode = new Map(ex.bookings.map((b) => [b.id, b.code]));
  const bookingNo = new Map(ex.bookings.map((b) => [b.id, b.bookingNo]));
  const supplier = new Map(ex.suppliers.map((s) => [s.id, s.code]));
  const account = new Map(ex.accounts.map((a) => [a.id, a.name]));
  const requests = [...ex.requests].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  return {
    REQUESTS: requests.map((r) => ({
      request_id: reqId.get(r.id)!, code: r.code ?? null, ...cell("REQUESTS", r as unknown as Record<string, unknown>),
      nationality: (r.customerId ? customers.get(r.customerId)?.nationality : undefined) ?? r.nationality ?? null,
    })),
    FOLLOW_UPS: ex.followUps.filter((f) => reqId.has(f.requestId)).map((f) => ({ request_id: reqId.get(f.requestId)!, request_code: reqCode.get(f.requestId) ?? null, ...cell("FOLLOW_UPS", f as unknown as Record<string, unknown>) })),
    BOOKINGS: [...ex.bookings].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((b) => ({
      booking_no: b.bookingNo,
      code: b.code,
      request_id: b.requestId ? reqId.get(b.requestId) ?? null : null,
      request_code: b.requestId ? reqCode.get(b.requestId) ?? null : null,
      ...cell("BOOKINGS", b as unknown as Record<string, unknown>),
      program_url: ex.documents.find((d) => d.bookingId === b.id && d.kind === "PROGRAM")?.url ?? null,
      commission_profit: b.commissionSnapshot ? b.commissionSnapshot.profit : null,
      commission_main: b.commissionSnapshot ? b.commissionSnapshot.mainAmount : null,
      commission_support: b.commissionSnapshot ? b.commissionSnapshot.supportAmount : null,
    })),
    PAYMENTS: ex.payments.filter((p) => bookingCode.has(p.bookingId)).map((p) => ({
      booking_no: bookingNo.get(p.bookingId)!, booking_code: bookingCode.get(p.bookingId)!, date: p.date,
      amount: p.currency === "USD" && p.originalAmount ? Number(p.originalAmount) : Number(p.amount),
      currency: p.currency ?? "VND", fx_rate: p.currency === "USD" && p.fxRate ? Number(p.fxRate) : null, kind: p.kind,
      method: p.method ?? null, account: p.accountId ? account.get(p.accountId) ?? null : null, note: p.note ?? null,
    })),
    COSTS: ex.services.filter((s) => bookingCode.has(s.bookingId)).map((s) => ({
      booking_no: bookingNo.get(s.bookingId)!, booking_code: bookingCode.get(s.bookingId)!, line_id: s.id.slice(0, 8), ...cell("COSTS", s as unknown as Record<string, unknown>),
      supplier_code: s.supplierId ? supplier.get(s.supplierId) ?? null : null,
    })),
  };
}

// ---------------- Chuyển từ sheet cũ ----------------

/**
 * Kế hoạch đọc từ sheet cũ (plan.ts) → các dòng theo mẫu chuẩn. Người dùng tải file về xem / sửa rồi nhập như mọi file mẫu.
 * Trả về thêm cảnh báo chuyển đổi (dòng không chuyển được).
 */
export function legacyToTripRows(p: ImportPlan): { rows: Record<TripTab, Record<string, ExportCell>[]>; warnings: string[] } {
  const warnings: string[] = [];
  const reqCode = new Map<string, string>();
  const seenReq = new Set<string>();
  let noCode = 0;
  let dupReq = 0;
  const REQUESTS: Record<string, ExportCell>[] = [];
  for (const r of p.requests) {
    if (!r.code) { noCode++; continue; }
    const k = codeKey(r.code);
    if (seenReq.has(k)) { dupReq++; continue; }
    seenReq.add(k);
    reqCode.set(r.key, r.code);
    REQUESTS.push({
      code: r.code, received_at: r.receivedAt, sales_code: r.salesCode ?? null, customer_name: r.customerName, phone: r.phone ?? null, email: r.email ?? null,
      nationality: r.nationality ?? null, source: r.source ?? null, ref_package: r.refPackage ?? null, travel_start: r.travelStart ?? null,
      travel_date_text: r.travelDateText ?? null, pax: r.pax ?? null, pax_max: r.paxMax ?? null, days: r.days ?? null, star: r.star ?? null, customer_type: r.customerType ?? null,
      customer_notes: r.customerNotes ?? null, status: r.status, lost_code: r.lostCode ?? null, lost_reason: r.lostReason ?? null, quote_sent_at: r.quoteSentAt ?? null,
      internal_note: r.leadNotes?.trim() ? `Notes của Lead (Sheet): ${r.leadNotes.trim()}`.slice(0, 5000) : null,
    });
  }
  if (noCode) warnings.push(`${noCode} request không có code — không chuyển (mẫu chuẩn sửa theo code). Điền code trên sheet rồi chuyển lại nếu cần.`);
  if (dupReq) warnings.push(`${dupReq} request trùng code với dòng trước — chỉ lấy dòng đầu.`);

  const FOLLOW_UPS = p.followUps.filter((f) => reqCode.has(f.requestKey)).map((f) => ({
    request_code: reqCode.get(f.requestKey)!, date: f.date, feedback: f.feedback, by_code: f.salesCode ?? null,
  }));

  // Booking trùng code: giữ booking chưa huỷ (sheet cũ có thể có 1 dòng huỷ + 1 dòng đặt lại)
  const byCode = new Map<string, (typeof p.bookings)[number]>();
  let dupBk = 0;
  for (const b of p.bookings) {
    const k = codeKey(b.code);
    const cur = byCode.get(k);
    if (cur) dupBk++;
    if (!cur || (cur.status === "CANCELLED" && b.status !== "CANCELLED")) byCode.set(k, b);
  }
  if (dupBk) warnings.push(`${dupBk} booking trùng code — giữ dòng chưa huỷ.`);
  const bookings = [...byCode.values()];
  const BOOKINGS = bookings.map((b) => ({
    code: b.code, request_code: b.requestKey ? reqCode.get(b.requestKey) ?? null : null, sales_code: b.salesCode, support_sales_code: b.supportSalesCode ?? null,
    customer_name: b.customerName, phone: b.phone ?? null, email: b.email ?? null, nationality: b.nationality ?? null, adults: b.adults, children: 0,
    closed_at: b.closedAt, start_date: b.startDate, end_date: b.endDate, status: b.status, ops_status: b.opsStatus,
    land_tour_vn: b.landTourVN, land_tour_intl: b.landTourIntl, airfare: b.airfare, bkk_status: b.bkkStatus ?? null, cut_off_date: b.cutOffDate ?? null,
    note: b.note ?? null, other_notes: b.otherNotes ?? null, program_url: b.programUrl ?? null,
    commission_profit: b.commissionSnapshot ? b.commissionSnapshot.profit : null,
    commission_main: b.commissionSnapshot ? b.commissionSnapshot.mainAmount : null,
    commission_support: b.commissionSnapshot ? b.commissionSnapshot.supportAmount : null,
  }));
  const PAYMENTS = bookings.flatMap((b) => b.payments.filter((x) => x.amount !== 0).map((x) => ({
    booking_code: b.code, date: x.date, amount: Math.abs(x.amount), currency: "VND", fx_rate: null,
    kind: x.amount < 0 ? "REFUND" : x.kind, method: x.method ?? null, account: null, note: x.note ?? null,
  })));
  const COSTS = bookings.filter((b) => b.cost > 0).map((b) => ({
    booking_code: b.code, line_id: null, description: IMPORT_COST_DESCRIPTION, category: "OTHER", supplier_code: null, date: b.startDate,
    unit_price: b.cost, quantity: 1, status: "BOOKED", note: "Tổng chi phí theo Manage Bookings",
  }));
  return { rows: { REQUESTS, FOLLOW_UPS, BOOKINGS, PAYMENTS, COSTS }, warnings };
}

/** Dòng xuất → dòng đọc lại (để test vòng xuất → nhập, và để nhập thẳng bản chuyển đổi) */
export function rowsToBook(rows: Partial<Record<TripTab, Record<string, ExportCell>[]>>): TripBook {
  const book: TripBook = {};
  for (const tab of TRIP_TABS) {
    const rs = rows[tab];
    if (!rs) continue;
    book[tab] = {
      headers: TRIP_COLUMNS[tab].map((c) => c.key),
      rows: rs.map((r, i) => {
        const o = { __row: String(i + 2) } as TemplateRow;
        for (const c of TRIP_COLUMNS[tab]) o[c.key] = r[c.key] === null || r[c.key] === undefined ? "" : typeof r[c.key] === "number" ? numText(r[c.key] as number) : String(r[c.key]);
        return o;
      }),
    };
  }
  return book;
}
