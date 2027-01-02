import "server-only";
import { sql, type Query } from "../data/sql";
import { fetchPancakeMessages, storeMessages } from "./fetch-history";
import { nextConversationPage } from "./conversation-pages";
import { redactToken } from "./pancake";
import { upsertConversation } from "./process";
import { channelToken } from "./store";

/**
 * Tải chat cũ từ Pancake: (1) tin cũ của hội thoại đang có, (2) hội thoại từ `from_at` về trước đây chưa có trong app, kèm tin.
 * Chạy từng đợt ngắn sau webhook / khi mở trang Tích hợp; mỗi trang chỉ một nơi chạy (lease_until), dừng giữa chừng thì đợt sau làm tiếp.
 */

/** Mỗi đợt chạy chừng này; giữ lượt lâu hơn một chút để đợt bị ngắt giữa chừng tự nhả */
const TICK_MS = 50_000;
const LEASE = "interval '100 seconds'";
/** API Pancake: 5 lần gọi / giây / trang — chừa chỗ cho người đang dùng app */
const GAP_MS = 250;
const MAX_TRIES = 5;
/** Từng này lần lỗi liên tiếp (cách nhau 5 phút) thì dừng hẳn, chờ người xem */
const MAX_FAILS = 12;
/** Khách nhắn trong từng này ngày thì vẫn là việc cần xử lý (tab Chờ trả lời), lâu hơn là chat cũ */
const RECENT = "interval '7 days'";
/** Supabase gói Free giới hạn 500 MB, quá thì database chỉ còn đọc: dừng trước ngưỡng. Nâng gói thì đặt CHAT_HISTORY_MAX_DB_MB */
export const maxDbMb = () => Number(process.env.CHAT_HISTORY_MAX_DB_MB) || 400;

