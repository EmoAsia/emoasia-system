/**
 * Import / xuất request · follow-up · booking · tiền khách · chi phí theo mẫu chuẩn .xlsx (docs/IMPORT.md).
 * Phần thuần: định nghĩa mẫu, đọc các tab đã chuyển thành chữ, kiểm tra, so với dữ liệu hiện có và lập kế hoạch ghi.
 * Không đụng DB (writer ở trip-write.ts). Nguyên tắc: tạo mới hoặc sửa theo mã, KHÔNG xoá gì.
 */
import { findCustomer, phoneKey } from "../domain/customer";
import type { DocumentLink, Booking, Customer, FollowUp, Lead, OpsService, Payment } from "../domain/types";
import {
  BOOKING_STATUSES, FOLLOW_UP_CHANNELS, OPS_STATUSES, PAYMENT_KINDS, REQUEST_STATUSES, SERVICE_CATEGORIES, SERVICE_STATUSES,
} from "../domain/types";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import type { ExportCell, FieldChange, TabSummary, TemplateRow, TemplateSheet } from "./catalog-template";
import { codeKey, parseBool, parseDate, parseMoney } from "./parse";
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
  booking_status: BOOKING_STATUSES,
  ops_status: OPS_STATUSES,
  follow_up_channel: FOLLOW_UP_CHANNELS,
  payment_kind: PAYMENT_KINDS,
  currency: ["VND", "USD"],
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
    C("code", "special", { required: true, help: "Code request — khoá để sửa, không đổi sau khi tạo" }),
    C("received_at", "date", { field: "receivedAt", required: true, keep: true }),
    C("sales_code", "user", { field: "salesId", ref: "user_code", help: "Mã sales hoặc email tài khoản. Mã chưa có → tạo tài khoản tạm đã khoá" }),
    C("customer_name", "text", { field: "customerName", required: true, keep: true }),
    C("phone", "text", { field: "phone" }),
    C("email", "text", { field: "email" }),
    C("nationality", "special", { help: "Lưu vào hồ sơ khách" }),
    C("source", "text", { field: "source", ref: "source" }),
    C("ref_package", "text", { field: "refPackage" }),
    C("travel_start", "date", { field: "travelStart" }),
    C("travel_date_text", "text", { field: "travelDateText", help: "Ngày đi ghi tự do khi chưa có ngày cụ thể" }),
    C("pax", "int", { field: "pax" }),
    C("days", "int", { field: "days" }),
    C("star", "text", { field: "star" }),
    C("customer_type", "text", { field: "customerType" }),
    C("customer_notes", "text", { field: "customerNotes" }),
    E("status", "status", "request_status", { keep: true, def: "NEW", help: "Trống = NEW (tạo) / giữ nguyên (sửa)" }),
    C("lost_reason", "text", { field: "lostReason" }),
    C("quote_sent_at", "date", { field: "quoteSentAt" }),
    C("internal_note", "special", { help: "Thêm 1 ghi chú nội bộ (không sửa / xoá được); bỏ qua nếu request đã có ghi chú cùng nội dung" }),
  ],
  FOLLOW_UPS: [
    C("request_code", "special", { required: true }),
    C("date", "date", { field: "date", required: true }),
    C("feedback", "text", { field: "feedback", required: true }),
    C("by_code", "user", { field: "byId", ref: "user_code", help: "Người follow-up (mã sales / email)" }),
    E("channel", "channel", "follow_up_channel"),
    C("no_reply", "bool", { field: "noReply", ref: "bool", keep: true, def: false }),
  ],
  BOOKINGS: [
    C("code", "special", { required: true, help: "Code booking — khoá để sửa" }),
    C("request_code", "special", { help: "Gắn với request (1-1). Trống = không đổi; đổi request đã gắn làm trong app" }),
    C("sales_code", "user", { field: "salesId", required: true, keep: true, ref: "user_code" }),
    C("support_sales_code", "user", { field: "supportSalesId", ref: "user_code" }),
    C("ops_code", "user", { field: "opsOwnerId", ref: "user_code", strictUser: true, help: "Điều hành phụ trách — tài khoản phải có sẵn" }),
    C("customer_name", "text", { field: "customerName", required: true, keep: true }),
    C("phone", "text", { field: "phone" }),
    C("email", "text", { field: "email" }),
    C("nationality", "text", { field: "nationality" }),
    C("adults", "int", { field: "adults", required: true, keep: true }),
    C("children", "int", { field: "children", keep: true, def: 0 }),
    C("closed_at", "date", { field: "closedAt", required: true, keep: true, help: "Ngày chốt booking" }),
    C("start_date", "date", { field: "startDate", required: true, keep: true }),
    C("end_date", "date", { field: "endDate", required: true, keep: true }),
    E("status", "status", "booking_status", { keep: true, def: "RECEIVED", help: "Trống = RECEIVED (tạo) / giữ nguyên (sửa). CANCELLED = huỷ booking" }),
    E("ops_status", "opsStatus", "ops_status", { keep: true, def: "NOT_SENT" }),
    C("land_tour_vn", "money", { field: "landTourVN", keep: true, def: 0, help: "Giá bán land tour VN (VND)" }),
    C("land_tour_intl", "money", { field: "landTourIntl", keep: true, def: 0 }),
    C("airfare", "money", { field: "airfare", keep: true, def: 0, help: "Giá bán vé máy bay (VND)" }),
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
    C("booking_code", "special", { required: true, help: "Khoản đã có (cùng booking, ngày, thu / hoàn, số tiền) giữ nguyên; sửa / huỷ làm trong app" }),
    C("date", "date", { required: true }),
    C("amount", "money", { required: true, help: "Số tiền theo currency, luôn dương (hoàn tiền: kind REFUND)" }),
    C("currency", "enum", { ref: "currency", list: TRIP_REF_LISTS.currency, help: "Trống = VND" }),
    C("fx_rate", "money", { help: "Tỉ giá khi USD; trống = tỉ giá trong Thông số kinh doanh" }),
    C("kind", "enum", { required: true, ref: "payment_kind", list: PAYMENT_KINDS }),
    C("method", "text", { ref: "payment_method" }),
    C("account", "text", { ref: "account", help: "Tên quỹ nhận tiền" }),
    C("note", "text"),
  ],
  COSTS: [
    C("booking_code", "special", { required: true }),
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
  "Sửa theo code. Ô trống ở cột có trong file = xoá giá trị cũ (cột bắt buộc: giữ nguyên); cột không có trong file = giữ nguyên.",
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
const text = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());

