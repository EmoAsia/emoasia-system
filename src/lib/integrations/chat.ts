import "server-only";
import { sql } from "../data/sql";
import { realEmail } from "./pancake";
import { pancakeTagMap, resolveTags, tagOptions, type ChatTag } from "./tags";
import { pancakeStaffMap, resolveAssignees, type ChatAssignee } from "./staff";

export interface ChatMessageView {
  id: string;
  fromCustomer: boolean;
  senderName?: string;
  sentByName?: string;
  body?: string;
  attachments: { type?: string; url?: string; name?: string }[];
  sentAt: string;
}

export interface ChatConversationView {
  id: string;
  externalId: string;
  type: string;
  channelName: string;
  pageId: string;
  customerName?: string;
  phone?: string;
  email?: string;
  postText?: string;
  status: string;
  /** Chuyến hội thoại đang gắn */
  requestId?: string;
  /** Xem từ chuyến cũ: hội thoại nay đã sang chuyến khác, chỉ còn đoạn tin của chuyến này (chỉ xem) */
  moved?: boolean;
  /** Khách nhắn cuối, chưa ai trả lời */
  awaiting: boolean;
  lastCustomerMessageAt?: string;
  /** Lần tải lịch sử tin từ Pancake gần nhất */
  historySyncedAt?: string;
  /** Nhân viên đang được gán trên Pancake */
  assignees: ChatAssignee[];
  /** Tag đang gắn trên Pancake (đã biết tên) */
  tags: ChatTag[];
  /** Tag gắn được của trang (thanh tag) */
  tagOptions: ChatTag[];
  messages: ChatMessageView[];
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const str = (v: unknown) => (v == null || v === "" ? undefined : String(v));

/** Tệp đính kèm Pancake → link hiển thị được (ảnh / video / tệp) */
function attachmentsOf(v: unknown): ChatMessageView["attachments"] {
  const list = typeof v === "string" ? safeJson(v) : v;
  if (!Array.isArray(list)) return [];
  return list
    .map((a) => {
      const o = (a ?? {}) as Record<string, unknown>;
      const payload = (o.payload ?? {}) as Record<string, unknown>;
      const url = str(o.url) ?? str(payload.url) ?? str(o.file_url) ?? str(o.preview_url) ?? str(o.image_data && (o.image_data as Record<string, unknown>).url);
      return { type: str(o.type), url: url && /^https:\/\//.test(url) ? url : undefined, name: str(o.name) ?? str(o.title) };
    })
    .filter((a) => a.url || a.name || a.type);
}
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** Hội thoại (kèm toàn bộ tin, tối đa 1000 tin / hội thoại) theo id hoặc theo request (cả hội thoại từng thuộc request, nay đã sang chuyến khác) */
export async function chatConversations(f: { ids?: string[]; requestId?: string }): Promise<ChatConversationView[]> {
  if (!f.ids?.length && !f.requestId) return [];
  const s = await sql();
  let rows: Record<string, unknown>[];
  try {
    rows = await s.query(
      `SELECT c.id, c.external_id, c.type, ch.name AS channel_name, ch.page_id, c.customer_name, c.phone, c.email, c.post_text, c.status, c.request_id,
              ${ts("c.last_customer_message_at")} AS last_cust, ${ts("c.history_synced_at")} AS synced, c.assignee_ids, c.tag_ids, c.channel_id, ${ts("l.until")} AS until,
              COALESCE(c.status <> 'IGNORED' AND c.last_customer_message_at > COALESCE(c.last_reply_at, '-infinity'), false) AS awaiting
         FROM app.chat_conversation c JOIN app.integration_channel ch ON ch.id = c.channel_id
         LEFT JOIN app.chat_conversation_request l ON l.conversation_id = c.id AND ${f.ids?.length ? "false" : "l.request_id = $1::uuid"}
        WHERE ${f.ids?.length ? "c.id = ANY($1::uuid[])" : "l.request_id IS NOT NULL OR c.request_id = $1::uuid"}
        ORDER BY c.last_message_at DESC NULLS LAST`,
      [f.ids?.length ? f.ids : f.requestId],
    );
  } catch {
    return [];
  }
  if (rows.length === 0) return [];
  const [staff, tagMap] = await Promise.all([pancakeStaffMap(), pancakeTagMap()]);
  const msgs = await s.query(
    `SELECT x.id, x.conversation_id, x.from_customer, x.sender_name, x.body, x.attachments, ${ts("x.sent_at")} AS sent_at, u.name AS sent_by_name
       FROM (SELECT m.*, row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.sent_at DESC) AS rn
               FROM app.chat_message m WHERE m.conversation_id = ANY($1::uuid[])) x
       LEFT JOIN app.app_user u ON u.id = x.sent_by_id
      WHERE x.rn <= 1000 ORDER BY x.sent_at, x.id`,
    [rows.map((r) => r.id)],
  );
  return rows.map((r) => ({
    id: String(r.id),
    externalId: String(r.external_id),
    type: String(r.type ?? "INBOX"),
    channelName: String(r.channel_name),
    pageId: String(r.page_id),
    customerName: str(r.customer_name),
    phone: str(r.phone),
    email: realEmail(str(r.email)),
    postText: str(r.post_text),
    status: String(r.status),
    requestId: str(r.request_id),
    moved: !!r.until || undefined,
    awaiting: !!r.awaiting && !r.until,
    lastCustomerMessageAt: str(r.last_cust),
    historySyncedAt: str(r.synced),
    assignees: resolveAssignees(r.assignee_ids, staff),
    tags: resolveTags(r.tag_ids, tagMap.get(String(r.channel_id))),
    tagOptions: tagOptions(tagMap.get(String(r.channel_id))),
    messages: msgs
      .filter((m) => m.conversation_id === r.id && (!r.until || String(m.sent_at) < String(r.until)))
      .map((m) => ({
        id: String(m.id),
        fromCustomer: !!m.from_customer,
        senderName: str(m.sender_name),
        sentByName: str(m.sent_by_name),
        body: str(m.body),
        attachments: attachmentsOf(m.attachments),
        sentAt: String(m.sent_at),
      })),
  }));
}

/** Số hội thoại Pancake gắn với request (cho thanh chuyến đi); 0 nếu chưa có bảng */
export async function chatCountForRequest(requestId: string | undefined): Promise<number> {
  if (!requestId) return 0;
  try {
    const [r] = await (await sql()).query<{ n: number }>("SELECT count(*)::int AS n FROM app.chat_conversation_request WHERE request_id = $1::uuid", [requestId]);
    return Number(r?.n ?? 0);
  } catch {
    return 0;
  }
}
