import "server-only";
import { randomUUID } from "node:crypto";
import { recordTxn } from "../data/fin-txn";
import { db, dbWithCatalog } from "../data/repo";
import { guardedServiceUpdate } from "../data/pay-guard";
import { fromRow, insertMany, insertRow, updateRow } from "../data/rows";
import { sql, type Query } from "../data/sql";
import { applyTripChange } from "../data/trip-change";
import { saleLock } from "../domain/booking-state";
import type { Booking } from "../domain/types";
import { isAwaitingConfirm, toPayments } from "../domain/finance/txn";
import type { FinTxn } from "../domain/finance/types";
import type { ExportCell, TabSummary } from "./catalog-template";
import { isPlaceholder, TRIP_INTRO, TRIP_TABS, TRIP_XLSX_COLUMNS, tripRefLists, type TripExisting, type TripPlan, type TripTab } from "./trip-template";
import { buildSpecXlsx } from "./xlsx";

/** Ghi kế hoạch import request / booking theo mẫu (docs/IMPORT.md) trong 1 transaction + lưu lần nhập + audit_log kèm batch_id */

const tripBatchCount = async (q: Query) => Number((await q<{ n: string }>("SELECT count(*) AS n FROM app.import_batch WHERE kind = 'trips'"))[0].n);

export async function loadTripExisting(): Promise<TripExisting> {
  // Đọc trước dữ liệu: có lần nhập khác chen vào sau đó thì lúc ghi sẽ biết
  const batches = await tripBatchCount((await sql()).query);
  const d = await db();
  return {
    batches,
    users: d.users.map((u) => ({ id: u.id, name: u.name, email: u.email, salesCode: u.salesCode, active: u.active })),
    customers: d.customers,
    requests: d.requests,
    followUps: d.followUps,
    bookings: d.bookings,
    payments: d.payments,
    pendingPayments: toPayments(d.finTxns.filter(isAwaitingConfirm).map((t) => ({ ...t, needsConfirm: false }))),
    services: d.services,
    suppliers: d.suppliers.map((s) => ({ id: s.id, code: s.code, name: s.name })),
    accounts: d.finAccounts.map((a) => ({ id: a.id, name: a.name, active: a.active })),
    documents: d.documents,
    notes: d.internalNotes.filter((n) => n.requestId).map((n) => ({ requestId: n.requestId, body: n.body })),
    usdRate: d.settings.usdRate,
    requestSources: d.settings.requestSources ?? [],
    paymentMethods: d.settings.paymentMethods ?? [],
  };
}

/** Tải mẫu trống / Xuất dữ liệu / File chuyển từ sheet cũ — cùng một bố cục */
export function buildTripXlsx(ex: TripExisting, data?: Partial<Record<TripTab, Record<string, ExportCell>[]>>): Promise<Buffer> {
  return buildSpecXlsx({ title: "Mẫu import Request & Booking — EmoAsia", intro: TRIP_INTRO, tabs: TRIP_TABS, columns: TRIP_XLSX_COLUMNS, lists: tripRefLists(ex) }, data);
}

export type TripBatchSummary = Partial<Record<TripTab, Omit<TabSummary, "changes" | "deactivate">>> & { warnings: number; placeholderUsers?: string[] };

export function tripBatchSummary(plan: TripPlan): TripBatchSummary {
  const out: TripBatchSummary = { warnings: plan.issues.filter((i) => i.level === "warning").length };
  if (plan.placeholders.length) out.placeholderUsers = plan.placeholders;
  for (const [k, v] of Object.entries(plan.tabs) as [TripTab, TabSummary][]) out[k] = { create: v.create, update: v.update, unchanged: v.unchanged };
  return out;
}

const TRIP_FIELDS = ["startDate", "endDate", "adults", "children", "landTourVN", "landTourIntl", "airfare", "currency", "fxRate"] as const;
const USER_FIELDS = ["salesId", "supportSalesId", "opsOwnerId", "byId"];

