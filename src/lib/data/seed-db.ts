import { channelOfSource } from "../domain/channel";
import { FORM_BACKFILL_SQL } from "./booking-form-backfill";
import { randomUUID } from "node:crypto";
import { fromRow, insertMany } from "./rows";
import { suggestProductCities, type City } from "../domain/city";
import { seedLatest } from "./seed-latest";
import { seedTours } from "./seed-tours";
import { createSeed } from "./seed";
import type { Query, Sql } from "./sql";

/** Bản chốt của request → chương trình của booking (bản sửa sau chốt chuyển sang booking). Giữ giống db/0141_booking_quote.sql */
const BOOKING_PROGRAM_SQL = `DO $$
DECLARE
  b RECORD;
  acc RECORD;
  nq UUID;
BEGIN
  FOR b IN SELECT id, request_id, accepted_quote_id, closed_at FROM app.booking WHERE request_id IS NOT NULL LOOP
    SELECT id, revision INTO acc FROM app.quote WHERE id = b.accepted_quote_id AND request_id = b.request_id;
    UPDATE app.quote SET booking_id = b.id, request_id = NULL
     WHERE request_id = b.request_id AND booking_id IS NULL
       AND (CASE WHEN acc.id IS NOT NULL THEN revision > acc.revision ELSE created_at::date >= b.closed_at END);
    IF acc.id IS NULL THEN CONTINUE; END IF;
    nq := gen_random_uuid();
    CREATE TEMP TABLE _q ON COMMIT DROP AS SELECT * FROM app.quote WHERE id = acc.id;
    UPDATE _q SET id = nq, request_id = NULL, booking_id = b.id, share_token = NULL, view_count = 0, first_viewed_at = NULL, last_viewed_at = NULL;
    INSERT INTO app.quote SELECT * FROM _q;
    CREATE TEMP TABLE _d ON COMMIT DROP AS SELECT * FROM app.quote_day WHERE quote_id = acc.id;
    UPDATE _d SET id = gen_random_uuid(), quote_id = nq;
    INSERT INTO app.quote_day SELECT * FROM _d;
    CREATE TEMP TABLE _bl ON COMMIT DROP AS SELECT * FROM app.quote_block WHERE quote_id = acc.id;
    UPDATE _bl SET id = gen_random_uuid(), quote_id = nq;
    INSERT INTO app.quote_block SELECT * FROM _bl;
    CREATE TEMP TABLE _m ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM app.quote_line WHERE quote_id = acc.id;
    CREATE TEMP TABLE _l ON COMMIT DROP AS SELECT * FROM app.quote_line WHERE quote_id = acc.id;
    UPDATE _l SET id = _m.new_id, quote_id = nq FROM _m WHERE _l.id = _m.old_id;
    INSERT INTO app.quote_line SELECT * FROM _l;
    UPDATE app.ops_service s SET quote_line_id = _m.new_id FROM _m WHERE s.quote_line_id = _m.old_id AND s.booking_id = b.id;
    UPDATE app.booking SET accepted_quote_id = nq WHERE id = b.id;
    DROP TABLE _q; DROP TABLE _d; DROP TABLE _bl; DROP TABLE _m; DROP TABLE _l;
  END LOOP;
END $$;`;

/** Thứ tự xoá (con trước cha) */
const TABLES_DELETE = [
  "fin_txn", "payment_request", "message_log", "ops_service", "booking_form_version", "booking_form_item", "ops_log", "traveller", "document_link", "follow_up",
] as const;

/**
 * Nạp dữ liệu GIẢ (chỉ dùng cho demo / local). Id trong seed được đổi sang UUID.
 * Không xoá tài khoản người dùng: người dùng trùng email được giữ nguyên (kể cả mật khẩu),
 * chỉ thêm người dùng mẫu còn thiếu.
 */
