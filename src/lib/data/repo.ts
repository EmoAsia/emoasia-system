import { DEFAULT_USD_RATE } from "../domain/finance/types";
import "server-only";
import { cache } from "react";
import { bookingCommission, type BookingCommission } from "../domain/commission";
import { withCabinPax } from "../domain/cabin-price";
import { todayISO } from "../domain/dates";
import { bookingFinance, type BookingFinance } from "../domain/finance";
import { guideCover } from "../domain/finance/guide";
import { bookingExtras, toPayments, toSupplierPayments, waitingPayments } from "../domain/finance/txn";
import type { FinAccount, FinCategory, FinTxn } from "../domain/finance/types";
import type {
  Booking, Customer, DocumentLink, FollowUp, ID, InternalNote, KpiTier, Lead, OpsLog, OpsService, Settings, Traveller, User,
} from "../domain/types";
import type { MessageLog, MessageTemplate } from "../domain/message";
import type { Product, ProductPrice, Supplier, SupplierProduct } from "../domain/catalog";
import type { Quote, QuoteDay, QuoteLine } from "../domain/quote";
import type { ContentBlock, QuoteBlock } from "../domain/program";
import type { SupplierRequest } from "../domain/ops";
import type { Flight } from "../domain/flights";
import type { Assignment, Resource } from "../domain/resources";
import type { CustomerInvoice } from "../domain/invoice";
import { groupProducts, type ProductGroup } from "../domain/quote-auto";
import { fromRow, insertRow, type Table } from "./rows";
import type { DB } from "./seed";
import { sql } from "./sql";
import { cachedTable, freezeInDev, rowsOf, tableVersions } from "./core-cache";

export type { DB };
/** Danh mục (dịch vụ, giá, NCC cung cấp) — lớn, chỉ nạp ở màn cần (`catalogData` / `dbWithCatalog`) */
export type CatalogData = Pick<DB, "products" | "productPrices" | "supplierProducts">;
/** Nội dung báo giá (ngày, dịch vụ, đoạn chương trình) — đổi mỗi lần tự lưu, chỉ nạp theo bản cần xem (`quoteParts`) */
export type QuoteParts = Pick<DB, "quoteDays" | "quoteLines" | "quoteBlocks">;
/** Dữ liệu vận hành nạp ở mọi màn (không gồm danh mục, nội dung báo giá) */
export type CoreDB = Omit<DB, keyof CatalogData | keyof QuoteParts>;
/** Dữ liệu vận hành + danh mục */
export type CatalogDB = CoreDB & CatalogData;