export async function writeTripPlan(plan: TripPlan, opts: { userId: string; fileName?: string; /** Số lần nhập lúc lập kế hoạch (`TripExisting.batches`) */ batches?: number }): Promise<{ batchId: string }> {
  const audits: Record<string, unknown>[] = [];
  let batchId = "";
  const cat = await dbWithCatalog();
  await (await sql()).tx(async (q) => {
    // Bấm Nhập 2 lần / 2 người nhập cùng lúc: kế hoạch thứ hai lập trên dữ liệu cũ → tiền, booking mới bị ghi đôi
    await q("SELECT pg_advisory_xact_lock(hashtext('import_trips'))");
    if (opts.batches !== undefined && (await tripBatchCount(q)) !== opts.batches) throw new Error("Vừa có một lần nhập khác ghi xong — chạy thử lại file này trước khi nhập");
    batchId = await insertRow(q, "import_batch", { kind: "trips", fileName: opts.fileName?.slice(0, 200), createdById: opts.userId, summary: tripBatchSummary(plan) });
    const log = (entity: string, entityId: string, action: string, detail: Record<string, unknown> = {}) =>
      audits.push({ userId: opts.userId, entity, entityId, action, detail: { batchId, ...detail } });

    // 1. Tài khoản tạm (đã khoá) cho mã sales chưa có
    const placeholder = new Map<string, string>();
    if (plan.placeholders.length) {
      const users = await q<{ id: string; sales_code: string | null; email: string }>("SELECT id, sales_code, lower(email) AS email FROM app.app_user");
      const emails = new Set(users.map((u) => u.email));
      for (const code of plan.placeholders) {
        const k = code.toLowerCase();
        const hit = users.find((u) => u.sales_code?.toLowerCase() === k || u.email === k);
        if (hit) { placeholder.set(k, hit.id); continue; }
        let email = `${k.replace(/[^a-z0-9._-]/g, "_")}.import@emoasiatravel.invalid`;
        for (let i = 2; emails.has(email); i++) email = `${k.replace(/[^a-z0-9._-]/g, "_")}.import${i}@emoasiatravel.invalid`;
        emails.add(email);
        const id = randomUUID();
        await q(
          `INSERT INTO app.app_user (id, email, name, role, sales_code, active, login_methods) VALUES ($1, $2, $3, 'SALES', $4, false, ARRAY['google']::text[])`,
          [id, email, `${code} (import)`, code],
        );
        placeholder.set(k, id);
        log("user", id, "import_placeholder", { salesCode: code });
      }
    }
    const resolve = (values: Record<string, unknown>) => {
      const o = { ...values };
      for (const f of USER_FIELDS) if (isPlaceholder(o[f])) o[f] = placeholder.get((o[f] as { $user: string }).$user.toLowerCase());
      return o;
    };

    // 2. Khách hàng
    const customerId = new Map<string, string>();
    for (const c of plan.ops.customers) customerId.set(c.key, randomUUID());
    await insertMany(q, "customer", plan.ops.customers.map((c) => ({ id: customerId.get(c.key), ...c.values })));
    for (const c of plan.ops.customerPatches) await updateRow(q, "customer", c.id, c.values);

    // 3. Request
    const reqId = new Map(Object.entries(plan.refs.requests));
    for (const r of plan.ops.requests) {
      const v = resolve(r.values);
      if (r.id) {
        await updateRow(q, "request", r.id, v);
        log("request", r.id, "import_update", { code: r.code, fields: Object.keys(v) });
      } else {
        const id = randomUUID();
        const cid = r.customer?.id ?? (r.customer?.key ? customerId.get(r.customer.key) : undefined);
        await insertRow(q, "request", { id, ...v, customerId: cid, legacySource: "2026" });
        reqId.set(r.key, id);
        log("request", id, "import_create", { code: r.code });
      }
      if (r.note) {
        const rid = r.id ?? reqId.get(r.key)!;
        await insertRow(q, "internal_note", { requestId: rid, authorId: (v.salesId as string | undefined) ?? opts.userId, body: r.note.slice(0, 5000) });
      }
    }

    // 4. Follow-up
    await insertMany(q, "follow_up", plan.ops.followUps.map((f) => ({ id: randomUUID(), requestId: reqId.get(f.requestKey), ...resolve(f.values) })));
    const fuByReq = new Map<string, number>();
    for (const f of plan.ops.followUps) fuByReq.set(f.requestKey, (fuByReq.get(f.requestKey) ?? 0) + 1);
    for (const [k, n] of fuByReq) log("request", reqId.get(k)!, "import_follow_up", { count: n });

    // 5. Booking (+ gắn request, link chương trình)
    const bkId = new Map(Object.entries(plan.refs.bookings));
    for (const b of plan.ops.bookings) {
      const v = resolve(b.values);
      let id = b.id;
      if (id) {
        // Đổi ngày / số khách / giá lan sang dịch vụ, chương trình, invoice nháp như Sửa booking
        if (TRIP_FIELDS.some((f) => v[f] !== undefined)) {
          const now = fromRow<Booking>((await q("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [id]))[0]);
          if (!saleLock(now)) await applyTripChange(q, now, Object.fromEntries(TRIP_FIELDS.filter((f) => v[f] !== undefined).map((f) => [f, v[f]])), { cat });
        }
        await updateRow(q, "booking", id, v);
        log("booking", id, "import_update", { code: b.code, fields: Object.keys(v) });
      } else {
        id = randomUUID();
        await insertRow(q, "booking", { id, ...v });
        log("booking", id, "import_create", { code: b.code });
      }
      bkId.set(b.key, id);
      if (b.linkRequestKey) {
        const rid = reqId.get(b.linkRequestKey)!;
        await q("UPDATE app.booking SET request_id = $2 WHERE id = $1", [id, rid]);
        await q(
          `UPDATE app.request SET booking_id = $1, status = CASE WHEN (SELECT status <> 'CANCELLED' AND hold_until IS NULL FROM app.booking WHERE id = $1) THEN 'WON' ELSE status END WHERE id = $2`,
          [id, rid],
        );
        log("request", rid, "link_booking", { bookingId: id, code: b.code });
      }
      if (b.programUrl) await insertRow(q, "document_link", { bookingId: id, kind: "PROGRAM", label: "Chương trình (import)", url: b.programUrl });
    }

    // 6. Tiền khách (qua cổng ghi tiền chung)
    for (const p of plan.ops.payments) {
      const bookingId = bkId.get(p.bookingKey)!;
      const v = p.values as Partial<FinTxn> & { kind: FinTxn["kind"]; date: string; amount: number };
      const id = await recordTxn(q, { ...v, bookingId, createdById: opts.userId });
      log("payment", bookingId, "import_create", { txnId: id, amount: v.originalAmount ?? v.amount, currency: v.currency, kind: v.payKind ?? "REFUND", date: v.date });
    }

    // 7. Chi phí (dòng Phiếu điều tour)
    for (const c of plan.ops.costs) {
      const bookingId = bkId.get(c.bookingKey)!;
      if (c.id) {
        await guardedServiceUpdate(q, c.id, c.values);
        log("booking", bookingId, "import_cost_update", { serviceId: c.id, fields: Object.keys(c.values) });
      } else {
        const id = await insertRow(q, "ops_service", { ...c.values, bookingId });
        log("booking", bookingId, "import_cost_create", { serviceId: id, description: c.values.description });
      }
    }
    await insertMany(q, "audit_log", audits);
  });
  return { batchId };
}

export interface TripBatchRow { id: string; fileName?: string; createdById?: string; createdAt: string; summary: TripBatchSummary }

export async function recentTripBatches(limit = 10): Promise<TripBatchRow[]> {
  return (await sql()).query<TripBatchRow>(
    `SELECT id, file_name AS "fileName", created_by_id AS "createdById", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt", summary
     FROM app.import_batch WHERE kind = 'trips' ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
}
