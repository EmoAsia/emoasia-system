import "server-only";
import { createHash } from "node:crypto";
import { chatConversations } from "../integrations/chat";
import { sql } from "./sql";

/** Ảnh / PDF khách gửi trong chat Pancake của một request. `key` theo tin nhắn; `urlKey` đổi khi tải lại lịch sử cho link mới */
export interface ChatDoc { key: string; urlKey: string; url: string; sentAt: string }

const isDoc = (a: { type?: string; name?: string }) => (a.type ? /^(photo|image)$/i.test(a.type) : /\.(pdf|jpe?g|png|webp)$/i.test(a.name ?? ""));

/**
 * Chỉ lấy tin của khách, mới trước (hộ chiếu thường gửi lúc chốt). Khách quay lại: bỏ phần tin của chuyến trước,
 * không thì hộ chiếu người đi chuyến cũ vào nhầm đoàn này. `undefined` = request chưa gắn hội thoại nào.
 */
export async function chatDocs(requestId: string): Promise<ChatDoc[] | undefined> {
  const convs = await chatConversations({ requestId });
  if (!convs.length) return undefined;
  const from = new Map((await (await sql()).query<{ id: string; from: string }>(
    `SELECT o.conversation_id AS id, to_char(max(o.until) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "from"
       FROM app.chat_conversation_request o LEFT JOIN app.chat_conversation_request l ON l.conversation_id = o.conversation_id AND l.request_id = $1::uuid
      WHERE o.conversation_id = ANY($2::uuid[]) AND o.request_id <> $1::uuid AND o.until IS NOT NULL AND (l.until IS NULL OR o.until < l.until)
      GROUP BY 1`, [requestId, convs.map((c) => c.id)],
  )).map((x) => [x.id, x.from]));
  return convs.flatMap((c) => c.messages.filter((m) => m.fromCustomer && m.sentAt >= (from.get(c.id) ?? "")).flatMap((m) =>
    m.attachments.flatMap((a, i) => {
      if (!a.url || !isDoc(a)) return [];
      const key = `chat:${m.id}:${i}`;
      return [{ key, urlKey: `${key}:${createHash("sha256").update(a.url).digest("hex").slice(0, 12)}`, url: a.url, sentAt: m.sentAt }];
    }),
  )).sort((x, y) => y.sentAt.localeCompare(x.sentAt));
}
