import { DEFAULT_USD_RATE } from "../domain/finance/types";
import "server-only";
import { cache } from "react";
import { bookingCommission, type BookingCommission } from "../domain/commission";
import { withCabinPax } from "../domain/cabin-price";
import { todayISO } from "../domain/dates";
import { bookingFinance, type BookingFinance } from "../domain/finance";
import { bookingExtras, toPayments, toSupplierPayments } from "../domain/finance/txn";
import type { FinAccount, FinCategory, FinTxn } from "../domain/finance/types";
import type {
  Booking, Customer, DocumentLink, FollowUp, ID, InternalNote, PaymentDue, KpiTier, Lead, OpsLog, OpsService, Settings, Traveller, User,
} from "../domain/types";
import type { MessageLog, MessageTemplate } from "../domain/message";
import type { Product, ProductPrice, Supplier, SupplierProduct } from "../domain/catalog";
import type { Quote, QuoteDay, QuoteLine } from "../domain/quote";
import type { ContentBlock, QuoteBlock } from "../domain/program";
import type { SupplierRequest } from "../domain/ops";
import type { Flight } from "../domain/flights";
import type { Assignment, Resource } from "../domain/resources";
import type { CustomerInvoice } from "../domain/invoice";
import { bookingInvoiceCalcs } from "../invoice-view";
import { groupProducts, type ProductGroup } from "../domain/quote-auto";
import { fromRow, insertRow, type Table } from "./rows";
import type { DB } from "./seed";
import { sql } from "./sql";

export type { DB };
/** Danh mục (dịch vụ, giá, NCC cung cấp) — lớn, chỉ nạp ở màn cần (`catalogData` / `dbWithCatalog`) */
export type CatalogData = Pick<DB, "products" | "productPrices" | "supplierProducts">;
/** Dữ liệu vận hành nạp ở mọi màn (không gồm danh mục) */
export type CoreDB = Omit<DB, keyof CatalogData>;

/**
 * Đọc dữ liệu vận hành (quy mô vài nghìn dòng) — cache theo từng request.
 * Không gồm danh mục (hàng chục nghìn dòng giá): màn cần thì gọi `catalogData()` / `dbWithCatalog()`.
 */
