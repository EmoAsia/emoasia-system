import "server-only";
import { cache } from "react";
import { bookingCommission, type BookingCommission } from "../domain/commission";
import { todayISO } from "../domain/dates";
import { bookingFinance, type BookingFinance } from "../domain/finance";
import type {
  Booking, Customer, DocumentLink, FollowUp, ID, InternalNote, PaymentDue, KpiTier, Lead, OpsLog, OpsService, Payment, Settings, SupplierPayment, Traveller, User,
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
import type { BookingAdjustment, BookingBudget, FinAccount, FinCategory, FinEntry, FinPeriod, FinStatement, GuideLedgerEntry, SalesInvoice } from "../domain/accounting";
import { fromRow, insertRow, type Table } from "./rows";
import type { DB } from "./seed";
import { sql } from "./sql";

export type { DB };

/**
 * Đọc toàn bộ dữ liệu vận hành (quy mô vài nghìn dòng) — cache theo từng request.
 * Khi dữ liệu lớn (sau import), thay bằng truy vấn có lọc theo từng màn hình.
 */
export const db = cache(async (): Promise<DB> => {
  const s = await sql();
  const g = globalThis as unknown as { __emoSeeded?: Promise<unknown> };
  if (process.env.DEMO_SEED === "1") {
    g.__emoSeeded ??= import("./seed-db").then(({ seedDatabase }) => seedDatabase(s));
    await g.__emoSeeded;
  }
  const all = async <T,>(table: Table, order = "") => (await s.query(`SELECT * FROM app.${table} ${order}`)).map((r) => fromRow<T>(r));
  // Không bao giờ nạp password_hash vào bộ nhớ chung (tránh lọt sang client component)
  const loadUsers = async () =>
    (
      await s.query(
        `SELECT id, email, name, role, sales_code, code_tag, rate_solo, rate_pair_main, rate_pair_sub, kpi_target, whatsapp, login_methods, teams,
                active, must_change_password, (password_hash IS NOT NULL) AS has_password, to_char(last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_login_at
         FROM app.app_user ORDER BY created_at`,
      )
    ).map((r) => fromRow<User>(r));
  const [users, requests, followUps, documents, bookings, payments, travellers, flights, services, supplierPayments, opsLogs, kpiTiers, settingRows, internalNotes, customers, messageTemplates, messageLogs, suppliers, products, productPrices, quotes, quoteDays, quoteLines, contentBlocks, quoteBlocks, supplierRequests, resources, assignments, finAccounts, guideLedger, budgets, adjustments, salesInvoices, finPeriods, finEntries, finStatements, customerInvoices, supplierProducts, finCategories] =
    await Promise.all([
      loadUsers(),
      all<Lead>("request", "ORDER BY received_at DESC, created_at DESC"),
      all<FollowUp>("follow_up", "ORDER BY date, created_at"),
      all<DocumentLink>("document_link", "ORDER BY created_at"),
      s.query(`SELECT *, to_char(final_confirmation_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS final_confirmation_at,
                to_char(settlement_submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS settlement_submitted_at,
                to_char(settled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS settled_at
              FROM app.booking ORDER BY start_date`).then((r) => r.map((x) => fromRow<Booking>(x))),
      all<Payment>("payment", "ORDER BY date"),
      all<Traveller>("traveller"),
      s.query(`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.booking_flight ORDER BY dep_date, dep_time`).then((r) => r.map((x) => fromRow<Flight>(x))),
      s.query(`SELECT *, to_char(requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS requested_at, to_char(confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS confirmed_at FROM app.ops_service ORDER BY date NULLS LAST`).then((r) => r.map((x) => fromRow<OpsService>(x))),
      all<SupplierPayment>("supplier_payment"),
      all<OpsLog>("ops_log", "ORDER BY date, created_at"),
      all<KpiTier>("kpi_tier", "ORDER BY min_revenue"),
      s.query<{ value: Settings }>("SELECT value FROM app.setting WHERE id = 1"),
      s.query(`SELECT id, request_id, booking_id, author_id, body, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.internal_note ORDER BY created_at`).then((r) => r.map((x) => fromRow<InternalNote>(x))),
      all<Customer>("customer", "ORDER BY name"),
      all<MessageTemplate>("message_template", "ORDER BY sort, name"),
      s.query(`SELECT id, request_id, booking_id, user_id, template_id, channel, body, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at FROM app.message_log ORDER BY created_at`).then((r) => r.map((x) => fromRow<MessageLog>(x))),
      all<Supplier>("supplier", "ORDER BY name"),
      all<Product>("product", "ORDER BY category, region, name"),
      all<ProductPrice>("product_price", "ORDER BY valid_from, season"),
      s.query(`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at, to_char(sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sent_at, to_char(first_viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS first_viewed_at, to_char(last_viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_viewed_at, to_char(customer_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS customer_confirmed_at FROM app.quote ORDER BY request_id, revision`).then((r) => r.map((x) => fromRow<Quote>(x))),
      all<QuoteDay>("quote_day", "ORDER BY quote_id, day_no"),
      all<QuoteLine>("quote_line", "ORDER BY quote_id, day_no NULLS LAST, sort"),
      all<ContentBlock>("content_block", "ORDER BY kind, sort, title"),
      all<QuoteBlock>("quote_block", "ORDER BY quote_id, kind, sort"),
      s.query(`SELECT id, booking_id, supplier_id, supplier_name, token, channel, message, created_by_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, to_char(viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS viewed_at, to_char(responded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS responded_at FROM app.supplier_request ORDER BY created_at`).then((r) => r.map((x) => fromRow<SupplierRequest>(x))),
      all<Resource>("resource", "ORDER BY kind, name"),
      all<Assignment>("resource_assignment", "ORDER BY date_from"),
      all<FinAccount>("fin_account", "ORDER BY sort, name"),
      all<GuideLedgerEntry>("guide_ledger", "ORDER BY date, created_at"),
      all<BookingBudget>("booking_budget"),
      all<BookingAdjustment>("booking_adjustment", "ORDER BY date, created_at"),
      all<SalesInvoice>("sales_invoice", "ORDER BY invoice_date, invoice_no"),
      s.query(`SELECT id, month, locked_by_id, note, to_char(locked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS locked_at FROM app.fin_period ORDER BY month`).then((r) => r.map((x) => fromRow<FinPeriod>(x))),
      all<FinEntry>("fin_entry", "ORDER BY date, created_at"),
      all<FinStatement>("fin_statement", "ORDER BY date"),
      s.query(`SELECT *, ${["sent_at", "first_viewed_at", "last_viewed_at", "created_at", "updated_at"].map((c) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`).join(", ")}
               FROM app.customer_invoice ORDER BY app.customer_invoice.created_at`).then((r) => r.map((x) => fromRow<CustomerInvoice>(x))),
      all<SupplierProduct>("supplier_product", "ORDER BY created_at"),
      all<FinCategory>("fin_category", "ORDER BY sort, name"),
    ]);
  const today = todayISO();
  // Lịch thu dự kiến sinh từ các đợt trong invoice (không còn bảng payment_due)
  const group = <T extends { bookingId: ID }>(xs: T[]) => xs.reduce((m, x) => m.set(x.bookingId, [...(m.get(x.bookingId) ?? []), x]), new Map<ID, T[]>());
  const invBy = group(customerInvoices);
  const payBy = group(payments);
  const paymentDues: PaymentDue[] = bookings.flatMap((b) => (invBy.has(b.id) ? bookingInvoiceCalcs(b, invBy.get(b.id)!, payBy.get(b.id) ?? [], today).flatMap((x) => x.dues) : []));
  return {
    users, requests, followUps, documents, bookings, payments, travellers, flights, services, supplierPayments, opsLogs, kpiTiers, internalNotes, customers, paymentDues, messageTemplates, messageLogs, suppliers, products, productPrices, quotes, quoteDays, quoteLines, contentBlocks, quoteBlocks, supplierRequests, resources, assignments,
    finAccounts, guideLedger, budgets, adjustments, salesInvoices, finPeriods, finEntries, finStatements, customerInvoices, supplierProducts, finCategories,
    settings: settingRows[0]?.value ?? DEFAULT_SETTINGS,
  };
});

const DEFAULT_SETTINGS: Settings = {
  usdRate: 25_500, highMarginThreshold: 40, minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12,
  requestSources: [], paymentMethods: [], depositPercent: 30,
};

export async function usersMap(): Promise<Map<ID, User>> {
  return new Map((await db()).users.map((u) => [u.id, u]));
}

const isUuid = (s?: string) => !!s && /^[0-9a-f-]{36}$/i.test(s);

export async function getUser(id?: ID): Promise<User | undefined> {
  return isUuid(id) ? (await db()).users.find((u) => u.id === id) : undefined;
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

export function computeView(d: DB, b: Booking, today = todayISO()): BookingView {
  const services = d.services.filter((s) => s.bookingId === b.id);
  const payments = d.payments.filter((p) => p.bookingId === b.id);
  const finance = bookingFinance(b, services, payments, d.supplierPayments, d.settings, today, d.adjustments.filter((a) => a.bookingId === b.id));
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
