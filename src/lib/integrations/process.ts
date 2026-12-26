import "server-only";
import { insertRow } from "../data/rows";
import { sql, type Query } from "../data/sql";
import { TRIP_OPEN, chatLink } from "./leads";
import { bestPhone, parseChatEvent, type ParsedConversation, type ParsedMessage } from "./pancake";

/** Sự kiện đang ghi không cũ hơn lần ghi người gán / tag trước (thiếu thời điểm → coi như mới) */
const NEWER = "(EXCLUDED.meta_at IS NULL OR app.chat_conversation.meta_at IS NULL OR EXCLUDED.meta_at >= app.chat_conversation.meta_at)";

/** Tin của sự kiện không cũ hơn tin cuối đã lưu (webhook đến không theo thứ tự) → đoạn tin cuối mới được ghi đè */
const LATEST = "(EXCLUDED.last_message_at IS NULL OR app.chat_conversation.last_message_at IS NULL OR EXCLUDED.last_message_at >= app.chat_conversation.last_message_at)";

/** Email đã lưu, coi email giả của Facebook / Instagram ("<số>@facebook.com", xem isPlaceholderEmail) như trống */
const REAL_EMAIL = (col: string) => `NULLIF(${col}, CASE WHEN ${col} ~* '^[0-9]+@(facebook|instagram|messenger)\\.com$' THEN ${col} END)`;

/**
 * Dựng hội thoại + tin nhắn từ sự kiện webhook chưa xử lý (app.chat_event).
 * Gọi ngay sau khi nhận webhook (1 sự kiện) và khi mở trang Pancake Leads (xử lý phần tồn).
 * Mỗi sự kiện xử lý 1 lần (processed_at); lỗi ghi vào `error`, không chặn sự kiện khác — sự kiện nhận trong 1 ngày
 * vẫn để chờ để lần sau xử lý lại (lỗi tạm thời không làm mất tin), quá 1 ngày thì thôi. Sự kiện từng lỗi xếp sau để không chặn tin mới.
 */
export async function processChatEvents(opts: { ids?: string[]; limit?: number } = {}): Promise<number> {
  const s = await sql();
  const events = await s.query<{ id: string; channel_id: string; payload: unknown }>(
    `SELECT e.id, e.channel_id, e.payload FROM app.chat_event e
      WHERE e.processed_at IS NULL ${opts.ids ? "AND e.id = ANY($1::uuid[])" : ""}
      ORDER BY (e.error IS NOT NULL), e.received_at LIMIT ${Math.min(opts.limit ?? 200, 1000)}`,
    opts.ids ? [opts.ids] : [],
  );
  let n = 0;
  for (const ev of events) {
    try {
      const parsed = parseChatEvent(typeof ev.payload === "string" ? JSON.parse(ev.payload) : ev.payload);
      if (parsed) {
        await s.tx(async (q) => {
          const id = await upsertConversation(q, ev.channel_id, parsed.conversation, parsed.message?.sentAt);
          if (parsed.message && (await upsertMessage(q, id, parsed.message)) && parsed.message.fromCustomer) await customerWrote(q, id, parsed.message);
        });
      }
      await s.query("UPDATE app.chat_event SET processed_at = now(), error = NULL WHERE id = $1", [ev.id]);
      n++;
    } catch (e) {
      await s.query("UPDATE app.chat_event SET processed_at = CASE WHEN received_at < now() - interval '1 day' THEN now() END, error = $2 WHERE id = $1", [ev.id, String(e).slice(0, 500)]);
    }
  }
  return n;
}

