import "server-only";
import { decryptSecret } from "../crypto";
import { sql } from "../data/sql";
import type { PancakeEventInfo } from "./pancake";

/** Trang tích hợp — KHÔNG bao giờ chứa token (chỉ 4 ký tự cuối) */
export interface IntegrationChannel {
  id: string;
  provider: "PANCAKE";
  pageId: string;
  name: string;
  platform?: string;
  hasToken: boolean;
  tokenHint?: string;
  hasWebhook: boolean;
  active: boolean;
  lastEventAt?: string;
  lastCheckAt?: string;
  lastCheckOk?: boolean;
  lastCheckError?: string;
  eventsToday: number;
  /** Số hội thoại đã nhận — có rồi thì trang chỉ ngừng dùng, không xoá */
  chats: number;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export async function listChannels(): Promise<IntegrationChannel[]> {
  const rows = await (await sql()).query<Record<string, unknown>>(
    `SELECT c.id, c.provider, c.page_id, c.name, c.platform, (c.token_enc IS NOT NULL) AS has_token, c.token_hint,
            (c.webhook_secret_hash IS NOT NULL) AS has_webhook, c.active, ${ts("c.last_event_at")} AS last_event_at,
            ${ts("c.last_check_at")} AS last_check_at, c.last_check_ok, c.last_check_error,
            (SELECT count(*)::int FROM app.chat_event e WHERE e.channel_id = c.id AND e.received_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh') AS events_today,
            (SELECT count(*)::int FROM app.chat_conversation v WHERE v.channel_id = c.id) AS chats
       FROM app.integration_channel c ORDER BY c.created_at`,
  );
  return rows.map((r) => ({
    id: String(r.id), provider: "PANCAKE", pageId: String(r.page_id), name: String(r.name), platform: (r.platform as string) ?? undefined,
    hasToken: !!r.has_token, tokenHint: (r.token_hint as string) ?? undefined, hasWebhook: !!r.has_webhook, active: !!r.active,
    lastEventAt: (r.last_event_at as string) ?? undefined, lastCheckAt: (r.last_check_at as string) ?? undefined,
    lastCheckOk: r.last_check_ok === null || r.last_check_ok === undefined ? undefined : !!r.last_check_ok,
    lastCheckError: (r.last_check_error as string) ?? undefined, eventsToday: Number(r.events_today ?? 0), chats: Number(r.chats ?? 0),
  }));
}

/** Token đã giải mã — chỉ dùng phía server để gọi API Pancake, không trả ra client / log */
export async function channelToken(id: string): Promise<{ pageId: string; token: string } | null> {
  const [r] = await (await sql()).query<{ page_id: string; token_enc: string | null }>("SELECT page_id, token_enc FROM app.integration_channel WHERE id = $1", [id]);
  if (!r?.token_enc) return null;
  return { pageId: r.page_id, token: decryptSecret(r.token_enc) };
}

/** Trang khớp mã bí mật webhook (đã băm) + page_id trong sự kiện */
export async function channelsForWebhook(secretHash: string): Promise<{ id: string; pageId: string; active: boolean }[]> {
  const rows = await (await sql()).query<{ id: string; page_id: string; active: boolean }>(
    "SELECT id, page_id, active FROM app.integration_channel WHERE webhook_secret_hash = $1",
    [secretHash],
  );
  return rows.map((r) => ({ id: r.id, pageId: r.page_id, active: r.active }));
}

/** Lưu sự kiện thô (bỏ qua nếu trùng); trả id nếu là sự kiện mới, null nếu trùng */
export async function recordEvent(channelId: string, info: PancakeEventInfo, payload: unknown): Promise<string | null> {
  const s = await sql();
  const rows = await s.query<{ id: string }>(
    `INSERT INTO app.chat_event (channel_id, event_type, dedupe_key, payload) VALUES ($1, $2, $3, $4)
     ON CONFLICT (channel_id, dedupe_key) DO NOTHING RETURNING id`,
    [channelId, info.eventType, info.dedupeKey, JSON.stringify(payload)],
  );
  await s.query("UPDATE app.integration_channel SET last_event_at = now() WHERE id = $1", [channelId]);
  return rows[0]?.id ?? null;
}
