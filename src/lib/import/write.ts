import "server-only";
import { randomUUID } from "node:crypto";
import { insertMany } from "../data/rows";
import { IMPORT_COST_DESCRIPTION } from "../domain/suppliers";
import { sql } from "../data/sql";
import type { ImportPlan } from "./plan";

export const IMPORT_TAG = "SHEET-2026";

export interface ImportDbState {
  importedRequests: number;
  importedBookings: number;
  otherRequests: number;
  otherBookings: number;
  otherCustomers: number;
  hrEmployees: number;
  /** Ghi chú nội bộ đã gắn vào chuyến đi được import — có thì không cho import lại (ghi chú không xoá được) */
  notesOnImported: number;
  notesOnOther: number;
}

export async function importDbState(): Promise<ImportDbState> {
  const s = await sql();
  const [r] = await s.query<Record<string, number>>(`SELECT
    (SELECT count(*)::int FROM app.request WHERE import_tag IS NOT NULL) AS imported_requests,
    (SELECT count(*)::int FROM app.booking WHERE import_tag IS NOT NULL) AS imported_bookings,
    (SELECT count(*)::int FROM app.request WHERE import_tag IS NULL) AS other_requests,
    (SELECT count(*)::int FROM app.booking WHERE import_tag IS NULL) AS other_bookings,
    (SELECT count(*)::int FROM app.customer WHERE import_tag IS NULL) AS other_customers,
    (SELECT count(*)::int FROM app.hr_employee) AS hr_employees,
    (SELECT count(*)::int FROM app.internal_note n WHERE n.request_id IN (SELECT id FROM app.request WHERE import_tag IS NOT NULL)
       OR n.booking_id IN (SELECT id FROM app.booking WHERE import_tag IS NOT NULL)) AS notes_on_imported,
    (SELECT count(*)::int FROM app.internal_note n WHERE n.request_id IN (SELECT id FROM app.request WHERE import_tag IS NULL)
       OR n.booking_id IN (SELECT id FROM app.booking WHERE import_tag IS NULL)) AS notes_on_other`);
  return {
    importedRequests: r.imported_requests, importedBookings: r.imported_bookings, otherRequests: r.other_requests, otherBookings: r.other_bookings,
    otherCustomers: r.other_customers, hrEmployees: r.hr_employees, notesOnImported: r.notes_on_imported, notesOnOther: r.notes_on_other,
  };
}

/**
 * Ghi kế hoạch import vào DB trong 1 transaction:
 * 1. Xoá phần đã import lần trước (cùng import_tag) — nhập lại được khi sheet đã sửa.
 * 2. (tuỳ chọn) Xoá dữ liệu mẫu: request/booking/khách không do import tạo + ghi chú + hồ sơ nhân sự mẫu.
 * 3. Tạo tài khoản tạm (đã khoá) cho mã sales chưa có tài khoản.
 * 4. Nhập khách hàng, request, follow-up, booking, thanh toán, chi phí chuẩn, link chương trình.
 */