export async function seedDatabase(s: Sql, opts: { force?: boolean } = {}) {
  const existing = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.app_user");
  if (existing[0].n > 0 && !opts.force) return false;

  const seed = createSeed();
  const map = new Map<string, string>();
  const existingUsers = await s.query<{ id: string; email: string }>("SELECT id, lower(email) AS email FROM app.app_user");
  const byEmail = new Map(existingUsers.map((u) => [u.email, u.id]));
  for (const u of seed.users) {
    const id = byEmail.get(u.email.toLowerCase());
    if (id) map.set(u.id, id);
  }
  const uuid = (id?: string) => {
    if (!id) return id;
    if (!map.has(id)) map.set(id, randomUUID());
    return map.get(id)!;
  };
  const remap = <T extends object>(o: T): Record<string, unknown> => {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) r[k] = k === "id" || k.endsWith("Id") ? uuid(v as string) : v;
    return r;
  };

  await s.tx(async (q) => {
    // Ghi chú nội bộ là bất biến — chỉ reset DEMO mới được xoá (cờ app.demo_reset, xem db/0003)
    await q("SELECT set_config('app.demo_reset', 'on', true)");
    await q("DELETE FROM app.work_task");
    await q("DELETE FROM app.notification");
    await q("DELETE FROM app.internal_note");
    for (const t of TABLES_DELETE) await q(`DELETE FROM app.${t}`);
    await q("UPDATE app.request SET booking_id = NULL");
    await q("DELETE FROM app.booking");
    await q("DELETE FROM app.request");
    await q("DELETE FROM app.customer");
    await q("DELETE FROM app.quote");
    await q("DELETE FROM app.tour_product");
    await q("DELETE FROM app.product_price");
    await q("DELETE FROM app.product");
    await q("DELETE FROM app.fin_account"); // quỹ trả trước trỏ tới NCC
    await q("DELETE FROM app.supplier");
    await q("DELETE FROM app.resource");
    await q("DELETE FROM app.kpi_tier");
    await q("DELETE FROM app.setting");
    for (const t of ["hr_payslip", "hr_payroll", "hr_leave_adjustment", "hr_leave", "hr_employee"]) await q(`DELETE FROM app.${t}`);

    await insertMany(q, "app_user", seed.users.filter((u) => !byEmail.has(u.email.toLowerCase())).map((u) => ({ ...remap(u), rateHistory: JSON.stringify(u.rateHistory ?? []) })));
    await insertMany(q, "customer", seed.customers.map((c) => ({ ...remap(c), agency: !!c.agency })));
    await insertMany(q, "supplier", seed.suppliers.map((s) => ({ ...remap(s), cancelPolicy: s.cancelPolicy ? JSON.stringify(s.cancelPolicy) : undefined })));
    // NCC mẫu: liên hệ cũ → người liên hệ chính (như migration 0121) + 1 hợp đồng giả
    await q(`INSERT INTO app.supplier_contact (supplier_id, name, role, phone, email, is_primary)
             SELECT id, COALESCE(contact_name, name), 'RESERVATION', phone, email, true FROM app.supplier
             WHERE contact_name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL`);
    {
      const y = new Date().getUTCFullYear();
      await q(`INSERT INTO app.supplier_contract (code, supplier_id, title, valid_from, valid_to, cancellation_policy, child_policy)
               SELECT code || '-' || $1, id, 'Giá phòng ' || $1, $2::date, $3::date, 'Miễn phí huỷ trước 7 ngày', 'Dưới 6 tuổi miễn phí'
               FROM app.supplier WHERE code = 'HTL-HANOI-HOASEN'`, [String(y + 1), `${y}-01-01`, `${y + 1}-12-31`]);
    }
    await insertMany(q, "product", seed.products.map(remap));
    await insertMany(q, "product_price", seed.productPrices.map(remap));
    await insertMany(q, "supplier_product", seed.supplierProducts.map(remap));
    await insertMany(q, "request", seed.requests.map((r) => ({ ...remap(r), priority: !!r.priority, channel: r.channel ?? channelOfSource(r.source), bookingId: undefined })));
    await insertMany(q, "booking", seed.bookings.map((b) => ({ ...remap(b), channel: b.channel ?? "B2C", infants: b.infants ?? 0, currency: b.currency ?? "VND", fxRate: b.fxRate ?? 1, acceptedQuoteId: undefined, cancelUndo: b.cancelUndo?.map((x) => ({ ...x, id: uuid(x.id)! })), closeSnapshot: b.closeSnapshot ? JSON.stringify(b.closeSnapshot) : undefined })));
    await insertMany(q, "supplier_request", seed.supplierRequests.map(remap));
    for (const r of seed.requests.filter((x) => x.bookingId)) {
      await q("UPDATE app.request SET booking_id = $1 WHERE id = $2", [uuid(r.bookingId), uuid(r.id)]);
    }
    await insertMany(q, "resource", seed.resources.map(remap));
    await insertMany(q, "resource_assignment", seed.assignments.map(remap));
    await insertMany(q, "quote", seed.quotes.map((x) => ({ ...remap({ ...x, viewCount: x.viewCount ?? 0, showPrice: x.showPrice ?? true }), singleGuests: x.singleGuests ?? 0, infants: x.infants ?? 0, foc: x.foc ?? 0, pricingMode: x.pricingMode ?? "CATALOG", itinerarySource: x.itinerarySource ?? "BUILDER", currency: x.currency ?? "USD", priceLines: JSON.stringify(x.priceLines ?? []), paxTiers: JSON.stringify(x.paxTiers ?? []) })));
    await insertMany(q, "quote_day", seed.quoteDays.map(remap));
    await insertMany(q, "quote_line", seed.quoteLines.map((l) => ({ ...remap(l), dayNo: l.dayNo ?? null })));
    for (const b of seed.bookings.filter((x) => x.acceptedQuoteId)) {
      await q("UPDATE app.booking SET accepted_quote_id = $1 WHERE id = $2", [uuid(b.acceptedQuoteId), uuid(b.id)]);
    }
    // Báo giá mẫu: gắn các đoạn nội dung mặc định
    await q(`INSERT INTO app.quote_block (quote_id, kind, title, body_en, sort)
             SELECT qt.id, b.kind, b.title, b.body_en, b.sort FROM app.quote qt CROSS JOIN app.content_block b WHERE b.is_default AND b.active`);
    await seedTours(q, (name) => {
      const p = seed.products.find((x) => x.name === name);
      return p ? { id: uuid(p.id)!, category: p.category, unit: p.unit, name: p.vehicle ? `${p.name} · ${p.vehicle}` : p.name } : undefined;
    });
    // Request hỏi theo tour mẫu (ô Ref package ghi đúng tên tour)
    await q(`UPDATE app.request r SET tour_product_id = t.id FROM app.tour_product t WHERE r.tour_product_id IS NULL AND r.ref_package = t.name`);
    // Điểm đến: gắn thành phố cho sản phẩm demo theo tên, ngày có nơi nghỉ trùng tên thành phố
    const cities = (await q("SELECT * FROM app.city")).map((x) => fromRow<City>(x));
    for (const p of seed.products) {
      const ids = suggestProductCities(p, cities.map((c) => ({ ...c, aliases: c.aliases ?? [] })));
      if (ids.length) await q("UPDATE app.product SET city_ids = $2::uuid[] WHERE id = $1", [uuid(p.id), ids]);
    }
    for (const t of ["quote_day", "tour_product_day"]) {
      await q(`UPDATE app.${t} d SET city_id = c.id FROM app.city c
                WHERE d.city_id IS NULL AND d.overnight IS NOT NULL
                  AND (lower(trim(d.overnight)) IN (lower(c.name_en), lower(c.name_vi)) OR EXISTS (SELECT 1 FROM unnest(c.aliases) a WHERE lower(a) = lower(trim(d.overnight))))`);
    }
    await insertMany(q, "follow_up", seed.followUps.map((f) => ({ ...remap(f), noReply: !!f.noReply })));
    await insertMany(q, "document_link", seed.documents.map(remap));
    await insertMany(q, "customer_invoice", seed.customerInvoices.map((x) => ({
      ...remap(x), billTo: x.billTo ?? undefined, lines: JSON.stringify(x.lines), installments: JSON.stringify(x.installments), adjustments: JSON.stringify(x.adjustments), versions: JSON.stringify(x.versions),
    })));
    await insertMany(q, "traveller", seed.travellers.map(remap));
    await insertMany(q, "booking_flight", seed.flights.map((f) => ({ ...remap(f), travellerIds: JSON.stringify(f.travellerIds.map(uuid)) })));
    await insertMany(q, "ops_service", seed.services.map((x) => ({ ...remap(x), selfBooked: !!x.selfBooked })));
    // D24: Booking form của dữ liệu mẫu = dòng Phiếu điều tour; booking đã gửi điều hành có bản v1
    for (const stmt of FORM_BACKFILL_SQL) await q(stmt);
    await q("UPDATE app.booking_form_version v SET adults = b.adults, children = b.children FROM app.booking b WHERE b.id = v.booking_id");
    // D22: dịch vụ mẫu gắn hồ sơ NCC theo tên; NCC mẫu lấy thành phố từ mã ({LOẠI}-{THÀNH_PHỐ}-…)
    await q(`UPDATE app.ops_service o SET supplier_id = s.id FROM app.supplier s WHERE o.supplier_id IS NULL AND lower(o.supplier_name) = lower(s.name)`);
    await q(`UPDATE app.supplier s SET city_id = c.id FROM app.city c WHERE s.city_id IS NULL AND upper(c.code) = split_part(s.code, '-', 2)`);
    // TK ngân hàng NCC (số giả): 1 đã xác minh, 1 chưa xác minh (trả tiền sẽ bị cảnh báo)
    await q(`INSERT INTO app.supplier_bank_account (supplier_id, bank_name, account_no, account_name, currency, is_default, verified_at)
             SELECT id, 'Ngân hàng Mẫu', '0000' || right(md5(code), 8), upper(name), 'VND', true, CASE WHEN code = 'HTL-HANOI-HOASEN' THEN now() END
             FROM app.supplier WHERE code IN ('HTL-HANOI-HOASEN', 'TRN-DA_NANG-SONGHAN', 'CRU-LAN_HA-NGOCTRAI')`);
    // Tiền: mọi khoản vào bảng giao dịch chung fin_txn (module Tài chính)
    await insertMany(q, "fin_account", seed.finAccounts.map(remap));
    const catByName = new Map((await q<{ id: string; name: string }>("SELECT id, name FROM app.fin_category")).map((c) => [c.name.toLowerCase(), c.id]));
    const svBooking = new Map(seed.services.map((x) => [x.id, x.bookingId]));
    await insertMany(q, "fin_txn", ([
      ...seed.payments.map((p) => remap({
        id: p.id, date: p.date, kind: p.kind === "REFUND" ? "CUSTOMER_REFUND" : "CUSTOMER_IN", accountId: p.accountId, amount: Math.abs(p.amount), currency: p.currency,
        originalAmount: p.originalAmount, fxRate: p.fxRate, method: p.method, payKind: p.kind === "REFUND" ? undefined : p.kind, bookingId: p.bookingId, invoiceId: p.invoiceId, note: p.note,
      })),
      ...seed.supplierPayments.map((p) => remap({
        id: p.id, date: p.date, kind: p.byGuide ? "GUIDE_SPEND" : "SUPPLIER_PAY", accountId: p.accountId, amount: p.amount, currency: "VND", method: p.method,
        bookingId: svBooking.get(p.opsServiceId), opsServiceId: p.opsServiceId, batchId: p.batchId, note: p.note, createdById: p.createdById,
      })),
      ...seed.finTxns.map((t) => ({ ...remap({ ...t, categoryId: undefined }), categoryId: t.categoryId?.startsWith("cat:") ? catByName.get(t.categoryId.slice(4).toLowerCase()) : uuid(t.categoryId) })),
    ] as Record<string, unknown>[]));
    await q(`UPDATE app.fin_txn t SET created_by_id = b.sales_id FROM app.booking b WHERE b.id = t.booking_id AND t.kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND t.created_by_id IS NULL`);
    // D26: 2 khoản tiền khách gần nhất do sales báo, chờ Kế toán xác nhận (Thu chi › Tiền về chờ xác nhận)
    await q(`UPDATE app.fin_txn SET needs_confirm = true WHERE id IN (SELECT id FROM app.fin_txn WHERE kind = 'CUSTOMER_IN' AND voided_at IS NULL ORDER BY date DESC, id LIMIT 2)`);
    // D26: 3 đề nghị thanh toán NCC mẫu (2 chờ lập lệnh, 1 chờ ngân hàng duyệt) cho dịch vụ có NCC chưa trả của booking sắp đi
    await q(`WITH s0 AS (
        SELECT DISTINCT ON (o.supplier_id) o.id, o.booking_id, o.supplier_id, o.supplier_name, round(o.unit_price * o.quantity) AS amt, b.start_date
        FROM app.ops_service o JOIN app.booking b ON b.id = o.booking_id
        WHERE o.supplier_id IS NOT NULL AND o.unit_price * o.quantity > 0 AND o.status <> 'CANCELLED' AND b.ops_status <> 'NOT_SENT'
          AND b.start_date >= current_date AND NOT EXISTS (SELECT 1 FROM app.fin_txn t WHERE t.ops_service_id = o.id AND t.voided_at IS NULL)
        ORDER BY o.supplier_id, b.start_date, o.id),
      s AS (SELECT *, row_number() OVER (ORDER BY start_date, id) AS n FROM s0 ORDER BY start_date, id LIMIT 3),
      r AS (
        INSERT INTO app.payment_request (supplier_id, supplier_name, kind, amount, due_date, status, ordered_at, requested_by_id)
        SELECT supplier_id, supplier_name, CASE WHEN n = 2 THEN 'DEPOSIT' ELSE 'FULL' END, amt, start_date - 3,
               CASE WHEN n = 3 THEN 'ORDERED' ELSE 'PENDING' END, CASE WHEN n = 3 THEN now() END,
               (SELECT ops_owner_id FROM app.booking WHERE id = s.booking_id)
        FROM s RETURNING id, supplier_id, amount)
      INSERT INTO app.payment_request_line (request_id, booking_id, ops_service_id, amount)
      SELECT r.id, s.booking_id, s.id, r.amount FROM r JOIN s ON s.supplier_id = r.supplier_id`);
    // Chương trình của booking: chép bản chốt của request sang booking (như lúc chốt) — cùng đoạn SQL với db/0141
    await q(BOOKING_PROGRAM_SQL);
    // Link khách đang giữ theo bản sang booking (copyQuoteTo làm vậy lúc chốt)
    for (const x of await q<{ src: string; id: string; token: string }>(
      `SELECT r.id AS src, c.id, r.share_token AS token FROM app.quote c JOIN app.booking b ON b.accepted_quote_id = c.id
         JOIN app.quote r ON r.request_id = b.request_id AND r.revision = c.revision WHERE c.booking_id = b.id AND r.share_token IS NOT NULL`,
    )) {
      await q("UPDATE app.quote SET share_token = NULL WHERE id = $1", [x.src]);
      await q("UPDATE app.quote c SET share_token = $2, view_count = r.view_count, first_viewed_at = r.first_viewed_at, last_viewed_at = r.last_viewed_at FROM app.quote r WHERE c.id = $1 AND r.id = $3", [x.id, x.token, x.src]);
    }
    await insertMany(q, "ops_log", seed.opsLogs.map((x) => ({ manual: false, ...remap(x) })));
    await insertMany(q, "internal_note", seed.internalNotes.map(remap));
    await insertMany(q, "message_log", seed.messageLogs.map(remap));
    await insertMany(q, "notification", (seed.seedNotifications ?? []).map(remap));
    await seedLatest(q);
    await insertMany(q, "kpi_tier", seed.kpiTiers.map((t) => ({ ...t })));
    await q("INSERT INTO app.setting (id, value) VALUES (1, $1)", [JSON.stringify(seed.settings)]);
    // Chat đã gắn: request đang theo (khách nhắn thêm, chờ trả lời) và request Không chốt (khách quay lại)
    const pick = (test: (r: (typeof seed.requests)[number]) => boolean) => { const r = seed.requests.find((x) => x.salesId && !x.bookingId && test(x)); return r && { id: uuid(r.id)!, name: r.customerName, phone: r.phone, salesId: uuid(r.salesId)! }; };
    await seedChatDemo(q, {
      knownPhone: seed.customers[0]?.phone, emmaRequestId: uuid(seed.requests[0]?.id),
      open: pick((r) => r.status === "QUOTED" || r.status === "FOLLOW_UP"), lost: pick((r) => r.status === "LOST"),
    });
  });
  // Nhân sự mẫu (lương tính từ booking mẫu) nạp ở lần đọc đầu tiên — src/lib/hr/repo.ts
  (globalThis as { hrSeeded?: unknown }).hrSeeded = undefined;
  return true;
}