export const db = cache(async (): Promise<CoreDB> => {
  const s = await sql();
  const g = globalThis as unknown as { __emoSeeded?: Promise<unknown> };
  if (process.env.DEMO_SEED === "1") {
    g.__emoSeeded ??= import("./seed-db").then(({ seedDatabase }) => seedDatabase(s));
    await g.__emoSeeded;
  }
  const all = async <T,>(table: Table, order = "") => (await s.query(`SELECT * FROM app.${table} ${order}`)).map((r) => fromRow<T>(r));
  // Không bao giờ nạp password_hash vào bộ nhớ chung (tránh lọt sang client component)
  const loadUsers = async () => (await s.query(`SELECT ${USER_COLS} FROM app.app_user ORDER BY created_at`)).map((r) => fromRow<User>(r));
  const [users, requests, followUps, documents, bookings, finTxns, travellers, flights, services, finAccounts, opsLogs, kpiTiers, settingRows, internalNotes, customers, messageTemplates, messageLogs, suppliers, quotes, quoteDays, quoteLines, contentBlocks, quoteBlocks, supplierRequests, resources, assignments, customerInvoices, finCategories] =
    await Promise.all([
      loadUsers(),
      all<Lead>("request", "ORDER BY received_at DESC, created_at DESC"),
      s.query(`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.follow_up f ORDER BY f.date, f.created_at`).then((r) => r.map((x) => fromRow<FollowUp>(x))),
      all<DocumentLink>("document_link", "ORDER BY created_at"),
      s.query(`SELECT *, to_char(final_confirmation_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS final_confirmation_at
              FROM app.booking ORDER BY start_date`).then((r) => r.map((x) => fromRow<Booking>(x))),
      s.query(`SELECT *, ${["created_at", "updated_at", "voided_at", "confirmed_at", "flagged_at"].map((c) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`).join(", ")}
               FROM app.fin_txn t ORDER BY t.date, t.created_at`).then((r) => r.map((x) => fromRow<FinTxn>(x))),
      all<Traveller>("traveller"),
      s.query(`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.booking_flight ORDER BY dep_date, dep_time`).then((r) => r.map((x) => fromRow<Flight>(x))),
      s.query(`SELECT *, to_char(requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS requested_at, to_char(confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS confirmed_at FROM app.ops_service ORDER BY date NULLS LAST`).then((r) => r.map((x) => fromRow<OpsService>(x))),
      all<FinAccount>("fin_account", "ORDER BY sort, name"),
      all<OpsLog>("ops_log", "ORDER BY date, created_at"),
      all<KpiTier>("kpi_tier", "ORDER BY min_revenue"),
      s.query<{ value: Settings }>("SELECT value FROM app.setting WHERE id = 1"),
      s.query(`SELECT id, request_id, booking_id, author_id, body, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.internal_note ORDER BY created_at`).then((r) => r.map((x) => fromRow<InternalNote>(x))),
      all<Customer>("customer", "ORDER BY name"),
      all<MessageTemplate>("message_template", "ORDER BY sort, name"),
      s.query(`SELECT id, request_id, booking_id, user_id, template_id, channel, body, email_status, email_to, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.message_log ORDER BY created_at`).then((r) => r.map((x) => fromRow<MessageLog>(x))),
      all<Supplier>("supplier", "ORDER BY name"),
      s.query(`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at, to_char(sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sent_at, to_char(first_viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS first_viewed_at, to_char(last_viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_viewed_at, to_char(customer_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS customer_confirmed_at FROM app.quote ORDER BY request_id, revision`).then((r) => r.map((x) => fromRow<Quote>(x))),
      all<QuoteDay>("quote_day", "ORDER BY quote_id, day_no"),
      all<QuoteLine>("quote_line", "ORDER BY quote_id, day_no NULLS LAST, sort"),
      all<ContentBlock>("content_block", "ORDER BY kind, sort, title"),
      all<QuoteBlock>("quote_block", "ORDER BY quote_id, kind, sort"),
      s.query(`SELECT id, booking_id, supplier_id, supplier_name, token, channel, message, created_by_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, to_char(viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS viewed_at, to_char(responded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS responded_at FROM app.supplier_request ORDER BY created_at`).then((r) => r.map((x) => fromRow<SupplierRequest>(x))),
      all<Resource>("resource", "ORDER BY kind, name"),
      all<Assignment>("resource_assignment", "ORDER BY date_from"),
      s.query(`SELECT *, ${["sent_at", "first_viewed_at", "last_viewed_at", "created_at", "updated_at"].map((c) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`).join(", ")}
               FROM app.customer_invoice ORDER BY app.customer_invoice.created_at`).then((r) => r.map((x) => fromRow<CustomerInvoice>(x))),
      all<FinCategory>("fin_category", "ORDER BY sort, name"),
    ]);
  const today = todayISO();
  // Tiền khách / trả NCC đọc từ bảng giao dịch chung fin_txn (module Tài chính)
  const payments = toPayments(finTxns);
  const supplierPayments = toSupplierPayments(finTxns);
  // Lịch thu dự kiến sinh từ các đợt trong invoice (không còn bảng payment_due)
  const group = <T extends { bookingId: ID }>(xs: T[]) => xs.reduce((m, x) => m.set(x.bookingId, [...(m.get(x.bookingId) ?? []), x]), new Map<ID, T[]>());
  const invBy = group(customerInvoices);
  const payBy = group(payments);
  // Tính khi màn nào đọc tới (không tốn ở màn không dùng)
  let dues: PaymentDue[] | undefined;
  const out = {
    users, requests, followUps, documents, bookings, payments, travellers, flights, services, supplierPayments, opsLogs, kpiTiers, internalNotes, customers, messageTemplates, messageLogs, suppliers, quotes, quoteDays, quoteLines, contentBlocks, quoteBlocks, supplierRequests, resources, assignments,
    customerInvoices, finTxns, finAccounts, finCategories,
    settings: settingRows[0]?.value ?? DEFAULT_SETTINGS,
    get paymentDues(): PaymentDue[] {
      dues ??= bookings.flatMap((b) => (invBy.has(b.id) ? bookingInvoiceCalcs(b, invBy.get(b.id)!, payBy.get(b.id) ?? [], today).flatMap((x) => x.dues) : []));
      return dues;
    },
  };
  return out;
});

// Không bao giờ nạp password_hash (tránh lọt sang client component)
const USER_COLS = `id, email, name, role, sales_code, code_tag, rate_solo, rate_pair_main, rate_pair_sub, kpi_target, whatsapp, login_methods, teams,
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
    all<ProductPrice>("product_price", "ORDER BY valid_from, season"),
    all<SupplierProduct>("supplier_product", "ORDER BY created_at"),
  ]);
  const data = { products: withCabinPax(products, productPrices, todayISO()), productPrices, supplierProducts };
  // Bản dùng chung giữa các request: local / test đóng băng để lộ ngay chỗ lỡ sửa trực tiếp
  if (process.env.NODE_ENV !== "production") for (const xs of Object.values(data)) { for (const x of xs) Object.freeze(x); Object.freeze(xs); }
  return data;
}

/**
 * Danh mục: dịch vụ, giá (chuẩn + riêng NCC), NCC cung cấp dịch vụ.
 * Giữ trong bộ nhớ server, chỉ đọc lại khi `app.catalog_version` đổi (trigger tăng số mỗi lần ghi danh mục — db/0151)
 * → mỗi request chỉ tốn 1 truy vấn nhỏ. Dữ liệu trả về dùng chung: **không sửa trực tiếp** mảng / đối tượng.
 */
export const catalogData = cache(async (): Promise<CatalogData> => {
  if (process.env.DEMO_SEED === "1") await db(); // dữ liệu mẫu nạp xong trước
  const s = await sql();
  const g = globalThis as unknown as { __emoCatalog?: { v: string; data: Promise<CatalogData> } };
  // Chưa có bảng (migration chưa chạy) → không cache, đọc mỗi lần như cũ
  const v = await s.query<{ v: number | string }>("SELECT v FROM app.catalog_version WHERE id = 1").then((r) => String(r[0]?.v ?? ""), () => "");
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
export const dbWithCatalog = cache(async (): Promise<DB> => {
  const [core, cat] = await Promise.all([db(), catalogData()]);
  // Giữ getter tính trễ (paymentDues) thay vì spread
  return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(core), ...Object.getOwnPropertyDescriptors(cat) }) as DB;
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

export function computeView(d: CoreDB, b: Booking, today = todayISO()): BookingView {
  const services = d.services.filter((s) => s.bookingId === b.id);
  const payments = d.payments.filter((p) => p.bookingId === b.id);
  const finance = bookingFinance(b, services, payments, d.supplierPayments, d.settings, today, bookingExtras(d.finTxns, b.id));
  const commission = bookingCommission(b, finance, new Map(d.users.map((u) => [u.id, u])));
  return { booking: b, finance, commission };
}

export async function bookingView(b: Booking, today = todayISO()): Promise<BookingView> {
  return computeView(await db(), b, today);
}

export async function allBookingViews(today = todayISO()): Promise<BookingView[]> {
  const d = await db();
  return d.bookings.map((b) => computeView(d, b, today));
}

/** Ghi lịch sử thay đổi */
export async function audit(userId: ID | undefined, entity: string, entityId: ID | undefined, action: string, detail?: unknown) {
  if (entity !== "impersonation") {
    // Thao tác trong lúc quản trị "đăng nhập thay": ghi kèm id quản trị thật
    try {
      const { sessionInfo } = await import("../auth/session");
      const by = (await sessionInfo())?.impersonatorId;
      if (by) detail = { ...(detail && typeof detail === "object" ? detail : detail === undefined ? {} : { value: detail }), impersonatedBy: by };
    } catch {
      /* ngoài request (cron…) */
    }
  }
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
