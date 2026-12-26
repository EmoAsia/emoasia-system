import "server-only";
import { sql } from "../data/sql";
import type { User } from "../domain/types";
import { chatLeadScope } from "../rbac";
import { realEmail } from "./pancake";
import { pancakeStaffMap, resolveAssignees, type ChatAssignee } from "./staff";
import { adInfoMap, adLabel } from "./ads";
import { pancakeTagMap, resolveTags, type ChatTag } from "./tags";

export type ChatLeadStatus = "NEW" | "LEAD" | "LINKED" | "IGNORED";

export interface ChatLeadMessage {
  fromCustomer: boolean;
  senderName?: string;
  body?: string;
  sentAt: string;
  hasAttachment: boolean;
}

export interface ChatLead {
  id: string;
  channelName: string;
  platform?: string;
  pageId?: string;
  externalId: string;
  type: string;
  customerName?: string;
  phone?: string;
  email?: string;
  snippet?: string;
  postText?: string;
  lastCustomerMessageAt?: string;
  firstCustomerMessageAt?: string;
  customerMessageCount: number;
  status: ChatLeadStatus;
  requestId?: string;
  requestCode?: string;
  handledByName?: string;
  handledAt?: string;
  /** Nhân viên đang được gán trên Pancake */
  assignees: ChatAssignee[];
  /** Quảng cáo gần nhất khách bấm để nhắn (đính kèm ad_click) */
  adId?: string;
  /** Tên quảng cáo (· chiến dịch) nếu đã tra được */
  adName?: string;
  /** Tag đang gắn trên Pancake (đã biết tên) */
  tags: ChatTag[];
  messages: ChatLeadMessage[];
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const str = (v: unknown) => (v == null || v === "" ? undefined : String(v));

/** Hội thoại có tin của khách, mới nhất trước (kèm tối đa 8 tin gần nhất) */
export async function listChatLeads(f: { status?: ChatLeadStatus | "ALL" | "DONE"; type?: string; id?: string; limit?: number; assignedTo?: string } = {}): Promise<ChatLead[]> {
  const s = await sql();
  const where = ["c.customer_message_count > 0"];
  const args: unknown[] = [];
  if (f.assignedTo) where.push(assignedSql(`$${args.push(f.assignedTo)}`));
  if (f.id) where.push(`c.id = $${args.push(f.id)}::uuid`);
  if (f.status === "DONE") where.push("c.status IN ('LEAD','LINKED')");
  else if (f.status && f.status !== "ALL") where.push(`c.status = $${args.push(f.status)}`);
  if (f.type && f.type !== "ALL") where.push(`c.type = $${args.push(f.type)}`);
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  const rows = await s.query(
    `SELECT c.id, c.external_id, ch.name AS channel_name, ch.platform, ch.page_id, c.type, c.customer_name, c.phone, c.email, c.snippet, c.post_text,
            ${ts("c.last_customer_message_at")} AS last_cust, c.customer_message_count, c.status, c.request_id, r.code AS request_code,
            u.name AS handled_by_name, ${ts("c.handled_at")} AS handled_at, c.assignee_ids, c.ad_id, c.channel_id, c.tag_ids,
            (SELECT ${ts("min(m.sent_at)")} FROM app.chat_message m WHERE m.conversation_id = c.id AND m.from_customer) AS first_cust
       FROM app.chat_conversation c
       JOIN app.integration_channel ch ON ch.id = c.channel_id
       LEFT JOIN app.app_user u ON u.id = c.handled_by_id
       LEFT JOIN app.request r ON r.id = c.request_id
      WHERE ${where.join(" AND ")}
      ORDER BY c.last_customer_message_at DESC NULLS LAST
      LIMIT ${limit}`,
    args,
  );
  if (rows.length === 0) return [];
  const [staff, ads, tagMap] = await Promise.all([pancakeStaffMap(), adInfoMap(rows.map((r) => str(r.ad_id))), pancakeTagMap()]);
  const msgs = await s.query(
    `SELECT conversation_id, from_customer, sender_name, body, (attachments IS NOT NULL AND attachments <> '[]'::jsonb) AS has_att, ${ts("sent_at")} AS sent_at
       FROM (SELECT m.*, row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.sent_at DESC) AS rn
               FROM app.chat_message m WHERE m.conversation_id = ANY($1::uuid[])) x
      WHERE rn <= 8 ORDER BY sent_at`,
    [rows.map((r) => r.id)],
  );
  return rows.map((r) => ({
    id: String(r.id),
    externalId: String(r.external_id),
    channelName: String(r.channel_name),
    platform: str(r.platform),
    pageId: str(r.page_id),
    type: String(r.type ?? "INBOX"),
    customerName: str(r.customer_name),
    phone: str(r.phone),
    email: realEmail(str(r.email)),
    snippet: str(r.snippet),
    postText: str(r.post_text),
    lastCustomerMessageAt: str(r.last_cust),
    firstCustomerMessageAt: str(r.first_cust),
    customerMessageCount: Number(r.customer_message_count ?? 0),
    status: r.status as ChatLeadStatus,
    requestId: str(r.request_id),
    requestCode: str(r.request_code),
    handledByName: str(r.handled_by_name),
    handledAt: str(r.handled_at),
    assignees: resolveAssignees(r.assignee_ids, staff),
    adId: str(r.ad_id),
    adName: adLabel(ads.get(String(r.ad_id))),
    tags: resolveTags(r.tag_ids, tagMap.get(String(r.channel_id))),
    messages: msgs
      .filter((m) => m.conversation_id === r.id)
      .map((m) => ({ fromCustomer: !!m.from_customer, senderName: str(m.sender_name), body: str(m.body), sentAt: String(m.sent_at), hasAttachment: !!m.has_att })),
  }));
}

/** Điều kiện SQL: hội thoại (bí danh `c`) đang được gán trên Pancake cho người dùng app `param` (đã ghép nhân viên Pancake) */
export const assignedSql = (param: string) =>
  `EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(c.assignee_ids, '[]'::jsonb)) x JOIN app.pancake_staff p ON p.id = x WHERE p.user_id = ${param}::uuid)`;

/** Hội thoại có đang gán cho người dùng này trên Pancake không */
export async function isChatAssignedTo(conversationId: string, userId: string): Promise<boolean> {
  try {
    const rows = await (await sql()).query(`SELECT 1 FROM app.chat_conversation c WHERE c.id = $1::uuid AND ${assignedSql("$2")}`, [conversationId, userId]);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Được xử lý hội thoại này không: quản lý → mọi hội thoại; Sales → chỉ hội thoại Pancake gán cho mình; vai trò khác không */
export async function mayHandleChat(user: User, conversationId: string): Promise<"ALL" | "MINE" | undefined> {
  const scope = chatLeadScope(user);
  if (scope === "MINE" && !(await isChatAssignedTo(conversationId, user.id))) return undefined;
  return scope;
}

/** Số hội thoại theo trạng thái (tab lọc); `assignedTo` → chỉ hội thoại gán cho người đó */
export async function countChatLeads(assignedTo?: string): Promise<Record<ChatLeadStatus, number>> {
  const out: Record<ChatLeadStatus, number> = { NEW: 0, LEAD: 0, LINKED: 0, IGNORED: 0 };
  try {
    const rows = await (await sql()).query<{ status: ChatLeadStatus; n: number }>(
      `SELECT c.status, count(*)::int AS n FROM app.chat_conversation c WHERE c.customer_message_count > 0 ${assignedTo ? `AND ${assignedSql("$1")}` : ""} GROUP BY c.status`,
      assignedTo ? [assignedTo] : [],
    );
    for (const r of rows) out[r.status] = Number(r.n);
  } catch {
    /* chưa có bảng */
  }
  return out;
}

/**
 * Nhịp hộp thư cho quản lý: hội thoại mới từ đầu ngày (giờ VN) và hội thoại chưa xử lý mà khách nhắn cuối,
 * chờ quá `waitHours` giờ chưa ai trả lời.
 */
export async function chatLeadPulse(today: string, assignedTo?: string, waitHours = 2): Promise<{ newToday: number; waiting: number }> {
  try {
    const args: unknown[] = [`${today}T00:00:00+07:00`, new Date(Date.now() - waitHours * 3_600_000).toISOString()];
    const mine = assignedTo ? `AND ${assignedSql(`$${args.push(assignedTo)}`)}` : "";
    const [r] = await (await sql()).query<{ new_today: number; waiting: number }>(
      `SELECT count(*) FILTER (WHERE c.created_at >= $1::timestamptz)::int AS new_today,
              count(*) FILTER (WHERE c.status = 'NEW' AND c.last_customer_message_at IS NOT NULL
                AND c.last_customer_message_at >= coalesce(c.last_message_at, c.last_customer_message_at)
                AND c.last_customer_message_at < $2::timestamptz)::int AS waiting
       FROM app.chat_conversation c WHERE c.customer_message_count > 0 ${mine}`,
      args,
    );
    return { newToday: Number(r?.new_today ?? 0), waiting: Number(r?.waiting ?? 0) };
  } catch {
    return { newToday: 0, waiting: 0 };
  }
}

/** Số lead mới chưa xử lý (badge menu, trang Hôm nay); 0 nếu chưa có bảng */
export async function countNewChatLeads(assignedTo?: string): Promise<number> {
  return (await countChatLeads(assignedTo)).NEW;
}

export async function hasChatChannels(): Promise<boolean> {
  try {
    const [r] = await (await sql()).query<{ n: number }>("SELECT count(*)::int AS n FROM app.integration_channel");
    return Number(r?.n ?? 0) > 0;
  } catch {
    return false;
  }
}

/** Link mở hội thoại trên Pancake (để đọc đầy đủ / trả lời ở Pancake trong GĐ1) */
export function pancakeConversationUrl(pageId: string | undefined, conversationId: string): string | undefined {
  if (!pageId) return undefined;
  return `https://pancake.vn/${encodeURIComponent(pageId)}?c_id=${encodeURIComponent(conversationId)}`;
}