export async function writeImport(plan: ImportPlan, opt: { wipeDemo: boolean; actorId: string }) {
  const state = await importDbState();
  if (state.notesOnImported > 0) {
    throw new Error(`Đã có ${state.notesOnImported} ghi chú nội bộ trên dữ liệu đã import — app đang được dùng thật, không import lại để tránh mất dữ liệu.`);
  }
  const s = await sql();
  const id = new Map<string, string>();
  const uid = (key: string) => {
    if (!id.has(key)) id.set(key, randomUUID());
    return id.get(key)!;
  };

  return s.tx(async (q) => {
    // 1. Xoá phần import cũ (con xoá theo ON DELETE CASCADE: thanh toán, dịch vụ, follow-up, link…)
    //    Ghi chú nội bộ khoá RESTRICT → xoá trước (gồm ghi chú "Notes của Lead" do import tạo; trang Import báo trước số lượng)
    await q(`DELETE FROM app.internal_note WHERE request_id IN (SELECT id FROM app.request WHERE import_tag IS NOT NULL)
             OR booking_id IN (SELECT id FROM app.booking WHERE import_tag IS NOT NULL)`);
    await q("UPDATE app.request SET booking_id = NULL WHERE import_tag IS NOT NULL");
    await q("DELETE FROM app.booking WHERE import_tag IS NOT NULL");
    await q("DELETE FROM app.request WHERE import_tag IS NOT NULL");
    await q("DELETE FROM app.customer c WHERE c.import_tag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.request r WHERE r.customer_id = c.id)");

    // 2. Xoá dữ liệu mẫu
    if (opt.wipeDemo) {
      await q("SELECT set_config('app.demo_reset', 'on', true)");
      await q("DELETE FROM app.internal_note");
      await q("UPDATE app.request SET booking_id = NULL WHERE import_tag IS NULL");
      await q("DELETE FROM app.fin_txn");
      await q("DELETE FROM app.booking WHERE import_tag IS NULL");
      await q("DELETE FROM app.request WHERE import_tag IS NULL");
      await q("DELETE FROM app.customer WHERE import_tag IS NULL");
      for (const t of ["hr_payslip", "hr_payroll", "hr_leave_adjustment", "hr_leave", "hr_employee"]) await q(`DELETE FROM app.${t}`);
    }

    // 3. Tài khoản: mã sales → user
    const users = await q<{ id: string; sales_code: string | null; email: string }>("SELECT id, sales_code, lower(email) AS email FROM app.app_user");
    const byCode = new Map(users.filter((u) => u.sales_code).map((u) => [u.sales_code!.toLowerCase(), u.id]));
    const emails = new Set(users.map((u) => u.email));
    const created: string[] = [];
    const userOf = async (code?: string) => {
      if (!code) return undefined;
      const k = code.toLowerCase();
      if (byCode.has(k)) return byCode.get(k)!;
      const newId = randomUUID();
      let email = `${k}.import@emoasiatravel.invalid`;
      for (let i = 2; emails.has(email); i++) email = `${k}.import${i}@emoasiatravel.invalid`;
      emails.add(email);
      await q(
        `INSERT INTO app.app_user (id, email, name, role, sales_code, active, login_methods) VALUES ($1, $2, $3, 'SALES', $4, false, ARRAY['google']::text[])`,
        [newId, email, `${code} (import)`, code],
      );
      byCode.set(k, newId);
      created.push(code);
      return newId;
    };
    const codes = new Set<string>();
    for (const r of plan.requests) if (r.salesCode) codes.add(r.salesCode);
    for (const b of plan.bookings) {
      codes.add(b.salesCode);
      if (b.supportSalesCode) codes.add(b.supportSalesCode);
    }
    for (const f of plan.followUps) if (f.salesCode) codes.add(f.salesCode);
    const userId = new Map<string, string>();
    for (const c of codes) userId.set(c.toLowerCase(), (await userOf(c))!);
    const u = (code?: string) => (code ? userId.get(code.toLowerCase()) : undefined);

    // 4. Dữ liệu
    await insertMany(q, "customer", plan.customers.map((c) => ({
      id: uid(c.key), name: c.name, phone: c.phone, phoneKey: c.phoneKey, email: c.email, nationality: c.nationality, importTag: IMPORT_TAG,
    })));
    await insertMany(q, "request", plan.requests.map((r) => ({
      id: uid(r.key), code: r.code, salesId: u(r.salesCode), customerId: uid(r.customerKey), customerName: r.customerName, email: r.email, phone: r.phone,
      nationality: r.nationality, refPackage: r.refPackage, travelDateText: r.travelDateText, travelStart: r.travelStart, customerType: r.customerType,
      receivedAt: r.receivedAt, pax: r.pax, days: r.days, star: r.star, customerNotes: r.customerNotes, source: r.source,
      quoteSentAt: r.quoteSentAt, status: r.status, lostReason: r.lostReason, legacySource: "2026", importTag: IMPORT_TAG,
    })));
    await insertMany(q, "booking", plan.bookings.map((b) => ({
      id: uid(b.key), code: b.code, requestId: b.requestKey ? uid(b.requestKey) : undefined, salesId: u(b.salesCode), supportSalesId: u(b.supportSalesCode),
      customerName: b.customerName, phone: b.phone, email: b.email, nationality: b.nationality, adults: b.adults, children: 0,
      closedAt: b.closedAt, startDate: b.startDate, endDate: b.endDate, status: b.status, landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare,
      note: b.note, opsStatus: b.opsStatus, sentToOpsAt: b.sentToOpsAt, opsCompletedAt: b.opsCompletedAt, bkkStatus: b.bkkStatus, cutOffDate: b.cutOffDate,
      otherNotes: b.otherNotes, commissionSnapshot: b.commissionSnapshot, importTag: IMPORT_TAG,
    })));
    for (const r of plan.requests.filter((x) => x.bookingKey)) {
      await q("UPDATE app.request SET booking_id = $1 WHERE id = $2", [uid(r.bookingKey!), uid(r.key)]);
    }
    // "Notes của Lead" trên Sheet → ghi chú nội bộ của request (người viết: sales của request, không có thì người import)
    await insertMany(q, "internal_note", plan.requests.filter((r) => r.leadNotes?.trim()).map((r) => ({
      id: randomUUID(), requestId: uid(r.key), authorId: u(r.salesCode) ?? opt.actorId,
      body: `Notes của Lead (Sheet): ${r.leadNotes!.trim()}`.slice(0, 5000), createdAt: `${r.receivedAt}T09:00:00+07:00`,
    })));
    await insertMany(q, "follow_up", plan.followUps.map((f) => ({ id: randomUUID(), requestId: uid(f.requestKey), date: f.date, feedback: f.feedback, byId: u(f.salesCode) })));
    await insertMany(q, "fin_txn", plan.bookings.flatMap((b) => b.payments.filter((p) => p.amount !== 0).map((p) => ({
      id: randomUUID(), bookingId: uid(b.key), date: p.date, amount: Math.abs(p.amount), currency: "VND", method: p.method,
      kind: p.amount < 0 ? "CUSTOMER_REFUND" : "CUSTOMER_IN", payKind: p.amount < 0 ? undefined : p.kind, note: p.note, createdById: opt.actorId,
    }))));
    await insertMany(q, "ops_service", plan.bookings.filter((b) => b.cost > 0).map((b) => ({
      id: randomUUID(), bookingId: uid(b.key), category: "OTHER", description: IMPORT_COST_DESCRIPTION, detail: "Tổng chi phí theo Manage Bookings",
      date: b.startDate, unitPrice: b.cost, quantity: 1, status: "BOOKED",
    })));
    await insertMany(q, "document_link", plan.bookings.filter((b) => b.programUrl).map((b) => ({
      id: randomUUID(), bookingId: uid(b.key), kind: "PROGRAM", label: "Chương trình (import)", url: b.programUrl, createdAt: b.closedAt,
    })));
    await q("INSERT INTO app.audit_log (user_id, entity, action, detail) VALUES ($1, 'import', 'sheet_import', $2)", [
      opt.actorId,
      JSON.stringify({ tag: IMPORT_TAG, requests: plan.requests.length, bookings: plan.bookings.length, followUps: plan.followUps.length, wipeDemo: opt.wipeDemo, placeholderUsers: created }),
    ]);
    return { requests: plan.requests.length, bookings: plan.bookings.length, followUps: plan.followUps.length, customers: plan.customers.length, placeholderUsers: created };
  });
}
