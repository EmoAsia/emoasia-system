import "server-only";
import { sql } from "../data/sql";
import type { User } from "../domain/types";
import { REPLY_HOURS, URGENT_HOURS } from "../inbox";
import { chatLeadScope } from "../rbac";
import { nameKey, realEmail } from "./pancake";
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
  /** Khách nhắn cuối, chưa ai trả lời (tin tự động của trang không tính) và chuyến gắn với chat còn chạy */
  awaiting?: boolean;
  /** Chuyến đang gắn. Hội thoại Mới mà có chuyến = khách quay lại sau khi chuyến đó đã đóng */
  requestId?: string;
  requestCode?: string;
  /** Lý do bỏ qua */
  ignoredReason?: string;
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

/** Địa chỉ mở hội thoại ở Pancake Leads */
export const chatLink = (conversationId: string) => `/leads?c=${conversationId}`;

/** Sau ngày về chừng này ngày thì coi chuyến đã xong (khách hay nhắn cảm ơn, gửi ảnh ngay sau tour) */
const AFTER_TOUR_DAYS = 14;
/** Điều kiện SQL: chuyến gắn với chat (request `r`, booking `b`) còn chạy vào thời điểm `at` — chưa Không chốt, chưa huỷ, chưa xong tour */
export const TRIP_OPEN = (at: string) =>
  `(r.status <> 'LOST' AND (b.id IS NULL OR (b.status <> 'CANCELLED' AND b.end_date >= (${at} AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - ${AFTER_TOUR_DAYS})))`;

/** Chat đã gắn chuyến mà khách nhắn lâu hơn chừng này ngày thì thôi coi là chờ: thường đã trả lời qua WhatsApp / email */
const AWAIT_DAYS = 14;
/** Điều kiện SQL: khách nhắn cuối mà chưa ai trả lời — hội thoại Mới, hoặc đã gắn chuyến còn chạy */
const AWAITING = `(c.status <> 'IGNORED' AND c.last_customer_message_at > COALESCE(c.last_reply_at, '-infinity') AND (c.status = 'NEW' OR (r.id IS NOT NULL AND c.last_customer_message_at > now() - interval '${AWAIT_DAYS} days' AND ${TRIP_OPEN("now()")})))`;
/** Chờ quá 2 giờ — số hiện ở Dashboard, đầu danh sách và bộ lọc ?wait=1 là một */
const WAITING = `(${AWAITING} AND c.last_customer_message_at < now() - interval '2 hours')`;
const FROM = `app.chat_conversation c LEFT JOIN app.request r ON r.id = c.request_id LEFT JOIN app.booking b ON b.id = r.booking_id`;

/**
 * Điều kiện SQL tìm hội thoại theo chữ (không dấu): tên, SĐT (chỉ so chữ số), email, code request, tag, người được gán, nội dung tin.
 * Thêm tham số vào `args`; câu truy vấn phải có `c` (hội thoại) và `r` (request).
 */
