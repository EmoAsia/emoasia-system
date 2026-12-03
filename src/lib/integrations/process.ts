import "server-only";
import { sql } from "../data/sql";
import { parseChatEvent } from "./pancake";

/**
 * Dựng hội thoại + tin nhắn từ sự kiện webhook chưa xử lý (app.chat_event).
 * Gọi ngay sau khi nhận webhook (1 sự kiện) và khi mở trang Lead (xử lý phần tồn).
 * Mỗi sự kiện xử lý 1 lần (processed_at); lỗi ghi vào `error`, không chặn sự kiện khác.
 */
export async function processChatEvents(opts: { ids?: string[]; limit?: number } = {}): Promise<number> {
  const s = await sql();
  const events = await s.query<{ id: string; channel_id: string; payload: unknown }>(
    `SELECT e.id, e.channel_id, e.payload FROM app.chat_event e
      WHERE e.processed_at IS NULL ${opts.ids ? "AND e.id = ANY($1::uuid[])" : ""}
      ORDER BY e.received_at LIMIT ${Math.min(opts.limit ?? 200, 1000)}`,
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
            `INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_ext_id, pancake_customer_id, customer_name, email, snippet, post_id, post_text, last_message_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (channel_id, external_id) DO UPDATE SET
               type = EXCLUDED.type,
               customer_ext_id = COALESCE(app.chat_conversation.customer_ext_id, EXCLUDED.customer_ext_id),
               pancake_customer_id = COALESCE(EXCLUDED.pancake_customer_id, app.chat_conversation.pancake_customer_id),
               customer_name = COALESCE(EXCLUDED.customer_name, app.chat_conversation.customer_name),
               email = COALESCE(app.chat_conversation.email, EXCLUDED.email),
               snippet = COALESCE(EXCLUDED.snippet, app.chat_conversation.snippet),
               post_id = COALESCE(app.chat_conversation.post_id, EXCLUDED.post_id),
               post_text = COALESCE(app.chat_conversation.post_text, EXCLUDED.post_text),
               last_message_at = GREATEST(app.chat_conversation.last_message_at, EXCLUDED.last_message_at),
               updated_at = now()
             RETURNING id`,
            [ev.channel_id, c.externalId, c.type, c.customerExtId ?? null, c.pancakeCustomerId ?? null, c.customerName ?? null, c.email ?? null,
              c.snippet ?? null, c.postId ?? null, c.postText ?? null, m?.sentAt ?? null],
          );
          if (m) {
            const [ins] = await q<{ inserted: boolean }>(
              `INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, body, attachments, sent_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (conversation_id, external_id) DO UPDATE SET body = EXCLUDED.body, attachments = EXCLUDED.attachments
               RETURNING (xmax = 0) AS inserted`,
              [row.id, m.externalId, m.fromCustomer, m.senderName ?? null, m.body ?? null, m.attachments ? JSON.stringify(m.attachments) : null, m.sentAt],
            );
            if (ins?.inserted && m.fromCustomer) {
              await q(
                `UPDATE app.chat_conversation SET customer_message_count = customer_message_count + 1,
                   last_customer_message_at = GREATEST(last_customer_message_at, $2::timestamptz),
                   phone = COALESCE(phone, $3), email = COALESCE(email, $4), updated_at = now()
                 WHERE id = $1`,
                [row.id, m.sentAt, m.phones[0] ?? null, m.emails[0] ?? null],
              );
            }
          }
        });
      }
      await s.query("UPDATE app.chat_event SET processed_at = now(), error = NULL WHERE id = $1", [ev.id]);
      n++;
    } catch (e) {
      await s.query("UPDATE app.chat_event SET processed_at = now(), error = $2 WHERE id = $1", [ev.id, String(e).slice(0, 500)]);
    }
  }
  return n;
}