class Ctx {
  constructor(public issues: TripIssue[], public tab: TripTab, public row: number) {}
  err(m: string) { this.issues.push({ level: "error", tab: this.tab, row: this.row, message: m }); }
  warn(m: string) { this.issues.push({ level: "warning", tab: this.tab, row: this.row, message: m }); }
}

interface Users { byKey: Map<string, TripUser>; byId: Map<string, TripUser>; placeholders: Map<string, string> }

/** Ô trong file → chữ chuẩn (để so) + giá trị ghi DB. undefined = lỗi (đã báo) */
function readCell(col: TripColumn, raw: string, c: Ctx, users: Users): { s: string; v: unknown } | undefined {
  const t = raw.trim();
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
      if (col.kind === "int" && !Number.isInteger(n)) { c.err(`${col.key}: phải là số nguyên "${t}"`); return undefined; }
      return { s: num(n), v: n };
    }
    case "enum": {
      const u = t.toUpperCase();
      if (!col.list!.includes(u)) { c.err(`${col.key} "${t}" không hợp lệ (${col.list!.join(" · ")})`); return undefined; }
      return { s: u, v: u };
    }
    case "bool":
      return { s: parseBool(t) ? "TRUE" : "FALSE", v: parseBool(t) };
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

const headerRequired = (tab: TripTab, c: TripColumn) => c.kind === "special" || tab === "FOLLOW_UPS" || tab === "PAYMENTS";