const utc = (cols: string[]) => cols.map((c) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`).join(", ");

/** Câu đọc từng bảng vận hành. Thêm bảng ở đây thì thêm trigger `<bảng>_data_change` (xem db/0165), thiếu là dữ liệu bị cũ (tests/core-cache-db.test.ts) */
export const CORE_TABLES = {
  // Không bao giờ nạp password_hash vào bộ nhớ chung (tránh lọt sang client component)
  app_user: () => `SELECT ${USER_COLS} FROM app.app_user ORDER BY created_at`,
  request: () => "SELECT * FROM app.request ORDER BY received_at DESC, created_at DESC",
  follow_up: () => `SELECT *, ${utc(["created_at"])} FROM app.follow_up f ORDER BY f.date, f.created_at`,
  document_link: () => "SELECT * FROM app.document_link ORDER BY created_at",
  booking: () => `SELECT *, ${utc(["final_confirmation_at", "settled_at"])} FROM app.booking ORDER BY start_date`,
  fin_txn: () => `SELECT *, ${utc(["created_at", "updated_at", "voided_at", "confirmed_at", "flagged_at"])} FROM app.fin_txn t ORDER BY t.date, t.created_at`,
  traveller: () => "SELECT * FROM app.traveller",
  booking_flight: () => `SELECT *, ${utc(["created_at"])} FROM app.booking_flight ORDER BY dep_date, dep_time`,
  ops_service: () => `SELECT *, ${utc(["requested_at", "confirmed_at", "reconfirmed_at"])} FROM app.ops_service ORDER BY date NULLS LAST`,
  fin_account: () => "SELECT * FROM app.fin_account ORDER BY sort, name",
  ops_log: () => `SELECT *, ${utc(["created_at"])} FROM app.ops_log ORDER BY date, app.ops_log.created_at`,
  kpi_tier: () => "SELECT * FROM app.kpi_tier ORDER BY min_revenue",
  setting: () => "SELECT value FROM app.setting WHERE id = 1",
  internal_note: () => `SELECT id, request_id, booking_id, author_id, body, ${utc(["created_at"])} FROM app.internal_note ORDER BY app.internal_note.created_at`,
  customer: () => "SELECT * FROM app.customer ORDER BY name",
  message_template: () => "SELECT * FROM app.message_template ORDER BY sort, name",
  message_log: () => `SELECT id, request_id, booking_id, user_id, template_id, channel, body, email_status, email_to, ${utc(["created_at"])} FROM app.message_log ORDER BY app.message_log.created_at`,
  supplier: () => "SELECT * FROM app.supplier ORDER BY name",
  quote: () => `SELECT *, ${utc(["created_at", "updated_at", "sent_at", "first_viewed_at", "last_viewed_at", "customer_confirmed_at", "dates_changed_at"])} FROM app.quote ORDER BY request_id, revision`,
  content_block: () => "SELECT * FROM app.content_block ORDER BY kind, sort, title",
  supplier_request: () => `SELECT id, booking_id, supplier_id, supplier_name, token, channel, message, created_by_id, ${utc(["created_at", "viewed_at", "responded_at"])} FROM app.supplier_request ORDER BY app.supplier_request.created_at`,
  resource: () => "SELECT * FROM app.resource ORDER BY kind, name",
  resource_assignment: () => "SELECT * FROM app.resource_assignment ORDER BY date_from",
  customer_invoice: () => `SELECT *, ${utc(["sent_at", "first_viewed_at", "last_viewed_at", "created_at", "updated_at"])} FROM app.customer_invoice ORDER BY app.customer_invoice.created_at`,
  fin_category: () => "SELECT * FROM app.fin_category ORDER BY sort, name",
} satisfies Partial<Record<Table | "setting", () => string>>;

const assembled = new WeakMap<object, { key: string; data: CoreDB }>();

/**
 * Đọc dữ liệu vận hành (quy mô vài nghìn dòng). Từng bảng giữ trong bộ nhớ server, chỉ đọc lại bảng vừa có người ghi (`core-cache.ts`);
 * dữ liệu dùng chung giữa các request nên **không sửa trực tiếp** mảng / đối tượng (local và test đóng băng để lộ lỗi).
 * Không gồm danh mục (hàng chục nghìn dòng giá): màn cần thì gọi `catalogData()` / `dbWithCatalog()`.
 */
export const db = cache(async (): Promise<CoreDB> => {
  const s = await sql();
  const g = globalThis as unknown as { __emoSeeded?: Promise<unknown> };
  if (process.env.DEMO_SEED === "1") {
    g.__emoSeeded ??= import("./seed-db").then(({ seedDatabase }) => seedDatabase(s));
    await g.__emoSeeded;
  }
  const versions = await tableVersions(s.query);
  const today = todayISO();
  const key = versions && `${today}|${Object.keys(CORE_TABLES).map((t) => versions.get(t) ?? "0").join("|")}`;
  const hit = assembled.get(s);
  if (key && hit?.key === key) return hit.data;
  const all = <T,>(table: keyof typeof CORE_TABLES) => cachedTable(s, versions, table, async () => (await s.query(CORE_TABLES[table]())).map((r) => fromRow<T>(r)));
  const [users, requests, followUps, documents, bookings, finTxns, travellers, flights, services, finAccounts, opsLogs, kpiTiers, settingRows, internalNotes, customers, messageTemplates, messageLogs, suppliers, quotes, contentBlocks, supplierRequests, resources, assignments, customerInvoices, finCategories] =
    await Promise.all([
      all<User>("app_user"), all<Lead>("request"), all<FollowUp>("follow_up"), all<DocumentLink>("document_link"), all<Booking>("booking"), all<FinTxn>("fin_txn"),
      all<Traveller>("traveller"), all<Flight>("booking_flight"), all<OpsService>("ops_service"), all<FinAccount>("fin_account"), all<OpsLog>("ops_log"), all<KpiTier>("kpi_tier"),
      all<{ value: Settings }>("setting"), all<InternalNote>("internal_note"), all<Customer>("customer"), all<MessageTemplate>("message_template"), all<MessageLog>("message_log"),
      all<Supplier>("supplier"), all<Quote>("quote"), all<ContentBlock>("content_block"),
      all<SupplierRequest>("supplier_request"), all<Resource>("resource"), all<Assignment>("resource_assignment"), all<CustomerInvoice>("customer_invoice"), all<FinCategory>("fin_category"),
    ]);
  const freeze = freezeInDev(s);
  // Tiền khách / trả NCC đọc từ bảng giao dịch chung fin_txn (module Tài chính)
  const payments = freeze(toPayments(finTxns));
  const supplierPayments = freeze(toSupplierPayments(finTxns));
  const out: CoreDB = {
    users, requests, followUps, documents, bookings, payments, travellers, flights, services, supplierPayments, opsLogs, kpiTiers, internalNotes, customers, messageTemplates, messageLogs, suppliers, quotes, contentBlocks, supplierRequests, resources, assignments,
    customerInvoices, finTxns, finAccounts, finCategories,
    settings: settingRows[0]?.value ?? DEFAULT_SETTINGS,
  };
  if (key) assembled.set(s, { key, data: out });
  return out;
});

const partsOf = cache(async (key: string): Promise<QuoteParts> => {
  const { query } = await sql(), ids = key.split(",");
  const all = async <T,>(table: string, order: string) => (await query(`SELECT * FROM app.${table} WHERE quote_id = ANY($1::uuid[]) ORDER BY quote_id, ${order}`, [ids])).map((r) => fromRow<T>(r));
  const [quoteDays, quoteLines, quoteBlocks] = await Promise.all([
    all<QuoteDay>("quote_day", "day_no"), all<QuoteLine>("quote_line", "day_no NULLS LAST, sort"), all<QuoteBlock>("quote_block", "kind, sort"),
  ]);
  return { quoteDays, quoteLines, quoteBlocks };
});

/** Nội dung của các báo giá này (id trống bỏ qua). Không nằm trong `db()`: có người đang soạn là đổi liên tục, cả app phải đọc lại ba bảng nặng nhất */
export async function quoteParts(ids: (ID | null | undefined)[]): Promise<QuoteParts> {
  const xs = [...new Set(ids.filter((x): x is ID => isUuid(x ?? undefined)))].sort();
  return xs.length ? partsOf(xs.join(",")) : { quoteDays: [], quoteLines: [], quoteBlocks: [] };
}

/** `d` kèm nội dung của các báo giá `ids` */
export const withQuotes = async <D extends CoreDB>(d: D, ids: (ID | null | undefined)[]): Promise<D & QuoteParts> => ({ ...d, ...(await quoteParts(ids)) });

// Không bao giờ nạp password_hash (tránh lọt sang client component)
const USER_COLS = `id, email, name, nickname, role, sales_code, code_tag, rate_solo, rate_pair_main, rate_pair_sub, rate_history, kpi_target, whatsapp, login_methods, teams,
  active, must_change_password, (password_hash IS NOT NULL) AS has_password, to_char(last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_login_at`;

/** Một người dùng — đọc thẳng 1 dòng (kiểm tra đăng nhập không phải nạp cả `db()`), cache theo request */
const userById = cache(async (id: ID): Promise<User | undefined> => {
  const s = await sql();
  if (process.env.DEMO_SEED === "1") await db(); // dữ liệu mẫu nạp xong trước
  const [r] = await s.query(`SELECT ${USER_COLS} FROM app.app_user WHERE id = $1`, [id]);
  return r ? fromRow<User>(r) : undefined;
});

async function loadCatalog(): Promise<CatalogData> {
  const s = await sql();
  const all = async <T,>(table: Table, order: string) => (await s.query(`SELECT * FROM app.${table} ${order}`)).map((r) => fromRow<T>(r));
  const [products, productPrices, supplierProducts] = await Promise.all([
    all<Product>("product", "ORDER BY category, region, name"),
    all<ProductPrice>("product_price", "ORDER BY valid_from, season, cost DESC, id"),
    all<SupplierProduct>("supplier_product", "ORDER BY created_at"),
  ]);
  const data = { products: withCabinPax(products, productPrices, todayISO()), productPrices, supplierProducts };
  // Bản dùng chung giữa các request: local / test đóng băng để lộ ngay chỗ lỡ sửa trực tiếp
  if (process.env.NODE_ENV !== "production") for (const xs of Object.values(data)) { for (const x of xs) Object.freeze(x); Object.freeze(xs); }
  return data;
}

/** Số phiên bản danh mục; "" = chưa có bảng (migration chưa chạy) → không cache, đọc mỗi lần */
export const catalogVersion = cache(async (): Promise<string> =>
  (await sql()).query<{ v: number | string }>("SELECT v FROM app.catalog_version WHERE id = 1").then((r) => String(r[0]?.v ?? ""), () => ""));

/**
 * Danh mục: dịch vụ, giá (chuẩn + riêng NCC), NCC cung cấp dịch vụ.
 * Giữ trong bộ nhớ server, chỉ đọc lại khi `app.catalog_version` đổi (trigger tăng số mỗi lần ghi danh mục — db/0151)
 * → mỗi request chỉ tốn 1 truy vấn nhỏ. Dữ liệu trả về dùng chung: **không sửa trực tiếp** mảng / đối tượng.
 */
export const catalogData = cache(async (): Promise<CatalogData> => {
  if (process.env.DEMO_SEED === "1") await db(); // dữ liệu mẫu nạp xong trước
  const g = globalThis as unknown as { __emoCatalog?: { v: string; data: Promise<CatalogData> } };
  const v = await catalogVersion();
  const hit = g.__emoCatalog;
  if (v && hit?.v === v) return hit.data;
  const data = loadCatalog();
  g.__emoCatalog = { v, data };
  data.catch(() => { if (g.__emoCatalog?.data === data) g.__emoCatalog = undefined; });
  return data;
});

const pricesByCache = new WeakMap<ProductPrice[], Map<string, ProductPrice[]>>();
/** Giá theo dịch vụ — tính 1 lần cho mỗi bản danh mục (dùng chung giữa các request) */
export function pricesByProduct(prices: ProductPrice[]): Map<string, ProductPrice[]> {
  let m = pricesByCache.get(prices);
  if (!m) {
    m = new Map();
    for (const x of prices) {
      const xs = m.get(x.productId);
      if (xs) xs.push(x);
      else m.set(x.productId, [x]);
    }
    pricesByCache.set(prices, m);
  }
  return m;
}

const groupsCache = new WeakMap<Product[], Map<string, ProductGroup>>();
/** Lựa chọn → nhóm dịch vụ (đổi loại xe theo cỡ nhóm…) — tính 1 lần cho mỗi bản danh mục */
export function productGroupIndex(products: Product[]): Map<string, ProductGroup> {
  let m = groupsCache.get(products);
  if (!m) {
    m = new Map(groupProducts(products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
    groupsCache.set(products, m);
  }
  return m;
}

/** Dữ liệu vận hành + danh mục — cho màn cần cả hai (báo giá, điều tour, NCC…) */
export const dbWithCatalog = cache(async (): Promise<CatalogDB> => {
  const [core, cat] = await Promise.all([db(), catalogData()]);
  return { ...core, ...cat };
});

const DEFAULT_SETTINGS: Settings = {
  usdRate: DEFAULT_USD_RATE, highMarginThreshold: 40, minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12,
  requestSources: [], paymentMethods: [], depositPercent: 30,
};

export async function usersMap(): Promise<Map<ID, User>> {
  return new Map((await db()).users.map((u) => [u.id, u]));
}

const isUuid = (s?: string) => !!s && /^[0-9a-f-]{36}$/i.test(s);

export async function getUser(id?: ID): Promise<User | undefined> {
  return isUuid(id) ? userById(id!) : undefined;
}

export async function getRequest(id: ID): Promise<Lead | undefined> {
  return isUuid(id) ? (await db()).requests.find((r) => r.id === id) : undefined;
}

export async function getBooking(id: ID): Promise<Booking | undefined> {
  return isUuid(id) ? (await db()).bookings.find((b) => b.id === id) : undefined;
}

export interface BookingView {
  booking: Booking;
  finance: BookingFinance;
  commission: BookingCommission;
}

const userMaps = new WeakMap<User[], Map<ID, User>>();
function usersById(users: User[]): Map<ID, User> {
  let m = userMaps.get(users);
  if (!m) userMaps.set(users, (m = new Map(users.map((u) => [u.id, u]))));
  return m;
}

export function computeView(d: CoreDB, b: Booking, today = todayISO()): BookingView {
  const services = rowsOf(d.services, "bookingId", b.id);
  const payments = rowsOf(d.payments, "bookingId", b.id);
  const paid = services.flatMap((s) => rowsOf(d.supplierPayments, "opsServiceId", s.id));
  const txns = rowsOf(d.finTxns, "bookingId", b.id);
  const finance = bookingFinance(b, services, payments, paid, d.settings, today, { ...bookingExtras(txns, b.id), cover: guideCover(d) }, { invoices: rowsOf(d.customerInvoices, "bookingId", b.id), waiting: waitingPayments(txns) });
  const commission = bookingCommission(b, finance, usersById(d.users));
  return { booking: b, finance, commission };
}

export async function bookingView(b: Booking, today = todayISO()): Promise<BookingView> {
  return computeView(await db(), b, today);
}

/** Số liệu mọi booking, nhớ theo bản dữ liệu đang có (không ai ghi gì thì không tính lại) */
const viewsOf = new WeakMap<CoreDB, { today: string; views: BookingView[] }>();
export async function allBookingViews(today = todayISO()): Promise<BookingView[]> {
  const d = await db();
  const hit = viewsOf.get(d);
  if (hit?.today === today) return hit.views;
  const views = d.bookings.map((b) => computeView(d, b, today));
  viewsOf.set(d, { today, views });
  return views;
}

/** Quản trị đang "đăng nhập thay" → { impersonatedBy }: thêm vào nhật ký. Gọi trước khi mở transaction */
export async function impersonatorTag(): Promise<{ impersonatedBy: string } | undefined> {
  try {
    const { sessionInfo } = await import("../auth/session");
    const by = (await sessionInfo())?.impersonatorId;
    return by ? { impersonatedBy: by } : undefined;
  } catch {
    return undefined; // ngoài request (cron…)
  }
}

/** Ghi lịch sử thay đổi */
export async function audit(userId: ID | undefined, entity: string, entityId: ID | undefined, action: string, detail?: unknown) {
  const tag = entity === "impersonation" ? undefined : await impersonatorTag();
  if (tag) detail = { ...(detail && typeof detail === "object" ? detail : detail === undefined ? {} : { value: detail }), ...tag };
  const s = await sql();
  await insertRow(s.query, "audit_log", { userId, entity, entityId, action, detail: detail ?? undefined });
}

export interface AuditEntry {
  id: string;
  userId?: string;
  entity: string;
  entityId?: string;
  action: string;
  detail?: Record<string, unknown>;
  createdAt: string;
}

/** Lịch sử thay đổi của các đối tượng (request, booking…) — dùng cho dòng thời gian Hoạt động */
export async function auditFor(entityIds: string[]): Promise<AuditEntry[]> {
  const ids = entityIds.filter(isUuid);
  if (ids.length === 0) return [];
  const rows = await (await sql()).query(
    `SELECT id, user_id, entity, entity_id, action, detail,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
     FROM app.audit_log WHERE entity_id = ANY($1::uuid[]) ORDER BY created_at`,
    [ids],
  );
  return rows.map((r) => fromRow<AuditEntry>(r));
}
