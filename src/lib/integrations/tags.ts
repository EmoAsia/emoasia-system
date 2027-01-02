import "server-only";
import { sql } from "../data/sql";
import { guessTagGroup, isTagGroup, sortTags, type ChatTag } from "../domain/chat-tags";
import { pancakeTagsUrl, parseTagsResponse } from "./pancake";
import { channelToken } from "./store";

export type { ChatTag };

/**
 * Tải danh sách tag (tên / màu) của các trang qua Pancake API, lưu vào app.pancake_tag.
 * Mỗi trang tải lại khi chưa tải lần nào, đã quá 6 giờ, hoặc có hội thoại gắn mã tag chưa biết tên (cách lần trước ≥ 10 phút).
 * Gọi khi mở trang Pancake chat; lỗi (chưa có token / không giải mã được / Pancake lỗi) thì bỏ qua.
 */
export async function refreshPancakeTags(): Promise<number> {
  const s = await sql();
  const channels = await s.query<{ id: string }>(
    `SELECT ch.id FROM app.integration_channel ch
      WHERE ch.token_enc IS NOT NULL AND ch.active
        AND (ch.tags_synced_at IS NULL OR ch.tags_synced_at < now() - interval '6 hours'
          OR (ch.tags_synced_at < now() - interval '10 minutes' AND EXISTS (
                SELECT 1 FROM app.chat_conversation c, jsonb_array_elements_text(COALESCE(c.tag_ids, '[]'::jsonb)) x
                 WHERE c.channel_id = ch.id AND x ~ '^[0-9]+$'
                   AND NOT EXISTS (SELECT 1 FROM app.pancake_tag t WHERE t.channel_id = ch.id AND t.id = x::int))))`,
  );
  let n = 0;
  for (const { id: channelId } of channels) {
    let ch: { pageId: string; token: string } | null;
    try {
      ch = await channelToken(channelId);
    } catch {
      // Môi trường không có khoá giải mã (preview / local): không đánh dấu đã tải, để Production vẫn tải được (chung database)
      continue;
    }
    if (!ch) continue;
    // Đánh dấu trước khi gọi Pancake: lỗi cũng không gọi lại mỗi lần tải trang
    await s.query("UPDATE app.integration_channel SET tags_synced_at = now() WHERE id = $1", [channelId]);
    try {
      const res = await fetch(pancakeTagsUrl(ch.pageId, ch.token), { signal: AbortSignal.timeout(8_000), cache: "no-store" });
      if (!res.ok) continue;
      const tags = parseTagsResponse(await res.json());
      if (!tags) continue;
      await s.tx(async (q) => {
        for (const [i, t] of tags.entries()) {
          await q(
            `INSERT INTO app.pancake_tag (channel_id, id, text, color, position, removed, synced_at) VALUES ($1, $2, $3, $4, $5, false, now())
             ON CONFLICT (channel_id, id) DO UPDATE SET text = EXCLUDED.text, color = EXCLUDED.color, position = EXCLUDED.position, removed = false, synced_at = now()`,
            [channelId, t.id, t.text, t.color ?? null, i],
          );
        }
        // Tag không còn trên trang: giữ tên cũ, đánh dấu đã xoá
        await q("UPDATE app.pancake_tag SET removed = true WHERE channel_id = $1 AND NOT (id = ANY($2::int[]))", [channelId, tags.map((t) => t.id)]);
        // Mã tag hội thoại còn giữ nhưng trang không còn (xoá trước lần tải đầu): ghi là đã xoá, để không tải lại mỗi 10 phút
        await q(
          `INSERT INTO app.pancake_tag (channel_id, id, text, removed)
           SELECT DISTINCT $1::uuid, x::int, '#' || x, true FROM app.chat_conversation c, jsonb_array_elements_text(COALESCE(c.tag_ids, '[]'::jsonb)) x
            WHERE c.channel_id = $1::uuid AND x ~ '^[0-9]+$'
           ON CONFLICT (channel_id, id) DO NOTHING`,
          [channelId],
        );
      });
      n += tags.length;
    } catch {
      // Pancake lỗi / hết giờ → thử lại lần sau (sau 10 phút nếu còn tag chưa biết tên)
    }
  }
  return n;
}

/** Bảng tra tag theo trang: Map<channel_id, Map<mã tag, tag>> (rỗng nếu chưa có bảng) */
export async function pancakeTagMap(): Promise<Map<string, Map<number, ChatTag & { removed: boolean }>>> {
  try {
    const rows = await (await sql()).query<{ channel_id: string; id: number; text: string; color: string | null; grp: string | null; position: number | null; removed: boolean }>(
      "SELECT channel_id, id, text, color, grp, position, removed FROM app.pancake_tag",
    );
    const out = new Map<string, Map<number, ChatTag & { removed: boolean }>>();
    for (const r of rows) {
      const m = out.get(r.channel_id) ?? new Map();
      m.set(Number(r.id), { id: Number(r.id), text: r.text, color: r.color ?? undefined, group: isTagGroup(r.grp) ? r.grp : guessTagGroup(r.text), position: r.position ?? undefined, removed: !!r.removed });
      out.set(r.channel_id, m);
    }
    return out;
  } catch {
    return new Map();
  }
}

/** tag_ids (jsonb) của hội thoại → tag có tên (bỏ tag đã xoá trên trang / chưa biết tên) */
export function resolveTags(raw: unknown, byId: Map<number, ChatTag & { removed: boolean }> | undefined): ChatTag[] {
  const list = typeof raw === "string" ? safeJson(raw) : raw;
  if (!Array.isArray(list) || !byId) return [];
  const out: ChatTag[] = [];
  for (const v of list) {
    const t = byId.get(Number(v));
    if (t && !t.removed && !out.some((x) => x.id === t.id)) out.push(bare(t));
  }
  return out;
}

const bare = ({ id, text, color, group, position }: ChatTag): ChatTag => ({ id, text, color, group, position });
/** Tag đang dùng của trang, xếp theo nhóm (thanh tag ở khung chat) */
export const tagOptions = (byId: Map<number, ChatTag & { removed: boolean }> | undefined): ChatTag[] =>
  sortTags([...(byId?.values() ?? [])].filter((t) => !t.removed).map(bare));
/** Tag của mọi trang, trùng tên gộp 1 (bộ lọc ở Pancake Leads lọc theo tên) */
export function allTagOptions(map: Awaited<ReturnType<typeof pancakeTagMap>>): ChatTag[] {
  const byText = new Map<string, ChatTag>();
  for (const ch of map.values()) for (const t of tagOptions(ch)) if (!byText.has(t.text)) byText.set(t.text, t);
  return sortTags([...byText.values()]);
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