export type HistoryStatus = "RUNNING" | "PAUSED" | "DONE" | "ERROR";
export interface HistoryJob {
  channelId: string;
  fromAt: string;
  status: HistoryStatus;
  cursorAt?: string;
  listed: boolean;
  added: number;
  messages: number;
  /** Hội thoại còn chờ tải tin */
  pending: number;
  lastError?: string;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const PENDING = `history_synced_at IS NULL AND history_tries < ${MAX_TRIES}`;

export async function historyJobs(): Promise<HistoryJob[]> {
  const rows = await (await sql()).query(
    `SELECT j.channel_id, ${ts("j.from_at")} AS from_at, j.status, ${ts("j.cursor_at")} AS cursor_at, j.listed, j.added, j.messages, j.last_error,
            (SELECT count(*)::int FROM app.chat_conversation c WHERE c.channel_id = j.channel_id AND ${PENDING}) AS pending
       FROM app.chat_history_job j`,
  );
  return rows.map((r) => ({
    channelId: String(r.channel_id), fromAt: String(r.from_at), status: r.status as HistoryStatus, cursorAt: (r.cursor_at as string) ?? undefined, listed: !!r.listed,
    added: Number(r.added), messages: Number(r.messages), pending: Number(r.pending), lastError: (r.last_error as string) ?? undefined,
  }));
}

/** Bắt đầu, hoặc chạy tiếp. Chọn ngày xa hơn lần trước thì đi tiếp từ chỗ đã tới, không làm lại từ đầu */
export async function startHistory(channelId: string, fromAt: string, userId: string): Promise<void> {
  const s = await sql();
  await s.query(`UPDATE app.chat_conversation SET history_tries = 0 WHERE channel_id = $1::uuid AND history_synced_at IS NULL AND history_tries > 0`, [channelId]);
  await s.query(
    `INSERT INTO app.chat_history_job (channel_id, from_at, started_by_id) VALUES ($1::uuid, $2::timestamptz, $3::uuid)
     ON CONFLICT (channel_id) DO UPDATE SET from_at = EXCLUDED.from_at, status = 'RUNNING', started_by_id = EXCLUDED.started_by_id,
       listed = false, fails = 0, last_error = NULL, next_at = now(), updated_at = now()`,
    [channelId, fromAt, userId],
  );
}

export async function pauseHistory(channelId: string): Promise<boolean> {
  const rows = await (await sql()).query("UPDATE app.chat_history_job SET status = 'PAUSED', updated_at = now() WHERE channel_id = $1::uuid AND status = 'RUNNING' RETURNING channel_id", [channelId]);
  return rows.length > 0;
}

interface JobRow { channel_id: string; from_at: string; cursor_at: string | null; anchors: unknown; listed: boolean }
type Channel = { pageId: string; token: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Chạy một đợt cho một trang đang chờ; trả về số hội thoại đã tải tin. Không có việc / đang có nơi khác chạy → 0 */
export async function runChatHistory(opts: { budgetMs?: number; gapMs?: number } = {}): Promise<number> {
  const s = await sql();
  const [job] = await s.query<JobRow>(
    `UPDATE app.chat_history_job SET lease_until = now() + ${LEASE}, updated_at = now()
      WHERE channel_id = (SELECT j.channel_id FROM app.chat_history_job j JOIN app.integration_channel c ON c.id = j.channel_id
                           WHERE j.status = 'RUNNING' AND j.next_at <= now() AND (j.lease_until IS NULL OR j.lease_until < now()) AND c.active AND c.token_enc IS NOT NULL
                             -- Danh bạ chạy trước, hai việc cùng gọi dễ quá 5 lần / giây
                             AND NOT EXISTS (SELECT 1 FROM app.chat_directory_job x WHERE x.channel_id = j.channel_id AND x.status = 'RUNNING' AND x.next_at <= now())
                           ORDER BY j.updated_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
      RETURNING channel_id, ${ts("from_at")} AS from_at, ${ts("cursor_at")} AS cursor_at, anchors, listed`,
  );
  if (!job) return 0;
  const id = job.channel_id;
  let ch: Channel | null = null;
  try {
    ch = await channelToken(id);
  } catch {
    /* preview / local không có khoá giải mã */
  }
  if (!ch) {
    await s.query("UPDATE app.chat_history_job SET lease_until = NULL, next_at = now() + interval '5 minutes' WHERE channel_id = $1::uuid", [id]);
    return 0;
  }

  const gap = opts.gapMs ?? GAP_MS;
  const end = Date.now() + (opts.budgetMs ?? TICK_MS);
  let done = 0, failed = 0;
  try {
    const [size] = await s.query<{ mb: number }>("SELECT (pg_database_size(current_database()) / 1048576)::int AS mb");
    if (Number(size.mb) >= maxDbMb()) {
      await s.query("UPDATE app.chat_history_job SET status = 'PAUSED', last_error = $2 WHERE channel_id = $1::uuid AND status = 'RUNNING'", [id, `Database đã dùng ${size.mb} MB, dừng ở ngưỡng ${maxDbMb()} MB để app không bị khoá ghi`]);
      return 0;
    }
    while (Date.now() < end) {
      const [still] = await s.query("SELECT 1 FROM app.chat_history_job WHERE channel_id = $1::uuid AND status = 'RUNNING'", [id]);
      if (!still) break; // vừa bấm dừng
      const queue = await s.query<{ id: string; external_id: string }>(
        `SELECT id, external_id FROM app.chat_conversation WHERE channel_id = $1::uuid AND ${PENDING} ORDER BY history_tries, last_message_at DESC NULLS LAST LIMIT 10`,
        [id],
      );
      if (!queue.length) {
        if (job.listed) {
          await s.query("UPDATE app.chat_history_job SET status = 'DONE' WHERE channel_id = $1::uuid AND status = 'RUNNING'", [id]);
          break;
        }
        await listPage(job, ch, gap);
        await sleep(gap);
        continue;
      }
      for (const c of queue) {
        if (Date.now() >= end) break;
        const got = await fetchPancakeMessages(ch, c.external_id);
        await sleep(gap);
        if ("error" in got) {
          await s.query("UPDATE app.chat_conversation SET history_tries = history_tries + 1 WHERE id = $1::uuid", [c.id]);
          // Một hội thoại lỗi thì bỏ qua; lỗi liền 3 cái hoặc bị giới hạn tốc độ là do Pancake / token → nghỉ
          if (++failed >= 3 || got.status === 429) throw new Error(got.error);
          continue;
        }
        failed = 0;
        const n = await storeMessages(c.id, got.messages, true, true);
        await settle(c.id);
        await s.query("UPDATE app.chat_history_job SET messages = messages + $2, fails = 0, last_error = NULL WHERE channel_id = $1::uuid", [id, n]);
        done++;
      }
    }
  } catch (e) {
    await s.query(
      `UPDATE app.chat_history_job SET fails = fails + 1, last_error = $2, next_at = now() + interval '5 minutes',
              status = CASE WHEN status = 'RUNNING' AND fails + 1 >= ${MAX_FAILS} THEN 'ERROR' ELSE status END WHERE channel_id = $1::uuid`,
      [id, redactToken(String(e instanceof Error ? e.message : e).slice(0, 300), ch.token)],
    );
  } finally {
    await s.query("UPDATE app.chat_history_job SET lease_until = NULL, updated_at = now() WHERE channel_id = $1::uuid", [id]);
  }
  return done;
}

/** Tải xong tin mới biết khách nhắn lần cuối khi nào: hội thoại còn mới (app bị lỡ) thì về hàng chờ, không nằm lẫn trong chat cũ */
async function settle(conversationId: string): Promise<void> {
  await (await sql()).query(
    `UPDATE app.chat_conversation SET status = 'NEW', ignored_reason = NULL, handled_at = NULL, updated_at = now()
      WHERE id = $1::uuid AND status = 'IGNORED' AND ignored_reason = 'OLD' AND last_customer_message_at > now() - ${RECENT}`,
    [conversationId],
  );
}

/** Lật một trang danh sách, thêm hội thoại app chưa có */
async function listPage(job: JobRow, ch: Channel, gapMs: number): Promise<void> {
  const s = await sql();
  const { items, next, cursorAt, end } = await nextConversationPage(job, ch, gapMs);
  const known = new Set((await s.query<{ external_id: string }>(
    "SELECT external_id FROM app.chat_conversation WHERE channel_id = $1::uuid AND external_id = ANY($2::text[])",
    [job.channel_id, items.map((x) => x.conversation.externalId)],
  )).map((r) => r.external_id));
  const fresh = items.filter((x) => !known.has(x.conversation.externalId));
  await s.tx(async (q) => {
    let n = 0;
    for (const x of fresh) if (await addOld(q, job.channel_id, x)) n++;
    await q(
      `UPDATE app.chat_history_job SET added = added + $2, cursor_at = LEAST(cursor_at, $3::timestamptz), anchors = $4::jsonb, listed = $5, fails = 0, last_error = NULL WHERE channel_id = $1::uuid`,
      [job.channel_id, n, cursorAt ?? null, JSON.stringify(next), end],
    );
  });
  Object.assign(job, { listed: end, anchors: next, cursor_at: cursorAt ?? job.cursor_at });
}

/** Hội thoại cũ vào thẳng tab Bỏ qua, lý do Chat cũ: không báo ai, không tính là lead mới. Webhook vừa tạo trước đó thì giữ nguyên */
async function addOld(q: Query, channelId: string, x: { conversation: Parameters<typeof upsertConversation>[2]; updatedAt: string }): Promise<boolean> {
  const id = await upsertConversation(q, channelId, x.conversation, x.updatedAt);
  const rows = await q(
    `UPDATE app.chat_conversation SET status = 'IGNORED', ignored_reason = 'OLD', handled_at = $2::timestamptz, updated_at = $2::timestamptz
      WHERE id = $1::uuid AND created_at = now() AND customer_message_count = 0 RETURNING id`,
    [id, x.updatedAt],
  );
  return rows.length > 0;
}