/** Tạo / cập nhật hội thoại từ thông tin của Pancake (webhook hoặc API danh sách hội thoại); trả id trong app */
export async function upsertConversation(q: Query, channelId: string, c: ParsedConversation, messageAt?: string): Promise<string> {
  const [row] = await q<{ id: string }>(
    `INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_ext_id, pancake_customer_id, customer_name, email, snippet, post_id, post_text, last_message_at, assignee_ids, tag_ids, meta_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, CASE WHEN $12::jsonb IS NOT NULL OR $13::jsonb IS NOT NULL THEN $14::timestamptz END)
     ON CONFLICT (channel_id, external_id) DO UPDATE SET
       type = EXCLUDED.type,
       customer_ext_id = COALESCE(app.chat_conversation.customer_ext_id, EXCLUDED.customer_ext_id),
       pancake_customer_id = COALESCE(EXCLUDED.pancake_customer_id, app.chat_conversation.pancake_customer_id),
       customer_name = COALESCE(EXCLUDED.customer_name, app.chat_conversation.customer_name),
       email = COALESCE(${REAL_EMAIL("app.chat_conversation.email")}, EXCLUDED.email),
       snippet = CASE WHEN ${LATEST} AND ${NEWER} THEN COALESCE(EXCLUDED.snippet, app.chat_conversation.snippet) ELSE COALESCE(app.chat_conversation.snippet, EXCLUDED.snippet) END,
       post_id = COALESCE(app.chat_conversation.post_id, EXCLUDED.post_id),
       post_text = COALESCE(app.chat_conversation.post_text, EXCLUDED.post_text),
       last_message_at = GREATEST(app.chat_conversation.last_message_at, EXCLUDED.last_message_at),
       -- Người gán / tag: chỉ lấy từ sự kiện không cũ hơn lần ghi trước (Pancake gửi webhook không theo thứ tự)
       assignee_ids = CASE WHEN ${NEWER} THEN COALESCE(EXCLUDED.assignee_ids, app.chat_conversation.assignee_ids) ELSE app.chat_conversation.assignee_ids END,
       tag_ids = CASE WHEN ${NEWER} THEN COALESCE(EXCLUDED.tag_ids, app.chat_conversation.tag_ids) ELSE app.chat_conversation.tag_ids END,
       meta_at = CASE WHEN ${NEWER} THEN COALESCE(EXCLUDED.meta_at, app.chat_conversation.meta_at) ELSE app.chat_conversation.meta_at END,
       updated_at = now()
     RETURNING id`,
    [channelId, c.externalId, c.type, c.customerExtId ?? null, c.pancakeCustomerId ?? null, c.customerName ?? null, c.email ?? null,
      c.snippet ?? null, c.postId ?? null, c.postText ?? null, messageAt ?? null, c.assigneeIds ? JSON.stringify(c.assigneeIds) : null, c.tagIds ? JSON.stringify(c.tagIds) : null, c.eventAt ?? null],
  );
  return row.id;
}

/**
 * Ghi 1 tin vào hội thoại (không trùng theo id tin). Tin mới của khách → tăng đếm, cập nhật
 * thời điểm tin cuối của khách, SĐT / email phát hiện được. Trả về true nếu là tin mới.
 */