type ChatTrip = { id: string; name: string; phone?: string; salesId: string };

/** Trang Pancake mẫu + vài hội thoại để thử "Pancake Leads" (chỉ xoá / tạo lại trang mẫu, không đụng trang thật) */
async function seedChatDemo(q: Query, { knownPhone, emmaRequestId, open, lost }: { knownPhone?: string; emmaRequestId?: string; open?: ChatTrip; lost?: ChatTrip }) {
  await q("DELETE FROM app.chat_conversation WHERE channel_id IN (SELECT id FROM app.integration_channel WHERE page_id = 'demo-fanpage')");
  await q("DELETE FROM app.integration_channel WHERE page_id = 'demo-fanpage'");
  const [ch] = await q<{ id: string }>(
    "INSERT INTO app.integration_channel (page_id, name, platform, active) VALUES ('demo-fanpage', 'EmoAsia Travel (trang mẫu)', 'facebook', true) RETURNING id",
  );
  // Nhân viên Pancake mẫu: 1 người ghép với tài khoản đầu tiên, 1 người chưa ghép
  await q("DELETE FROM app.pancake_staff WHERE id LIKE 'demo-staff-%'");
  const [firstUser] = await q<{ id: string }>("SELECT id FROM app.app_user WHERE active ORDER BY created_at LIMIT 1");
  await q(
    "INSERT INTO app.pancake_staff (id, name, user_id) VALUES ('demo-staff-1', 'Admin Pancake (mẫu)', $1), ('demo-staff-2', 'Sales Pancake (mẫu)', NULL), ('demo-staff-3', 'Sales Pancake 2 (mẫu)', $2)",
    [firstUser?.id ?? null, open?.salesId ?? null],
  );
  // Quảng cáo mẫu (khách bấm quảng cáo để nhắn)
  await q("DELETE FROM app.pancake_ad WHERE id = '120200000000000001'");
  await q("INSERT INTO app.pancake_ad (id, name, campaign_name) VALUES ('120200000000000001', 'Vietnam family tour — video 01 (mẫu)', 'Family 2027 (mẫu)')");
  // Tag mẫu của trang (Pancake gửi mã tag, tên lấy qua API)
  await q(
    "INSERT INTO app.pancake_tag (channel_id, id, text, color) VALUES ($1, 1, '10D9N', '#2563eb'), ($1, 2, 'Gia đình', '#16a34a'), ($1, 3, '2D1N', '#d97706'), ($1, 4, 'Chờ báo giá', '#ff0000'), ($1, 5, 'Đã gửi báo giá', '#009344'), ($1, 6, 'Chờ cọc', '#1890ff'), ($1, 7, 'Booked', '#0347fb'), ($1, 8, 'FO3', '#2cf572'), ($1, 9, 'FO5', '#5af327'), ($1, 10, 'FO30-Last', '#b1b00d'), ($1, 11, 'Lost - NoReply', '#00030a'), ($1, 12, 'Lost - Cancel', '#000104'), ($1, 13, '5D4N - SP', '#64b5ff'), ($1, 14, 'Group Đoàn', '#884414'), ($1, 15, 'Revise - CT mới', '#848482')",
    [ch.id],
  );
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const convs: {
    ext: string; type: string; name: string; phone?: string; email?: string; post?: string; assignees?: string[]; adId?: string; tags?: number[];
    linkTo?: string;
    /** Khách quay lại: đang gắn chuyến cũ mà đã về Mới */
    back?: boolean;
    /** Cùng một người trên Facebook */
    person?: string; ignored?: string;
    /** [tin của khách?, nội dung, số giờ trước, tin tự động của trang?] */
    msgs: [boolean, string, number, true?][];
  }[] = [
    {
      ext: "demo_c1", type: "INBOX", name: "Liam Walker", phone: "+44 7700 900123", email: "liam.walker@example.com", assignees: ["demo-staff-1"], adId: "120200000000000001", tags: [1, 2],
      msgs: [
        [true, "Hi! We are a family of 4 (2 kids) looking at 10 days in Vietnam next April — Hanoi, Halong, Hoi An.", 5],
        [false, "Hello Liam, thanks for reaching out! Could you share your email or WhatsApp so our travel consultant can send a proposal?", 4.8],
        [true, "Sure: liam.walker@example.com, WhatsApp +44 7700 900123", 4.5],
      ],
    },
    {
      ext: "demo_c2", type: "INBOX", name: "Emma Carter", phone: knownPhone,
      msgs: [[true, `Hi again! Can we add one more night in Hoi An? My number is ${knownPhone ?? ""}`, 2]],
    },
    {
      ext: "demo_c3", type: "COMMENT", name: "Sofia Rossi", assignees: ["demo-staff-2"], tags: [3], post: "Halong Bay overnight cruise — 2D1N from Hanoi",
      msgs: [[true, "How much for 2 people in May?", 1]],
    },
    // Vừa comment vừa inbox: cùng một người; trang chỉ mới trả lời tự động nên vẫn chờ trả lời
    {
      ext: "demo_c4", type: "COMMENT", name: "Noah Becker", person: "demo-noah", post: "Hoi An lantern festival — 5D4N", msgs: [[true, "Price for 2 adults + 1 child please", 7]],
    },
    {
      ext: "demo_c5", type: "INBOX", name: "Noah Becker", person: "demo-noah", assignees: ["demo-staff-3"],
      msgs: [[true, "Hello, I commented on your Hoi An post. We travel 20.12.2027 - 28.12.2027, budget 90.000.000 VND.", 6], [false, "Thank you for contacting EmoAsia Travel! We will reply shortly.", 5.99, true]],
    },
    // Hàng chờ: sắp hết hạn 24 giờ · quá 24 giờ · đã trả lời, chờ khách
    { ext: "demo_c10", type: "INBOX", name: "Grace Miller", adId: "120200000000000001", tags: [13], msgs: [[true, "Hello, is the Sapa tour private or group? We will be 6 people, end of March", 21.5]] },
    { ext: "demo_c11", type: "INBOX", name: "Oliver Smith", assignees: ["demo-staff-3"], tags: [14, 4], msgs: [[true, "Price for a group of 14 please", 75]] },
    {
      ext: "demo_c12", type: "INBOX", name: "Hannah Clark", assignees: ["demo-staff-1"], tags: [5, 8, 13, 1],
      msgs: [[true, "Do you have tours from Da Nang?", 20], [false, "Hi Hannah, yes we do! When would you like to travel?", 19]],
    },
    { ext: "demo_c6", type: "INBOX", name: "Growth Boost", ignored: "SPAM", msgs: [[true, "Get 10k followers for your page today!", 30]] },
    { ext: "demo_c7", type: "INBOX", name: "Trần Minh", ignored: "JOB", msgs: [[true, "Chào anh chị, công ty còn tuyển hướng dẫn viên không ạ?", 50]] },
  ];
  if (open) {
    convs.push({
      ext: "demo_c8", type: "INBOX", name: open.name, phone: open.phone, linkTo: open.id, assignees: ["demo-staff-3"],
      msgs: [[true, "Thanks for the quotation, we are reviewing it.", 72], [false, "Great, let me know if you want to change anything!", 71], [true, "Can we swap the hotel in Hanoi for a 5-star one?", 4]],
    });
  }
  if (lost) {
    convs.push({
      ext: "demo_c9", type: "INBOX", name: lost.name, phone: lost.phone, linkTo: lost.id, back: true,
      msgs: [[true, "We are thinking about Vietnam in spring.", 24 * 70], [false, "Lovely! I have sent you a suggested itinerary.", 24 * 70 - 2], [true, "Hi again, we could not make it then. Is October still possible for 4 people?", 3]],
    });
  }
  // Hội thoại cũ đã gắn với chuyến đi mẫu (xem ở tab Chat của booking)
  if (emmaRequestId) {
    convs.unshift({
      ext: "demo_c0", type: "INBOX", name: "Emma Carter", phone: knownPhone, linkTo: emmaRequestId,
      msgs: [
        [true, "Hello! We saw your Northern Vietnam tour. Is it suitable for a couple in their 60s?", 24 * 40],
        [false, "Hi Emma, absolutely — we can keep the pace relaxed. May I have your email to send the itinerary?", 24 * 40 - 1],
        [true, "emma.carter@example.com — thank you!", 24 * 40 - 2],
      ],
    });
  }
  for (const c of convs) {
    const cust = c.msgs.filter((m) => m[0]);
    const reply = c.msgs.filter((m) => !m[0] && !m[3]).at(-1);
    const handled = c.back ? ago(24 * 70 - 1) : c.linkTo || c.ignored ? ago(c.msgs[Math.max(0, c.msgs.length - 2)][2] - 0.1) : null;
    const [row] = await q<{ id: string }>(
      `INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_name, phone, email, post_text, snippet, last_message_at, last_customer_message_at, customer_message_count, status, request_id, handled_at, assignee_ids, ad_id, ad_clicked_at, tag_ids,
         customer_ext_id, first_customer_message_at, last_reply_at, ignored_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18::jsonb, $19, $20, $21, $22) RETURNING id`,
      [ch.id, c.ext, c.type, c.name, c.phone ?? null, c.email ?? null, c.post ?? null, c.msgs.at(-1)![1], ago(c.msgs.at(-1)![2]), ago(cust.at(-1)![2]), cust.length,
        c.back ? "NEW" : c.linkTo ? "LINKED" : c.ignored ? "IGNORED" : "NEW", c.linkTo ?? null, handled, c.assignees ? JSON.stringify(c.assignees) : null,
        c.adId ?? null, c.adId ? ago(c.msgs[0][2]) : null, c.tags ? JSON.stringify(c.tags) : null,
        c.person ?? null, ago(cust[0][2]), reply ? ago(reply[2]) : null, c.ignored ?? null],
    );
    if (c.linkTo) await q("INSERT INTO app.chat_conversation_request (conversation_id, request_id) VALUES ($1, $2)", [row.id, c.linkTo]);
    let i = 0;
    for (const [fromCustomer, body, h, auto] of c.msgs) {
      await q(
        "INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, body, sent_at, auto) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [row.id, `${c.ext}_m${++i}`, fromCustomer, fromCustomer ? c.name : "EmoAsia Travel", body, ago(h), !!auto],
      );
    }
  }
}