export function chatSearchSql(q: string, args: unknown[]): string {
  const like = (v: string) => `%${v.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const text = nameKey(q), digits = q.replace(/\D/g, "");
  const all = args.push(like(text)), words = args.push(text.split(" ").map(like));
  const or = [
    `app.fold_text(c.customer_name) LIKE ALL($${words}::text[])`,
    `lower(c.email) LIKE $${all}`,
    `app.fold_text(r.code) LIKE $${all}`,
    `EXISTS (SELECT 1 FROM app.pancake_tag t WHERE t.channel_id = c.channel_id AND c.tag_ids @> to_jsonb(t.id) AND app.fold_text(t.text) LIKE $${all})`,
    `EXISTS (SELECT 1 FROM app.pancake_staff p LEFT JOIN app.app_user pu ON pu.id = p.user_id WHERE c.assignee_ids @> to_jsonb(p.id) AND app.fold_text(concat_ws(' ', p.name, pu.name)) LIKE $${all})`,
    // IN (không EXISTS theo từng hội thoại) để tra 1 lần bằng chỉ mục chat_message_body_trgm
    `c.id IN (SELECT m.conversation_id FROM app.chat_message m WHERE app.fold_text(m.body) LIKE $${all})`,
  ];
  // Gõ SĐT kiểu nào cũng ra: "0912 345 678" tìm được "+84 912 345 678"
  if (digits.length >= 4 && /^[\d\s+().-]+$/.test(q.trim())) or.push(`regexp_replace(c.phone, '\\D', '', 'g') LIKE $${args.push(`%${digits.length >= 9 ? digits.slice(-7) : digits.replace(/^0+/, "")}%`)}`);
  return `(${or.join(" OR ")})`;
}

/** Inbox chờ trả lời, còn dưới `URGENT_HOURS` giờ trong hạn 24 giờ của Facebook */
const URGENT = `(${AWAITING} AND c.type = 'INBOX' AND c.last_customer_message_at BETWEEN now() - interval '${REPLY_HOURS} hours' AND now() - interval '${REPLY_HOURS - URGENT_HOURS} hours')`;
const NO_SPAM = "c.ignored_reason IS DISTINCT FROM 'SPAM'";
const NO_TAG = "(c.tag_ids IS NULL OR jsonb_array_length(c.tag_ids) = 0)";
/** Chưa ai phụ trách: Pancake chưa gán, cũng chưa có chuyến */
const UNASSIGNED = "(jsonb_array_length(COALESCE(c.assignee_ids, '[]'::jsonb)) = 0 AND c.request_id IS NULL)";

export interface ChatLeadFilter {
  /** WAIT = khách chờ trả lời (mọi trạng thái) · DONE = đã có request */
  status?: ChatLeadStatus | "ALL" | "DONE" | "WAIT";
  type?: string;
  id?: string;
  limit?: number;
  assignedTo?: string;
  q?: string;
  /** Khách chờ quá 2 giờ */
  waiting?: boolean;
  fromAd?: boolean;
  unassigned?: boolean;
  /** Có SĐT / email */
  contact?: boolean;
  /** Sắp hết hạn trả lời 24 giờ */
  urgent?: boolean;
  /** Có một trong các tag này (theo tên); `untagged`: chưa gắn tag nào — chọn cả hai thì lấy cả hai */
  tags?: string[];
  untagged?: boolean;
  /** Bỏ hội thoại Rác (danh sách Tất cả) */
  noSpam?: boolean;
}

function leadWhere(f: ChatLeadFilter, args: unknown[]): string {
  const where = ["c.customer_message_count > 0"];
  const q = f.q?.trim();
  if (f.assignedTo) where.push(mineSql(`$${args.push(f.assignedTo)}`));
  if (f.id) where.push(`c.id = $${args.push(f.id)}::uuid`);
  if (q) where.push(chatSearchSql(q, args));
  else if (f.status === "WAIT") where.push(AWAITING);
  else if (f.status === "DONE") where.push("c.status IN ('LEAD','LINKED')");
  else if (f.status && f.status !== "ALL") where.push(`c.status = $${args.push(f.status)}`);
  if (f.type && f.type !== "ALL") where.push(`c.type = $${args.push(f.type)}`);
  if (f.fromAd) where.push("c.ad_id IS NOT NULL");
  if (f.unassigned) where.push(UNASSIGNED);
  if (f.contact) where.push("(c.phone IS NOT NULL OR c.email IS NOT NULL)");
  if (f.waiting && !q) where.push(WAITING);
  if (f.urgent) where.push(URGENT);
  if (f.noSpam) where.push(NO_SPAM);
  const byTag = [
    ...(f.tags?.length ? [`EXISTS (SELECT 1 FROM app.pancake_tag t WHERE t.channel_id = c.channel_id AND NOT t.removed AND t.text = ANY($${args.push(f.tags)}::text[]) AND c.tag_ids @> to_jsonb(t.id))`] : []),
    ...(f.untagged ? [NO_TAG] : []),
  ];
  if (byTag.length) where.push(`(${byTag.join(" OR ")})`);
  return where.join(" AND ");
}

/** Số hội thoại theo từng tag (theo tên) + chưa gắn tag nào — số ở bộ lọc; không tính Rác */
export async function chatTagTotals(assignedTo?: string): Promise<{ tags: Record<string, number>; untagged: number }> {
  const args: unknown[] = [];
  const where = leadWhere({ assignedTo, noSpam: true }, args);
  const rows = await (await sql()).query<{ text: string | null; n: number }>(
    `WITH l AS (SELECT c.id, c.channel_id, c.tag_ids FROM ${FROM} WHERE ${where})
     SELECT t.text, count(DISTINCT l.id)::int AS n FROM l CROSS JOIN LATERAL jsonb_array_elements_text(l.tag_ids) x
       JOIN app.pancake_tag t ON t.channel_id = l.channel_id AND t.id::text = x AND NOT t.removed WHERE l.tag_ids IS NOT NULL GROUP BY t.text
     UNION ALL SELECT NULL, count(*)::int FROM l c WHERE ${NO_TAG}`,
    args,
  );
  return { tags: Object.fromEntries(rows.filter((r) => r.text !== null).map((r) => [r.text!, Number(r.n)])), untagged: Number(rows.find((r) => r.text === null)?.n ?? 0) };
}

/** Hội thoại có tin của khách, tin mới nhất (của khách hoặc trang) trước, như Pancake; kèm tối đa 8 tin gần nhất. Có `q` thì tìm trong mọi trạng thái */
export async function listChatLeads(f: ChatLeadFilter = {}): Promise<ChatLead[]> {
  const s = await sql();
  const args: unknown[] = [];
  const where = leadWhere(f, args);
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 1001);
  const rows = await s.query(
    `SELECT c.id, c.external_id, ch.name AS channel_name, ch.platform, ch.page_id, c.type, c.customer_name, c.phone, c.email, c.snippet, c.post_text,
            ${ts("c.last_customer_message_at")} AS last_cust, ${ts("c.first_customer_message_at")} AS first_cust, c.customer_message_count, c.status, c.request_id, r.code AS request_code,
            u.name AS handled_by_name, ${ts("c.handled_at")} AS handled_at, c.assignee_ids, c.ad_id, c.channel_id, c.tag_ids, c.ignored_reason, ${AWAITING} AS awaiting
       FROM ${FROM}
       JOIN app.integration_channel ch ON ch.id = c.channel_id
       LEFT JOIN app.app_user u ON u.id = c.handled_by_id
      WHERE ${where}
      ORDER BY GREATEST(c.last_message_at, c.last_customer_message_at) DESC NULLS LAST, c.id
      LIMIT ${limit}`,
    args,
  );
  if (rows.length === 0) return [];
  const [staff, ads, tagMap] = await Promise.all([pancakeStaffMap(), adInfoMap(rows.map((r) => str(r.ad_id))), pancakeTagMap()]);
  const msgs = await s.query(
    `SELECT conversation_id, from_customer, sender_name, body, (attachments IS NOT NULL AND attachments <> '[]'::jsonb) AS has_att, ${ts("x.sent_at")} AS sent_at
       FROM (SELECT m.*, row_number() OVER (PARTITION BY m.conversation_id ORDER BY m.sent_at DESC, m.id DESC) AS rn
               FROM app.chat_message m WHERE m.conversation_id = ANY($1::uuid[])) x
      WHERE rn <= 8 ORDER BY x.sent_at, x.id`,
    [rows.map((r) => r.id)],
  );
  const msgsOf = new Map<unknown, typeof msgs>();
  for (const m of msgs) (msgsOf.get(m.conversation_id) ?? msgsOf.set(m.conversation_id, []).get(m.conversation_id)!).push(m);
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
    awaiting: !!r.awaiting,
    ignoredReason: str(r.ignored_reason),
    requestId: str(r.request_id),
    requestCode: str(r.request_code),
    handledByName: str(r.handled_by_name),
    handledAt: str(r.handled_at),
    assignees: resolveAssignees(r.assignee_ids, staff),
    adId: str(r.ad_id),
    adName: adLabel(ads.get(String(r.ad_id))),
    tags: resolveTags(r.tag_ids, tagMap.get(String(r.channel_id))),
    messages: (msgsOf.get(r.id) ?? [])
      .map((m) => ({ fromCustomer: !!m.from_customer, senderName: str(m.sender_name), body: str(m.body), sentAt: String(m.sent_at), hasAttachment: !!m.has_att })),
  }));
}

/**
 * Điều kiện SQL: hội thoại `c` là của người dùng app `param` — Pancake đang gán cho họ (đã ghép nhân viên Pancake),
 * hoặc chuyến gắn với chat do họ phụ trách (request, sales chính / hỗ trợ của booking)
 */
export const mineSql = (param: string) => `(
  EXISTS (SELECT 1 FROM app.pancake_staff p WHERE p.user_id = ${param}::uuid AND c.assignee_ids @> to_jsonb(p.id))
  OR EXISTS (SELECT 1 FROM app.request mr LEFT JOIN app.booking mb ON mb.id = mr.booking_id WHERE mr.id = c.request_id AND ${param}::uuid IN (mr.sales_id, mb.sales_id, mb.support_sales_id)))`;

/** Hội thoại này có phải của người dùng không (Pancake gán cho họ, hoặc họ phụ trách chuyến gắn với chat) */
export async function isMyChat(conversationId: string, userId: string): Promise<boolean> {
  try {
    const rows = await (await sql()).query(`SELECT 1 FROM app.chat_conversation c WHERE c.id = $1::uuid AND ${mineSql("$2")}`, [conversationId, userId]);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Được xử lý hội thoại này không: quản lý → mọi hội thoại; Sales → hội thoại của mình (`isMyChat`); vai trò khác không */
export async function mayHandleChat(user: User, conversationId: string): Promise<"ALL" | "MINE" | undefined> {
  const scope = chatLeadScope(user);
  if (scope === "MINE" && !(await isMyChat(conversationId, user.id))) return undefined;
  return scope;
}

/** Số hội thoại theo trạng thái (tab lọc); `assignedTo` → chỉ hội thoại của người đó */
export async function countChatLeads(assignedTo?: string): Promise<Record<ChatLeadStatus, number>> {
  const out: Record<ChatLeadStatus, number> = { NEW: 0, LEAD: 0, LINKED: 0, IGNORED: 0 };
  try {
    const rows = await (await sql()).query<{ status: ChatLeadStatus; n: number }>(
      `SELECT c.status, count(*)::int AS n FROM app.chat_conversation c WHERE c.customer_message_count > 0 ${assignedTo ? `AND ${mineSql("$1")}` : ""} GROUP BY c.status`,
      assignedTo ? [assignedTo] : [],
    );
    for (const r of rows) out[r.status] = Number(r.n);
  } catch {
    /* chưa có bảng */
  }
  return out;
}

/** Nhịp hộp thư: khách lần đầu nhắn từ đầu ngày (giờ VN) và khách chờ trả lời quá 2 giờ */
export async function chatLeadPulse(today: string, assignedTo?: string): Promise<{ newToday: number; waiting: number }> {
  try {
    const args: unknown[] = [`${today}T00:00:00+07:00`];
    const mine = assignedTo ? `AND ${mineSql(`$${args.push(assignedTo)}`)}` : "";
    const [r] = await (await sql()).query<{ new_today: number; waiting: number }>(
      `SELECT count(*) FILTER (WHERE c.first_customer_message_at >= $1::timestamptz)::int AS new_today, count(*) FILTER (WHERE ${WAITING})::int AS waiting
         FROM ${FROM} WHERE c.customer_message_count > 0 ${mine}`,
      args,
    );
    return { newToday: Number(r?.new_today ?? 0), waiting: Number(r?.waiting ?? 0) };
  } catch {
    return { newToday: 0, waiting: 0 };
  }
}

/** Lý do bỏ qua trong 30 ngày (tab Bỏ qua) — biết quảng cáo đang kéo về khách thật hay tin rác */
export async function ignoreReasonCounts(): Promise<{ reason: string; n: number }[]> {
  return (await sql()).query<{ reason: string; n: number }>(
    `SELECT ignored_reason AS reason, count(*)::int AS n FROM app.chat_conversation
      WHERE status = 'IGNORED' AND ignored_reason IS NOT NULL AND ignored_reason <> 'OLD' AND handled_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC`,
  );
}

/** Tài khoản đã ghép với nhân viên Pancake nào chưa (chưa thì hội thoại gán trên Pancake không hiện ra) */
export async function hasPancakeStaff(userId: string): Promise<boolean> {
  return (await (await sql()).query("SELECT 1 FROM app.pancake_staff WHERE user_id = $1::uuid LIMIT 1", [userId])).length > 0;
}

export interface SamePersonChat { id: string; type: string; status: ChatLeadStatus; requestId?: string }
/** Hội thoại khác của cùng một người trên cùng trang (vừa comment vừa inbox): Pancake cho cùng mã khách / mã người dùng */
export async function samePersonChats(conversationId: string): Promise<SamePersonChat[]> {
  const rows = await (await sql()).query(
    `SELECT o.id, o.type, o.status, o.request_id FROM app.chat_conversation c JOIN app.chat_conversation o ON o.id <> c.id AND ${SAME_PERSON("c", "o")}
      WHERE c.id = $1::uuid AND o.customer_message_count > 0 ORDER BY (o.request_id IS NULL), o.last_customer_message_at DESC LIMIT 5`,
    [conversationId],
  );
  return rows.map((r) => ({ id: String(r.id), type: String(r.type), status: r.status as ChatLeadStatus, requestId: str(r.request_id) }));
}
/** Điều kiện SQL: 2 hội thoại cùng một người */
export const SAME_PERSON = (a: string, b: string) => `(${a}.channel_id = ${b}.channel_id AND (${a}.pancake_customer_id = ${b}.pancake_customer_id OR ${a}.customer_ext_id = ${b}.customer_ext_id))`;

export type ChatTabCounts = Record<"ALL" | "WAIT" | "DONE" | "IGNORED", number>;
/** Số ở 4 tab của Pancake Leads, theo bộ lọc đang tick; 0 nếu chưa có bảng */
export async function chatTabCounts(f: Omit<ChatLeadFilter, "status" | "q" | "id" | "limit"> = {}): Promise<ChatTabCounts> {
  const args: unknown[] = [];
  const where = leadWhere(f, args);
  try {
    const [r] = await (await sql()).query<Record<"all_n" | "wait" | "done" | "ignored", number>>(
      `SELECT count(*) FILTER (WHERE ${NO_SPAM})::int AS all_n, count(*) FILTER (WHERE ${AWAITING})::int AS wait,
              count(*) FILTER (WHERE c.status IN ('LEAD', 'LINKED'))::int AS done, count(*) FILTER (WHERE c.status = 'IGNORED')::int AS ignored
         FROM ${FROM} WHERE ${where}`,
      args,
    );
    return { ALL: Number(r?.all_n ?? 0), WAIT: Number(r?.wait ?? 0), DONE: Number(r?.done ?? 0), IGNORED: Number(r?.ignored ?? 0) };
  } catch {
    return { ALL: 0, WAIT: 0, DONE: 0, IGNORED: 0 };
  }
}

export async function hasChatChannels(): Promise<boolean> {
  try {
    const [r] = await (await sql()).query<{ n: number }>("SELECT count(*)::int AS n FROM app.integration_channel");
    return Number(r?.n ?? 0) > 0;
  } catch {
    return false;
  }
}

/** Link mở hội thoại trên Pancake */
export function pancakeConversationUrl(pageId: string | undefined, conversationId: string): string | undefined {
  if (!pageId) return undefined;
  return `https://pancake.vn/${encodeURIComponent(pageId)}?c_id=${encodeURIComponent(conversationId)}`;
}

/** Ngày nhắn tin gần nhất trên Pancake (hai chiều, giờ VN) theo từng request — cho "Liên hệ gần nhất" của khách */
export async function lastChatByRequest(): Promise<Map<string, string>> {
  try {
    const rows = await (await sql()).query<{ request_id: string; day: string }>(
      "SELECT request_id, to_char(max(last_message_at) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day FROM app.chat_conversation WHERE request_id IS NOT NULL AND last_message_at IS NOT NULL GROUP BY 1",
    );
    return new Map(rows.map((r) => [r.request_id, r.day]));
  } catch {
    return new Map();
  }
}