export async function upsertMessage(q: Query, conversationId: string, m: ParsedMessage, sentById?: string): Promise<boolean> {
  const auto = !!m.auto && !sentById;
  const [ins] = await q<{ inserted: boolean }>(
    `INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, body, attachments, sent_at, sent_by_id, auto)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (conversation_id, external_id) DO UPDATE SET
       body = COALESCE(EXCLUDED.body, app.chat_message.body),
       attachments = COALESCE(EXCLUDED.attachments, app.chat_message.attachments),
       sent_by_id = COALESCE(app.chat_message.sent_by_id, EXCLUDED.sent_by_id),
       -- Tin gửi từ app: webhook báo lại không có tên nhân viên, vẫn là người trả lời
       auto = app.chat_message.auto AND EXCLUDED.auto
     RETURNING (xmax = 0) AS inserted`,
    [conversationId, m.externalId, m.fromCustomer, m.senderName ?? null, m.body ?? null, m.attachments ? JSON.stringify(m.attachments) : null, m.sentAt, sentById ?? null, auto],
  );
  const inserted = !!ins?.inserted;
  if (inserted && m.fromCustomer) {
    // SĐT: số có mã nước thay số đoán không có mã nước (khách gửi số thật sau)
    await q(
      `UPDATE app.chat_conversation SET customer_message_count = customer_message_count + 1,
         first_customer_message_at = LEAST(first_customer_message_at, $2::timestamptz),
         last_customer_message_at = GREATEST(last_customer_message_at, $2::timestamptz),
         phone = CASE WHEN phone IS NULL OR (phone NOT LIKE '+%' AND $3 LIKE '+%') THEN COALESCE($3, phone) ELSE phone END,
         email = COALESCE(${REAL_EMAIL("email")}, $4), updated_at = now()
       WHERE id = $1`,
      [conversationId, m.sentAt, bestPhone(m.phones) ?? null, m.emails[0] ?? null],
    );
  }
  // Có người trả lời khách (không tính tin tự động)
  if (!m.fromCustomer && !auto) await q("UPDATE app.chat_conversation SET last_reply_at = GREATEST(last_reply_at, $2::timestamptz) WHERE id = $1", [conversationId, m.sentAt]);
  // Khách bấm quảng cáo để nhắn → giữ quảng cáo gần nhất của hội thoại
  if (m.adId) {
    await q(
      `UPDATE app.chat_conversation SET ad_id = $2, ad_clicked_at = $3::timestamptz, updated_at = now()
        WHERE id = $1 AND (ad_clicked_at IS NULL OR ad_clicked_at <= $3::timestamptz)`,
      [conversationId, m.adId, m.sentAt],
    );
  }
  if (inserted) {
    await q("UPDATE app.chat_conversation SET last_message_at = GREATEST(last_message_at, $2::timestamptz), updated_at = now() WHERE id = $1", [conversationId, m.sentAt]);
  }
  return inserted;
}

/**
 * Khách vừa nhắn thêm vào hội thoại đã xử lý (không gọi khi tải lịch sử cũ):
 * - đã bỏ qua (trừ Rác), hoặc chuyến đang gắn đã đóng → về lại Mới; giữ request_id để biết là khách quay lại;
 * - có request → báo sales phụ trách, 1 thông báo chưa đọc / hội thoại.
 */
export async function customerWrote(q: Query, conversationId: string, m: Pick<ParsedMessage, "body" | "sentAt">): Promise<void> {
  await q(
    `UPDATE app.chat_conversation c SET status = 'NEW', ignored_reason = NULL, updated_at = now()
      WHERE c.id = $1 AND $2::timestamptz > c.handled_at AND (
        (c.status = 'IGNORED' AND c.ignored_reason IS DISTINCT FROM 'SPAM')
        OR (c.status IN ('LEAD','LINKED') AND NOT EXISTS (SELECT 1 FROM app.request r LEFT JOIN app.booking b ON b.id = r.booking_id WHERE r.id = c.request_id AND ${TRIP_OPEN("$2::timestamptz")})))`,
    [conversationId, m.sentAt],
  );
  const [c] = await q<{ customer_name: string | null; status: string; request_id: string | null; booking_id: string | null; sales_id: string | null }>(
    `SELECT c.customer_name, c.status, c.request_id, r.booking_id, u.id AS sales_id
       FROM app.chat_conversation c JOIN app.request r ON r.id = c.request_id LEFT JOIN app.booking b ON b.id = r.booking_id
       JOIN app.app_user u ON u.id = COALESCE(b.sales_id, r.sales_id) AND u.active
      WHERE c.id = $1 AND c.status <> 'IGNORED'`,
    [conversationId],
  );
  if (!c?.sales_id) return;
  const text = `${c.customer_name ?? "Khách"} ${c.status === "NEW" ? "quay lại, nhắn" : "nhắn"} trên Pancake: ${m.body ? `“${m.body.replace(/\s+/g, " ").slice(0, 120)}”` : "tệp đính kèm"}`;
  const link = chatLink(conversationId);
  const hit = await q(
    "UPDATE app.notification SET text = $3, created_at = now() WHERE user_id = $1 AND link = $2 AND read_at IS NULL RETURNING id",
    [c.sales_id, link, text],
  );
  if (!hit.length) await insertRow(q, "notification", { userId: c.sales_id, kind: "LEAD_ASSIGNED", requestId: c.request_id, bookingId: c.booking_id, text, link });
}
