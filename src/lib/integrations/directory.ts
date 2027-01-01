import "server-only";
import { sql } from "../data/sql";
import { nextConversationPage, type PageCursor } from "./conversation-pages";
import { fetchPancakeMessages, storeMessages } from "./fetch-history";
import { maxDbMb, type HistoryStatus } from "./history-job";
import { nameKey, parsePancakeConversationRef, redactToken } from "./pancake";
import { channelToken } from "./store";

/**
 * Danh bạ hội thoại Pancake: tên + mã của hội thoại cũ chưa có trong app (không kèm tin). Tìm theo tên ra rồi tải đúng cuộc đó (`openPancakeChat`).
 */
const TICK_MS = 50_000;
const GAP_MS = 250;
const MAX_FAILS = 12;
const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export interface DirectoryJob { channelId: string; fromAt: string; status: HistoryStatus; cursorAt?: string; count: number; lastError?: string }

export async function directoryJobs(): Promise<DirectoryJob[]> {
  const rows = await (await sql()).query(
    `SELECT j.channel_id, ${ts("j.from_at")} AS from_at, j.status, ${ts("j.cursor_at")} AS cursor_at, j.last_error,
            (SELECT count(*)::int FROM app.chat_directory d WHERE d.channel_id = j.channel_id) AS n FROM app.chat_directory_job j`,
  );
  return rows.map((r) => ({ channelId: String(r.channel_id), fromAt: String(r.from_at), status: r.status as HistoryStatus, cursorAt: (r.cursor_at as string) ?? undefined, count: Number(r.n), lastError: (r.last_error as string) ?? undefined }));
}

/** Bắt đầu, hoặc đi tiếp tới ngày xa hơn */
export async function startDirectory(channelId: string, fromAt: string): Promise<void> {
  await (await sql()).query(
    `INSERT INTO app.chat_directory_job (channel_id, from_at) VALUES ($1::uuid, $2::timestamptz)
     ON CONFLICT (channel_id) DO UPDATE SET from_at = EXCLUDED.from_at, status = 'RUNNING', fails = 0, last_error = NULL, next_at = now(), updated_at = now()`,
    [channelId, fromAt],
  );
}

/** Chạy một đợt (sau webhook, khi mở trang Tích hợp); trả về số trang đã lật */
export async function runChatDirectory(opts: { budgetMs?: number; gapMs?: number } = {}): Promise<number> {
  const s = await sql();
  const [job] = await s.query<PageCursor & { channel_id: string }>(
    `UPDATE app.chat_directory_job SET lease_until = now() + interval '100 seconds', updated_at = now()
      WHERE channel_id = (SELECT j.channel_id FROM app.chat_directory_job j JOIN app.integration_channel c ON c.id = j.channel_id
                           WHERE j.status = 'RUNNING' AND j.next_at <= now() AND (j.lease_until IS NULL OR j.lease_until < now()) AND c.active AND c.token_enc IS NOT NULL
                           ORDER BY j.updated_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
      RETURNING channel_id, ${ts("from_at")} AS from_at, ${ts("cursor_at")} AS cursor_at, anchors`,
  );
  if (!job) return 0;
  const id = job.channel_id, gap = opts.gapMs ?? GAP_MS, end = Date.now() + (opts.budgetMs ?? TICK_MS);
  let pages = 0, token = "";
  try {
    const ch = await channelToken(id).catch(() => null);
    if (!ch) {
      await s.query("UPDATE app.chat_directory_job SET next_at = now() + interval '5 minutes' WHERE channel_id = $1::uuid", [id]);
      return 0;
    }
    token = ch.token;
    const [size] = await s.query<{ mb: number }>("SELECT (pg_database_size(current_database()) / 1048576)::int AS mb");
    if (Number(size.mb) >= maxDbMb()) {
      await s.query("UPDATE app.chat_directory_job SET status = 'PAUSED', last_error = $2 WHERE channel_id = $1::uuid", [id, `Database đã dùng ${size.mb} MB, dừng ở ngưỡng ${maxDbMb()} MB`]);
      return 0;
    }
    while (Date.now() < end) {
      const p = await nextConversationPage(job, ch, gap);
      const rows = p.items.filter((x) => x.conversation.customerName);
      await s.tx(async (q) => {
        await q(
          `INSERT INTO app.chat_directory (channel_id, external_id, type, name, assignee_ids, last_at)
           SELECT $1::uuid, x.ext, x.type, x.name, x.assignees, x.last_at FROM jsonb_to_recordset($2::jsonb) AS x(ext text, type text, name text, assignees jsonb, last_at timestamptz)
            WHERE NOT EXISTS (SELECT 1 FROM app.chat_conversation c WHERE c.channel_id = $1::uuid AND c.external_id = x.ext)
           ON CONFLICT (channel_id, external_id) DO UPDATE SET name = EXCLUDED.name, assignee_ids = EXCLUDED.assignee_ids, last_at = EXCLUDED.last_at`,
          [id, JSON.stringify(rows.map(({ conversation: c, updatedAt }) => ({ ext: c.externalId, type: c.type, name: c.customerName, assignees: c.assigneeIds ?? null, last_at: updatedAt })))],
        );
        await q(
          `UPDATE app.chat_directory_job SET cursor_at = LEAST(cursor_at, $2::timestamptz), anchors = $3::jsonb, fails = 0, last_error = NULL, status = CASE WHEN $4 THEN 'DONE' ELSE status END WHERE channel_id = $1::uuid`,
          [id, p.cursorAt ?? null, JSON.stringify(p.next), p.end],
        );
      });
      pages++;
      if (p.end) break;
      Object.assign(job, { anchors: p.next, cursor_at: p.cursorAt ?? job.cursor_at });
      await new Promise((r) => setTimeout(r, gap));
    }
  } catch (e) {
    await s.query(
      `UPDATE app.chat_directory_job SET fails = fails + 1, last_error = $2, next_at = now() + interval '5 minutes', status = CASE WHEN fails + 1 >= ${MAX_FAILS} THEN 'ERROR' ELSE status END WHERE channel_id = $1::uuid`,
      [id, redactToken(String(e instanceof Error ? e.message : e).slice(0, 300), token)],
    );
  } finally {
    await s.query("UPDATE app.chat_directory_job SET lease_until = NULL, updated_at = now() WHERE channel_id = $1::uuid", [id]);
  }
  return pages;
}