function checkHeaders(book: TripBook, issues: TripIssue[]) {
  for (const tab of TRIP_TABS) {
    const sh = book[tab];
    if (!sh) continue;
    const known = new Set(TRIP_COLUMNS[tab].map((c) => c.key));
    // Cột phải có trong tiêu đề: cột khoá (+ cột của dòng chỉ-thêm). Cột bắt buộc khác chỉ cần khi tạo mới (báo ở từng dòng)
    const missing = TRIP_COLUMNS[tab].filter((c) => c.required && headerRequired(tab, c) && !sh.headers.includes(c.key)).map((c) => c.key);
    if (missing.length) issues.push({ level: "error", tab, message: `Thiếu cột bắt buộc: ${missing.join(", ")}` });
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
  /** Request trong file / app: key nội bộ = codeKey */
  const reqKnown = new Map<string, { id?: string; bookingId?: string }>();
  const bookingKnown = new Map<string, { id?: string; requestId?: string; status?: string }>();

  /* ---------- REQUESTS ---------- */
  const wonUnlinked: { k: string; row: number }[] = [];
  const newCustomers: { id: string; key: string; name: string; phone?: string; email?: string; phoneKey?: string }[] = [];
  const t1 = sheet("REQUESTS");
  if (t1) {
    const { sh, present, sum } = t1;
    for (const r of sh.rows) {
      const c = new Ctx(issues, "REQUESTS", Number(r.__row));
      const code = (r.code ?? "").trim();
      if (!code) { c.err("Thiếu code"); continue; }
      const k = codeKey(code);
      if (reqKnown.has(k)) { c.err(`Trùng code "${code}" trong file`); continue; }
      const found = reqByCode.get(k) ?? [];
      if (found.length > 1) { c.err(`Code "${code}" trùng ${found.length} request trong app — sửa code trong app trước`); continue; }
      const prev = found[0];
      const read = readFields("REQUESTS", r, c, users, present, !prev);
      reqKnown.set(k, { id: prev?.id, bookingId: prev?.bookingId });
      const natRaw = present.has("nationality") ? (r.nationality ?? "").trim() : undefined;
      const note = present.has("internal_note") ? (r.internal_note ?? "").trim() : "";
      if (!read) continue;
      if (read.vals.status === "WON" && !prev?.bookingId) wonUnlinked.push({ k, row: c.row });
      if (read.vals.status === "LOST" && present.has("lost_reason") && !(r.lost_reason ?? "").trim()) c.warn("LOST nhưng chưa có lost_reason");
      const noteNew = note && !ex.notes.some((n) => n.requestId === prev?.id && n.body.trim() === note) ? note : undefined;
      if (!prev) {
        // Khách: ghép theo SĐT / email với khách đã có hoặc khách mới trong file
        const phone = read.vals.phone as string | undefined;
        const email = read.vals.email as string | undefined;
        const hit = findCustomer(ex.customers, { phone: phone ?? undefined, email: email ?? undefined });
        let customer: { id?: string; key?: string };
        if (hit) {
          customer = { id: hit.id };
          if (natRaw && !hit.nationality) ops.customerPatches.push({ id: hit.id, values: { nationality: natRaw } });
        } else {
          const nk = findCustomer(newCustomers, { phone: phone ?? undefined, email: email ?? undefined });
          if (nk) customer = { key: nk.key };
          else {
            const key = `c${newCustomers.length + 1}`;
            newCustomers.push({ id: key, key, name: String(read.vals.customerName), phone: phone ?? undefined, email: email ?? undefined, phoneKey: phoneKey(phone ?? undefined) });
            ops.customers.push({ key, values: { name: read.vals.customerName, phone: phone ?? undefined, email: email ?? undefined, phoneKey: phoneKey(phone ?? undefined), nationality: natRaw || undefined } });
            customer = { key };
          }
        }
        ops.requests.push({ key: k, code, values: { ...read.vals, code }, customer, note: noteNew });
        sum.create++;
        pushChange(sum, { row: c.row, key: code, kind: "create" });
        continue;
      }
      const { values, fields } = diffFields("REQUESTS", prev as unknown as Record<string, unknown>, read, users);
      const cus = prev.customerId ? customerById.get(prev.customerId) : undefined;
      if (natRaw !== undefined && cus && natRaw && natRaw !== (cus.nationality ?? "")) {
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
  const resolveRequest = (code: string) => {
    const k = codeKey(code);
    if (reqKnown.has(k)) return { k, ...reqKnown.get(k)! };
    const found = reqByCode.get(k) ?? [];
    if (found.length === 1) {
      reqKnown.set(k, { id: found[0].id, bookingId: found[0].bookingId });
      return { k, id: found[0].id, bookingId: found[0].bookingId };
    }
    return found.length > 1 ? "AMBIGUOUS" : undefined;
  };

  /* ---------- FOLLOW_UPS ---------- */
  const t2 = sheet("FOLLOW_UPS");
  if (t2) {
    const { sh, present, sum } = t2;
    const seen = new Map<string, number>();
    for (const r of sh.rows) {
      const c = new Ctx(issues, "FOLLOW_UPS", Number(r.__row));
      const rc = (r.request_code ?? "").trim();
      if (!rc) { c.err("Thiếu request_code"); continue; }
      const req = resolveRequest(rc);
      if (req === "AMBIGUOUS") { c.err(`Code "${rc}" trùng nhiều request trong app`); continue; }
      if (!req) { c.err(`Không có request "${rc}" (trong app hoặc tab REQUESTS)`); continue; }
      const read = readFields("FOLLOW_UPS", r, c, users, present, true);
      if (!read) continue;
      if (!read.vals.date || !read.vals.feedback) { if (!read.vals.date) c.err("Thiếu date"); if (!read.vals.feedback) c.err("Thiếu feedback"); continue; }
      const key = `${req.k}|${read.vals.date}|${String(read.vals.feedback).trim().toLowerCase()}`;
      const dupInFile = seen.get(key) ?? 0;
      seen.set(key, dupInFile + 1);
      const existing = req.id ? ex.followUps.filter((f) => f.requestId === req.id && f.date === read.vals.date && f.feedback.trim().toLowerCase() === String(read.vals.feedback).trim().toLowerCase()).length : 0;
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
      const code = (r.code ?? "").trim();
      if (!code) { c.err("Thiếu code"); continue; }
      const k = codeKey(code);
      if (ops.bookings.some((o) => o.key === k) || bookingKnown.has(k)) { c.err(`Trùng code "${code}" trong file`); continue; }
      const prev = findBooking(k);
      if (prev === "AMBIGUOUS") { c.err(`Code "${code}" trùng nhiều booking trong app — sửa trong app trước`); continue; }
      const read = readFields("BOOKINGS", r, c, users, present, !prev);
      if (!read) { bookingKnown.set(k, { id: prev?.id }); continue; }
      const start = (read.vals.startDate as string | undefined) ?? prev?.startDate;
      const end = (read.vals.endDate as string | undefined) ?? prev?.endDate;
      if (start && end && end < start) { c.err(`end_date ${end} trước start_date ${start}`); bookingKnown.set(k, { id: prev?.id }); continue; }
      const closed = (read.vals.closedAt as string | undefined) ?? prev?.closedAt;
      if (closed && end && closed > end) c.warn(`Ngày chốt ${closed} sau ngày kết thúc ${end} — có thể gõ nhầm năm`);
      const fields: FieldChange[] = [];
      let values: Vals = read.vals;
      if (prev) {
        const d = diffFields("BOOKINGS", prev as unknown as Record<string, unknown>, read, users);
        values = d.values;
        fields.push(...d.fields);
        if (values.status === "CANCELLED") c.warn("Booking sẽ chuyển sang Huỷ");
      }
      // Gắn request
      let linkRequestKey: string | undefined;
      const rc = present.has("request_code") ? (r.request_code ?? "").trim() : "";
      if (rc) {
        const req = resolveRequest(rc);
        if (req === "AMBIGUOUS") { c.err(`request_code "${rc}" trùng nhiều request trong app`); bookingKnown.set(k, { id: prev?.id }); continue; }
        if (!req) { c.err(`Không có request "${rc}" (trong app hoặc tab REQUESTS)`); bookingKnown.set(k, { id: prev?.id }); continue; }
        const already = prev && prev.requestId && req.id === prev.requestId;
        if (!already) {
          if (prev?.requestId) { c.err("Booking đang gắn request khác — đổi trong app"); bookingKnown.set(k, { id: prev.id }); continue; }
          if (req.bookingId && req.bookingId !== prev?.id) { c.err(`Request "${rc}" đã gắn booking khác`); bookingKnown.set(k, { id: prev?.id }); continue; }
          if (linkedRequests.has(req.k)) { c.err(`Request "${rc}" đã gắn với booking ${linkedRequests.get(req.k)} ở dòng khác`); bookingKnown.set(k, { id: prev?.id }); continue; }
          linkRequestKey = req.k;
          linkedRequests.set(req.k, code);
          if (prev) fields.push({ field: "request_code", from: "", to: rc });
        }
      }
      // Chốt hoa hồng (tour cũ)
      if (commCols.length) {
        const cell = (x: string) => {
          const raw = (r[x] ?? "").trim();
          if (!raw) return null;
          const n = parseMoney(raw);
          if (n === null) c.err(`${x}: số không đọc được "${raw}"`);
          return n;
        };
        const [p, m, s] = ["commission_profit", "commission_main", "commission_support"].map(cell);
        const snap = prev?.commissionSnapshot;
        const from = snap ? `${num(snap.profit)} / ${num(snap.mainAmount)} / ${num(snap.supportAmount)}` : "";
        if (p === null && m === null && s === null) {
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
        ops.bookings.push({ key: k, code, values: { ...values, code }, linkRequestKey, programUrl });
        sum.create++;
        pushChange(sum, { row: c.row, key: code, kind: "create" });
        continue;
      }
      if (!fields.length) { sum.unchanged++; continue; }
      ops.bookings.push({ key: k, code, id: prev.id, values, linkRequestKey, programUrl });
      sum.update++;
      pushChange(sum, { row: c.row, key: code, kind: "update", fields });
    }
  }
  for (const w of wonUnlinked) {
    if (!linkedRequests.has(w.k)) issues.push({ level: "warning", tab: "REQUESTS", row: w.row, message: "Trạng thái WON nhưng chưa gắn booking (cột request_code ở tab BOOKINGS)" });
  }
  const resolveBooking = (code: string): { k: string; id?: string } | "AMBIGUOUS" | undefined => {
    const k = codeKey(code);
    if (bookingKnown.has(k)) return { k, id: bookingKnown.get(k)!.id };
    const b = findBooking(k);
    if (b === "AMBIGUOUS" || !b) return b;
    bookingKnown.set(k, { id: b.id });
    return { k, id: b.id };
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
      const bc = (r.booking_code ?? "").trim();
      if (!bc) { c.err("Thiếu booking_code"); continue; }
      const b = resolveBooking(bc);
      if (b === "AMBIGUOUS") { c.err(`Code "${bc}" trùng nhiều booking trong app`); continue; }
      if (!b) { c.err(`Không có booking "${bc}" (trong app hoặc tab BOOKINGS)`); continue; }
      const get = (x: string) => (present.has(x) ? readCell(cols[x], r[x] ?? "", c, users) : { s: "", v: null });
      const date = get("date"), amount = get("amount"), cur = get("currency"), fx = get("fx_rate"), kind = get("kind");
      if (!date || !amount || !cur || !fx || !kind) continue;
      if (!date.v) { c.err("Thiếu date"); continue; }
      if (!kind.v) { c.err("Thiếu kind"); continue; }
      const amt = amount.v as number | null;
      if (!amt || amt <= 0) { c.err("amount phải lớn hơn 0 (hoàn tiền: kind REFUND)"); continue; }
      const currency = (cur.v as "VND" | "USD" | null) ?? "VND";
      let rate = 1;
      if (currency === "USD") {
        rate = (fx.v as number | null) ?? ex.usdRate;
        if (!fx.v) c.warn(`USD không có fx_rate — dùng tỉ giá ${ex.usdRate}`);
        if (!(rate > 0)) { c.err("fx_rate không hợp lệ"); continue; }
      }
      const accName = present.has("account") ? (r.account ?? "").trim() : "";
      const acc = accName ? accountByName.get(accName.toLowerCase()) : undefined;
      if (accName && !acc) { c.err(`Không có quỹ "${accName}"`); continue; }
      if (acc && !acc.active) c.warn(`Quỹ "${acc.name}" đang ngưng`);
      const refund = kind.v === "REFUND";
      const key = `${b.k}|${date.v}|${refund ? "OUT" : "IN"}|${currency}|${num(amt)}`;
      const dupInFile = seen.get(key) ?? 0;
      seen.set(key, dupInFile + 1);
      const existing = b.id
        ? ex.payments.filter((p) => p.bookingId === b.id && p.date === date.v && (p.kind === "REFUND") === refund && (p.currency ?? "VND") === currency &&
            num(currency === "USD" ? p.originalAmount : p.amount) === num(amt)).length
        : 0;
      if (dupInFile < existing) { sum.unchanged++; continue; }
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
    const usedIds = new Set<string>();
    const usedDesc = new Set<string>();
    for (const r of sh.rows) {
      const c = new Ctx(issues, "COSTS", Number(r.__row));
      const bc = (r.booking_code ?? "").trim();
      if (!bc) { c.err("Thiếu booking_code"); continue; }
      const b = resolveBooking(bc);
      if (b === "AMBIGUOUS") { c.err(`Code "${bc}" trùng nhiều booking trong app`); continue; }
      if (!b) { c.err(`Không có booking "${bc}" (trong app hoặc tab BOOKINGS)`); continue; }
      const mine = b.id ? ex.services.filter((s) => s.bookingId === b.id) : [];
      const lineId = present.has("line_id") ? (r.line_id ?? "").trim().toLowerCase() : "";
      const desc = (r.description ?? "").trim();
      let prev: OpsService | undefined;
      if (lineId) {
        const hits = mine.filter((s) => s.id.toLowerCase().startsWith(lineId));
        if (hits.length !== 1) { c.err(`line_id "${lineId}" không khớp dòng chi phí nào của booking ${bc}`); continue; }
        prev = hits[0];
      } else if (desc) {
        const hits = mine.filter((s) => s.description.trim().toLowerCase() === desc.toLowerCase());
        if (hits.length > 1) { c.err(`Booking ${bc} có ${hits.length} dòng chi phí "${desc}" — điền line_id`); continue; }
        prev = hits[0];
        const dk = `${b.k}|${desc.toLowerCase()}`;
        if (prev && usedDesc.has(dk)) { c.err(`Trùng mô tả "${desc}" trong file — điền line_id`); continue; }
        usedDesc.add(dk);
      }
      if (prev && usedIds.has(prev.id)) { c.err("Dòng chi phí này đã có ở dòng khác trong file"); continue; }
      if (prev) usedIds.add(prev.id);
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
          supplier = { supplierId: s?.id ?? null, supplierName: s?.name ?? null };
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
  const bookingCode = new Map(ex.bookings.map((b) => [b.id, b.code]));
  const supplier = new Map(ex.suppliers.map((s) => [s.id, s.code]));
  const account = new Map(ex.accounts.map((a) => [a.id, a.name]));
  const requests = ex.requests.filter((r) => r.code).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  return {
    REQUESTS: requests.map((r) => ({
      code: r.code!, ...cell("REQUESTS", r as unknown as Record<string, unknown>),
      nationality: (r.customerId ? customers.get(r.customerId)?.nationality : undefined) ?? r.nationality ?? null,
    })),
    FOLLOW_UPS: ex.followUps.filter((f) => reqCode.has(f.requestId)).map((f) => ({ request_code: reqCode.get(f.requestId)!, ...cell("FOLLOW_UPS", f as unknown as Record<string, unknown>) })),
    BOOKINGS: [...ex.bookings].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((b) => ({
      code: b.code,
      request_code: b.requestId ? reqCode.get(b.requestId) ?? null : null,
      ...cell("BOOKINGS", b as unknown as Record<string, unknown>),
      program_url: ex.documents.find((d) => d.bookingId === b.id && d.kind === "PROGRAM")?.url ?? null,
      commission_profit: b.commissionSnapshot ? b.commissionSnapshot.profit : null,
      commission_main: b.commissionSnapshot ? b.commissionSnapshot.mainAmount : null,
      commission_support: b.commissionSnapshot ? b.commissionSnapshot.supportAmount : null,
    })),
    PAYMENTS: ex.payments.filter((p) => bookingCode.has(p.bookingId)).map((p) => ({
      booking_code: bookingCode.get(p.bookingId)!, date: p.date,
      amount: p.currency === "USD" && p.originalAmount ? Number(p.originalAmount) : Number(p.amount),
      currency: p.currency ?? "VND", fx_rate: p.currency === "USD" && p.fxRate ? Number(p.fxRate) : null, kind: p.kind,
      method: p.method ?? null, account: p.accountId ? account.get(p.accountId) ?? null : null, note: p.note ?? null,
    })),
    COSTS: ex.services.filter((s) => bookingCode.has(s.bookingId)).map((s) => ({
      booking_code: bookingCode.get(s.bookingId)!, line_id: s.id.slice(0, 8), ...cell("COSTS", s as unknown as Record<string, unknown>),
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
      travel_date_text: r.travelDateText ?? null, pax: r.pax ?? null, days: r.days ?? null, star: r.star ?? null, customer_type: r.customerType ?? null,
      customer_notes: r.customerNotes ?? null, status: r.status, lost_reason: r.lostReason ?? null, quote_sent_at: r.quoteSentAt ?? null,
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
        for (const c of TRIP_COLUMNS[tab]) o[c.key] = r[c.key] === null || r[c.key] === undefined ? "" : String(r[c.key]);
        return o;
      }),
    };
  }
  return book;
}
