import "server-only";
import { sql } from "../data/sql";
import { SILENT_HOURS, dayHoursSince } from "../inbox";
import { fetchPancakeMessages, storeMessages } from "./fetch-history";
import { pancakeConversationsUrl, parseConversationsResponse, redactToken } from "./pancake";
import { customerWrote, upsertConversation } from "./process";
import { channelToken } from "./store";

/**
 * Webhook Pancake dừng thì tin khách ngừng về mà không có lỗi nào hiện ra (Pancake tự tắt webhook khi lỗi nhiều — docs/INTEGRATIONS.md).
 * Hai việc ở đây: biết trang nào im lặng bất thường, và hỏi lại API Pancake để bù tin bị lỡ.
 */

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export interface ChannelHealth { id: string; name: string; lastEventAt?: string; silent: boolean }

/** Các trang đang dùng + trang nào im lặng bất thường (chỉ xét trang đã từng nhận tin qua webhook) */
export async function channelHealth(now = Date.now()): Promise<ChannelHealth[]> {
  try {
    const rows = await (await sql()).query<{ id: string; name: string; last: string | null; hook: boolean }>(
      `SELECT id, name, ${ts("last_event_at")} AS last, webhook_secret_hash IS NOT NULL AS hook FROM app.integration_channel WHERE active ORDER BY created_at`,
    );
    return rows.map((r) => ({ id: r.id, name: r.name, lastEventAt: r.last ?? undefined, silent: !!r.last && r.hook && dayHoursSince(r.last, now) >= SILENT_HOURS }));
  } catch {
    return [];
  }
}

/** Mỗi lượt chỉ tải chừng này hội thoại (API Pancake giới hạn 5 lần / giây / trang) — còn sót thì lượt sau tải tiếp */
const PER_RUN = 20;

/**
 * Bù tin bị lỡ: trang có token mà webhook im quá 30 phút → hỏi API các hội thoại vừa có tin, hội thoại thiếu / có tin mới hơn thì tải tin.
 * Gọi khi mở Pancake Leads (sau khi đã trả trang), mỗi trang tối đa 15 phút / lần. Trả về số tin mới.
 */
export async function catchUpChats(): Promise<number> {
  const s = await sql();
  // Giành lượt bằng UPDATE: nhiều người cùng mở trang thì chỉ một người gọi Pancake
  const due = await s.query<{ id: string; since: number }>(
    `UPDATE app.integration_channel c SET last_catchup_at = now()
       FROM (SELECT id, last_catchup_at AS prev FROM app.integration_channel
              WHERE active AND token_enc IS NOT NULL AND last_event_at < now() - interval '30 minutes'
                AND (last_catchup_at IS NULL OR last_catchup_at < now() - interval '15 minutes') FOR UPDATE SKIP LOCKED) o
      WHERE c.id = o.id
      RETURNING c.id, floor(extract(epoch FROM GREATEST(LEAST(c.last_event_at, COALESCE(o.prev, c.last_event_at)) - interval '10 minutes', now() - interval '7 days')))::bigint AS since`,
  );
  let added = 0;
  for (const c of due) {
    let ch: { pageId: string; token: string } | null;
    try {
      ch = await channelToken(c.id);
    } catch {
      continue; // preview / local không có khoá giải mã
    }
    if (!ch) continue;
    try {
      const res = await fetch(pancakeConversationsUrl(ch.pageId, ch.token, Number(c.since), Math.floor(Date.now() / 1000)), { signal: AbortSignal.timeout(15_000), cache: "no-store" });
      const list = parseConversationsResponse(await res.json().catch(() => null), ch.pageId);
      if (!res.ok || !list) throw new Error(`Pancake trả lỗi HTTP ${res.status}`);
      const known = new Map((await s.query<{ external_id: string; last: string | null }>(
        `SELECT external_id, ${ts("last_message_at")} AS last FROM app.chat_conversation WHERE channel_id = $1::uuid AND external_id = ANY($2::text[])`,
        [c.id, list.map((x) => x.conversation.externalId)],
      )).map((r) => [r.external_id, r.last]));
      const missed = list.filter((x) => { const last = known.get(x.conversation.externalId); return !last || Date.parse(x.updatedAt) - Date.parse(last) > 1000; }).slice(0, PER_RUN);
      for (const x of missed) {
        const got = await fetchPancakeMessages(ch, x.conversation.externalId, 1);
        if ("error" in got) continue;
        const id = await s.tx((q) => upsertConversation(q, c.id, x.conversation));
        added += await storeMessages(id, got.messages, false);
        // Như webhook: khách nhắn thêm thì báo sales / đưa hội thoại đã bỏ qua về Mới
        const last = got.messages.filter((m) => m.fromCustomer).sort((a, b) => b.sentAt.localeCompare(a.sentAt))[0];
        const before = known.get(x.conversation.externalId);
        if (last && before && last.sentAt > before) await s.tx((q) => customerWrote(q, id, last));
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (e) {
      await s.query("UPDATE app.integration_channel SET last_check_at = now(), last_check_ok = false, last_check_error = $2 WHERE id = $1", [c.id, redactToken(String(e).slice(0, 200), ch.token)]);
    }
  }
  return added;
}

/** Cron hằng ngày: trang im lặng cả ngày → báo Quản trị + Sales Manager (1 thông báo chưa đọc / trang) */
export async function alertSilentChannels(now = Date.now()): Promise<number> {
  const s = await sql();
  const silent = (await channelHealth(now)).filter((c) => c.lastEventAt && now - Date.parse(c.lastEventAt) > 86_400_000 && c.silent);
  for (const c of silent) {
    await s.query(
      `INSERT INTO app.notification (user_id, kind, text, link)
       SELECT u.id, 'LEAD_ASSIGNED', $1, l.link FROM app.app_user u, LATERAL (SELECT CASE WHEN u.role = 'ADMIN' THEN '/admin/integrations' ELSE '/leads' END AS link) l
        WHERE u.active AND u.role IN ('ADMIN', 'SALES_MANAGER') AND NOT EXISTS (SELECT 1 FROM app.notification n WHERE n.user_id = u.id AND n.link = l.link AND n.text = $1 AND n.read_at IS NULL)`,
      [`Trang ${c.name} không nhận được tin Pancake hơn 1 ngày — kiểm tra webhook`],
    );
  }
  return silent.length;
}