export interface DirectoryHit { ref: string; name: string; type: string; channelName: string; lastAt: string }
/** Danh bạ đã có từ ngày nào (giờ VN); `done` = đã tải xong tới đó */
export interface DirectoryCoverage { from: string; done: boolean }

/** Tìm hội thoại chưa có trong app theo tên (không dấu), mới nhất trước. `assignedTo`: chỉ hội thoại Pancake gán cho người đó */
export async function searchPancakeDirectory(name: string, assignedTo?: string, limit = 10): Promise<{ total: number; hits: DirectoryHit[]; coverage?: DirectoryCoverage }> {
  const s = await sql();
  const words = nameKey(name).split(" ").filter(Boolean).map((w) => `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  const [job] = await s.query<{ day: string | null; done: boolean }>(
    `SELECT to_char(CASE WHEN status = 'DONE' THEN from_at ELSE cursor_at END AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, status = 'DONE' AS done FROM app.chat_directory_job ORDER BY from_at LIMIT 1`,
  );
  const coverage = job?.day ? { from: job.day, done: job.done } : undefined;
  if (!words.length) return { total: 0, hits: [], coverage };
  const rows = await s.query(
    `SELECT d.external_id, d.name, d.type, ch.name AS channel_name, ${ts("d.last_at")} AS last_at, count(*) OVER ()::int AS total
       FROM app.chat_directory d JOIN app.integration_channel ch ON ch.id = d.channel_id AND ch.active
      WHERE d.name_key LIKE ALL($1::text[])
        AND NOT EXISTS (SELECT 1 FROM app.chat_conversation c WHERE c.channel_id = d.channel_id AND c.external_id = d.external_id)
        ${assignedTo ? "AND EXISTS (SELECT 1 FROM app.pancake_staff p WHERE p.user_id = $3::uuid AND d.assignee_ids @> to_jsonb(p.id))" : ""}
      ORDER BY d.last_at DESC LIMIT $2`,
    assignedTo ? [words, limit, assignedTo] : [words, limit],
  );
  return {
    total: Number(rows[0]?.total ?? 0), coverage,
    hits: rows.map((r) => ({ ref: String(r.external_id), name: String(r.name), type: String(r.type), channelName: String(r.channel_name), lastAt: String(r.last_at) })),
  };
}

/**
 * Link / mã hội thoại Pancake → id trong app; chưa có thì tải đúng cuộc đó về (tối đa 300 tin gần nhất).
 * Khách nhắn lần cuối quá 7 ngày → Bỏ qua, lý do Chat cũ (như tải chat cũ). `assignedTo`: người chỉ xem chat của mình thì chỉ tải được hội thoại Pancake gán cho họ.
 */
export async function openPancakeChat(input: string, assignedTo?: string): Promise<{ id: string; added?: number; name?: string; channel?: string } | { error: string }> {
  const ref = parsePancakeConversationRef(input);
  if (!ref) return { error: "Không đọc được link / mã hội thoại Pancake" };
  const s = await sql();
  const channels = await s.query<{ id: string; page_id: string; name: string }>("SELECT id, page_id, name FROM app.integration_channel WHERE active");
  const [dir] = await s.query<{ channel_id: string; name: string; type: string; assignee_ids: unknown; mine: boolean }>(
    `SELECT d.channel_id, d.name, d.type, d.assignee_ids, EXISTS (SELECT 1 FROM app.pancake_staff p WHERE p.user_id = $2::uuid AND d.assignee_ids @> to_jsonb(p.id)) AS mine
       FROM app.chat_directory d WHERE d.external_id = $1 LIMIT 1`,
    [ref.conversationId, assignedTo ?? null],
  );
  const ch = channels.find((x) => x.page_id === ref.pageId) ?? channels.find((x) => x.id === dir?.channel_id) ?? (!ref.pageId && channels.length === 1 ? channels[0] : undefined);
  // Mã comment dạng <bài viết>_<comment> cũng mở đầu bằng số như mã trang: chỉ báo chưa nối khi không tra ra trang nào
  if (!ch) return { error: ref.pageId ? `Trang Pancake ${ref.pageId} chưa được nối (Quản trị › Tích hợp)` : "Không biết hội thoại thuộc trang nào — dán link đầy đủ từ Pancake" };

  const [existing] = await s.query<{ id: string }>("SELECT id FROM app.chat_conversation WHERE channel_id = $1::uuid AND external_id = $2", [ch.id, ref.conversationId]);
  if (existing) return { id: existing.id };
  if (assignedTo && !dir?.mine) return { error: "Hội thoại này không gán cho bạn trên Pancake" };

  let tok: { pageId: string; token: string } | null;
  try {
    tok = await channelToken(ch.id);
  } catch {
    return { error: "Không giải mã được token ở môi trường này (chỉ bản production có khoá)" };
  }
  if (!tok) return { error: "Trang Pancake chưa có token — Quản trị nhập ở Quản trị › Tích hợp" };
  const got = await fetchPancakeMessages(tok, ref.conversationId);
  if ("error" in got) return { error: got.status === 404 || got.status === 400 ? "Pancake không tìm thấy hội thoại này" : got.error };
  if (got.messages.length === 0) return { error: "Pancake không trả tin nào cho hội thoại này — kiểm tra lại link" };

  const firstCustomer = got.messages.filter((m) => m.fromCustomer).sort((a, c) => a.sentAt.localeCompare(c.sentAt))[0];
  const name = dir?.name ?? firstCustomer?.senderName;
  // Hội thoại inbox: mã = <page_id>_<id khách>; khác → comment
  const type = dir?.type ?? (ref.conversationId.startsWith(`${ch.page_id}_`) ? "INBOX" : "COMMENT");
  const [row] = await s.query<{ id: string }>(
    `INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_name, assignee_ids) VALUES ($1::uuid, $2, $3, $4, $5::jsonb) ON CONFLICT (channel_id, external_id) DO NOTHING RETURNING id`,
    [ch.id, ref.conversationId, type, name ?? null, dir?.assignee_ids ? JSON.stringify(dir.assignee_ids) : null],
  );
  if (!row) return { error: "Hội thoại vừa được thêm — thử lại" };
  const added = await storeMessages(row.id, got.messages);
  await s.query(
    `UPDATE app.chat_conversation SET status = 'IGNORED', ignored_reason = 'OLD', handled_at = last_message_at
      WHERE id = $1::uuid AND status = 'NEW' AND (last_customer_message_at IS NULL OR last_customer_message_at < now() - interval '7 days')`,
    [row.id],
  );
  return { id: row.id, added, name, channel: ch.name };
}
