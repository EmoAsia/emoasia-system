import "server-only";
import { sql } from "../data/sql";
import { pancakeMessagesUrl, parseMessagesResponse, redactToken, type ParsedMessage } from "./pancake";
import { upsertMessage } from "./process";
import { channelToken } from "./store";

/** Tải tin của 1 hội thoại từ API Pancake (`pages` trang × 30 tin, mới → cũ); lỗi → { error } */
export async function fetchPancakeMessages(ch: { pageId: string; token: string }, externalId: string, pages = 10): Promise<{ messages: ParsedMessage[] } | { error: string; status?: number }> {
  const all = new Map<string, ParsedMessage>();
  try {
    for (let page = 0; page < pages; page++) {
      const res = await fetch(pancakeMessagesUrl(ch.pageId, externalId, ch.token, all.size || undefined), {
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) return { error: `Pancake trả lỗi HTTP ${res.status}`, status: res.status };
      const body = await res.json();
      // Pancake báo lỗi bằng HTTP 200 + success: false → không coi là hội thoại trống
      if (!Array.isArray(body?.messages)) return { error: redactToken(`Pancake trả lỗi: ${String(body?.message ?? "không có danh sách tin").slice(0, 200)}`, ch.token) };
      const list = parseMessagesResponse(body, ch.pageId);
      const before = all.size;
      for (const m of list) all.set(m.externalId, m);
      if (list.length < 30 || all.size === before) break;
      await new Promise((r) => setTimeout(r, 250)); // giới hạn 5 lần / giây / trang
    }
  } catch (e) {
    return { error: `Không tải được: ${redactToken(String(e).slice(0, 200), ch.token)}` };
  }
  return { messages: [...all.values()] };
}

/**
 * Ghi tin vào hội thoại + tính lại số tin / thời điểm tin cuối; trả về số tin mới. `full`: đã tải hết lịch sử (hiện "Tải lại" thay "Tải tin cũ").
 * `quiet`: giữ `updated_at` — tải hàng loạt mà đổi thì mọi trang Pancake Leads đang mở tải lại liên tục.
 */
export async function storeMessages(conversationId: string, messages: ParsedMessage[], full = true, quiet = false): Promise<number> {
  return (await sql()).tx(async (q) => {
    const [was] = quiet ? await q<{ at: string }>("SELECT updated_at::text AS at FROM app.chat_conversation WHERE id = $1 FOR UPDATE", [conversationId]) : [];
    let n = 0;
    for (const m of messages) if (await upsertMessage(q, conversationId, m)) n++;
    await q(
      `UPDATE app.chat_conversation SET ${full ? "history_synced_at = now()," : ""} updated_at = COALESCE($2::timestamptz, now()),
         customer_message_count = (SELECT count(*) FROM app.chat_message WHERE conversation_id = $1 AND from_customer),
         first_customer_message_at = (SELECT min(sent_at) FROM app.chat_message WHERE conversation_id = $1 AND from_customer),
         last_customer_message_at = (SELECT max(sent_at) FROM app.chat_message WHERE conversation_id = $1 AND from_customer),
         last_message_at = (SELECT max(sent_at) FROM app.chat_message WHERE conversation_id = $1)
       WHERE id = $1`,
      [conversationId, was?.at ?? null],
    );
    return n;
  });
}

/**
 * Hội thoại chưa tải tin cũ (webhook chỉ có tin từ lúc nối Pancake) → tải như nút "Tải tin cũ từ Pancake", dùng trước khi hỏi AI.
 * Trả true khi có thêm tin. Không tải được (máy không có khoá giải mã token, Pancake lỗi) thì đọc phần đang có.
 */
export async function ensureHistory(c: { id: string; externalId: string; historySyncedAt?: string }): Promise<boolean> {
  if (c.historySyncedAt) return false;
  try {
    const [r] = await (await sql()).query<{ channel_id: string }>("SELECT channel_id FROM app.chat_conversation WHERE id = $1::uuid", [c.id]);
    const ch = r && (await channelToken(r.channel_id));
    if (!ch) return false;
    const got = await fetchPancakeMessages(ch, c.externalId);
    if ("error" in got) return false;
    return (await storeMessages(c.id, got.messages)) > 0;
  } catch {
    return false;
  }
}
