import "server-only";
import { sql, type Query } from "../data/sql";
import { parseChatEvent, type ParsedMessage } from "./pancake";

/** Sự kiện đang ghi không cũ hơn lần ghi người gán / tag trước (thiếu thời điểm → coi như mới) */
const NEWER = "(EXCLUDED.meta_at IS NULL OR app.chat_conversation.meta_at IS NULL OR EXCLUDED.meta_at >= app.chat_conversation.meta_at)";

/** Tin của sự kiện không cũ hơn tin cuối đã lưu (webhook đến không theo thứ tự) → đoạn tin cuối mới được ghi đè */
const LATEST = "(EXCLUDED.last_message_at IS NULL OR app.chat_conversation.last_message_at IS NULL OR EXCLUDED.last_message_at >= app.chat_conversation.last_message_at)";

/** Email đã lưu, coi email giả của Facebook / Instagram ("<số>@facebook.com", xem isPlaceholderEmail) như trống */
const REAL_EMAIL = (col: string) => `NULLIF(${col}, CASE WHEN ${col} ~* '^[0-9]+@(facebook|instagram|messenger)\\.com$' THEN ${col} END)`;

/**
 * Dựng hội thoại + tin nhắn từ sự kiện webhook chưa xử lý (app.chat_event).
 * Gọi ngay sau khi nhận webhook (1 sự kiện) và khi mở trang Lead (xử lý phần tồn).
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
      const payload = typeof ev.payload === "string" ? JSON.parse(ev.payload) : ev.payload;
      const parsed = parseChatEvent(payload);
      if (parsed) {
        await s.tx(async (q) => {
          const c = parsed.conversation;
          const m = parsed.message;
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
            [ev.channel_id, c.externalId, c.type, c.customerExtId ?? null, c.pancakeCustomerId ?? null, c.customerName ?? null, c.email ?? null,
              c.snippet ?? null, c.postId ?? null, c.postText ?? null, m?.sentAt ?? null, c.assigneeIds ? JSON.stringify(c.assigneeIds) : null, c.tagIds ? JSON.stringify(c.tagIds) : null, c.eventAt ?? null],
          );
          if (m) await upsertMessage(q, row.id, m);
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

/**
 * Ghi 1 tin vào hội thoại (không trùng theo id tin). Tin mới của khách → tăng đếm, cập nhật
 * thời điểm tin cuối của khách, SĐT / email phát hiện được. Trả về true nếu là tin mới.
 */
export async function upsertMessage(q: Query, conversationId: string, m: ParsedMessage, sentById?: string): Promise<boolean> {
  const [ins] = await q<{ inserted: boolean }>(
    `INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, body, attachments, sent_at, sent_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (conversation_id, external_id) DO UPDATE SET
       body = COALESCE(EXCLUDED.body, app.chat_message.body),
       attachments = COALESCE(EXCLUDED.attachments, app.chat_message.attachments),
       sent_by_id = COALESCE(app.chat_message.sent_by_id, EXCLUDED.sent_by_id)
     RETURNING (xmax = 0) AS inserted`,
    [conversationId, m.externalId, m.fromCustomer, m.senderName ?? null, m.body ?? null, m.attachments ? JSON.stringify(m.attachments) : null, m.sentAt, sentById ?? null],
  );
  const inserted = !!ins?.inserted;
  if (inserted && m.fromCustomer) {
    await q(
      `UPDATE app.chat_conversation SET customer_message_count = customer_message_count + 1,
         last_customer_message_at = GREATEST(last_customer_message_at, $2::timestamptz),
         phone = COALESCE(phone, $3), email = COALESCE(${REAL_EMAIL("email")}, $4), updated_at = now()
       WHERE id = $1`,
      [conversationId, m.sentAt, m.phones[0] ?? null, m.emails[0] ?? null],
    );
  }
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
