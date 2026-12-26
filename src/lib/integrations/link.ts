import "server-only";
import { sql } from "../data/sql";
import { phoneKey, samePhone } from "../domain/customer";
import { currentThread, vnDay } from "../inbox";
import { SAME_PERSON, chatSearchSql, mineSql } from "./leads";
import { realEmail } from "./pancake";
import { pancakeStaffMap, resolveAssignees } from "./staff";

/** 1 hội thoại trong ô chọn "Gắn chat Pancake" */
export interface LinkableChat {
  id: string;
  channelName: string;
  platform?: string;
  type: string;
  customerName?: string;
  phone?: string;
  email?: string;
  snippet?: string;
  lastCustomerMessageAt?: string;
  status: "NEW" | "LEAD" | "LINKED" | "IGNORED";
  requestId?: string;
  requestCode?: string;
  requestName?: string;
  /** Hội thoại đã gắn: request đó (để xem trước khi tạo trùng) */
  requestHref?: string;
  requestSales?: string;
  requestStatus?: string;
  /** Trùng SĐT / email với khách đang xét, hoặc cùng người (Facebook) với chat đã gắn */
  matched: boolean;
  /** Người đang được gán trên Pancake */
  assignees?: string[];
  /** Hội thoại của sales khác (chỉ hiện khi trùng SĐT / email khách đang xét): bỏ SĐT, email, nội dung; không gắn được */
  locked?: boolean;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const str = (v: unknown) => (v == null || v === "" ? undefined : String(v));

/**
 * Tìm hội thoại để gắn vào request: trùng SĐT / email (hoặc cùng người trên Facebook với chat đã gắn) lên đầu, rồi chưa xử lý, rồi mới nhất.
 * mine: Sales — chỉ hội thoại của người này (Pancake gán, hoặc chuyến họ phụ trách); ngoài ra chỉ còn hội thoại trùng SĐT / email
 * khách đang xét, đã che (`locked`) để vẫn tránh được tạo trùng.
 */
export async function findLinkableChats(f: { q?: string; phones?: (string | undefined | null)[]; emails?: (string | undefined | null)[]; excludeRequestId?: string; mine?: string; limit?: number }): Promise<LinkableChat[]> {
  const keys = [...new Set(f.phones?.map((p) => phoneKey(p)).filter((k): k is string => !!k))];
  const emails = [...new Set(f.emails?.map((e) => e?.trim().toLowerCase()).filter((e): e is string => !!e))];
  const q = (f.q ?? "").trim();
  const args: unknown[] = [keys, emails];
  const where = ["c.customer_message_count > 0"];
  const req = f.excludeRequestId ? args.push(f.excludeRequestId) : 0;
  if (req) where.push(`c.request_id IS DISTINCT FROM $${req}::uuid`);
  // SQL chỉ so khoá tra (7 số cuối); trùng thật hay không do samePhone quyết ở dưới
  const samePerson = req ? `EXISTS (SELECT 1 FROM app.chat_conversation x WHERE x.request_id = $${req}::uuid AND ${SAME_PERSON("x", "c")})` : "false";
  const matched = `COALESCE((cardinality($1::text[]) > 0 AND right(regexp_replace(c.phone, '\\D', '', 'g'), 7) = ANY($1::text[]))
                OR (cardinality($2::text[]) > 0 AND lower(c.email) = ANY($2::text[])), false)`;
  const own = f.mine ? mineSql(`$${args.push(f.mine)}`) : "true";
  if (f.mine) where.push(`(${own} OR ${matched} OR ${samePerson})`);
  if (q) where.push(chatSearchSql(q, args));
  const limit = Math.min(Math.max(f.limit ?? 20, 1), 50);
  let rows: Record<string, unknown>[];
  try {
    rows = await (await sql()).query(
      `SELECT c.id, ch.name AS channel_name, ch.platform, c.type, c.customer_name, c.phone, c.email, c.snippet,
              ${ts("c.last_customer_message_at")} AS last_cust, c.status, c.request_id, r.code AS request_code, r.customer_name AS request_name,
              ${matched} AS matched, ${samePerson} AS same_person, ${own} AS own, c.assignee_ids
         FROM app.chat_conversation c
         JOIN app.integration_channel ch ON ch.id = c.channel_id
         LEFT JOIN app.request r ON r.id = c.request_id
        WHERE ${where.join(" AND ")}
        ORDER BY matched DESC, same_person DESC, (c.status IN ('NEW','IGNORED')) DESC, c.last_customer_message_at DESC NULLS LAST
        LIMIT ${limit}`,
      args,
    );
  } catch {
    return [];
  }
  const staff = await pancakeStaffMap();
  const all = rows.map((r) => ({
    id: String(r.id),
    channelName: String(r.channel_name),
    platform: str(r.platform),
    type: String(r.type ?? "INBOX"),
    customerName: str(r.customer_name),
    phone: str(r.phone),
    email: realEmail(str(r.email)),
    snippet: str(r.snippet),
    lastCustomerMessageAt: str(r.last_cust),
    status: r.status as LinkableChat["status"],
    requestId: str(r.request_id),
    requestCode: str(r.request_code),
    requestName: str(r.request_name),
    matched: !!r.same_person || (!!r.matched && (emails.includes(String(r.email ?? "").toLowerCase()) || !!f.phones?.some((p) => samePhone(p, str(r.phone))))),
    assignees: resolveAssignees(r.assignee_ids, staff).map((a) => a.name),
    locked: !r.own,
  }));
  // 7 số cuối có thể trùng số của người khác: hội thoại của người khác chỉ hiện khi trùng thật
  return all.filter((c) => !c.locked || c.matched).map((c) => (c.locked ? { ...c, phone: undefined, email: undefined, snippet: undefined } : c));
}

/** Dữ liệu điền sẵn form tạo request từ 1 hội thoại */
export interface ChatPrefill {
  id: string;
  customerName: string;
  phone: string;
  email: string;
  platform?: string;
  channelName: string;
  /** Tin của khách trong đợt trao đổi hiện tại (gộp, tối đa 1500 ký tự) */
  customerNotes: string;
  /** Ngày khách mở đầu đợt trao đổi này (giờ VN) */
  receivedAt?: string;
  /** Quảng cáo gần nhất khách bấm để nhắn */
  adId?: string;
  status: LinkableChat["status"];
}

export async function chatPrefill(id: string): Promise<ChatPrefill | null> {
  const s = await sql();
  const [c] = await s.query(
    `SELECT c.id, c.customer_name, c.phone, c.email, c.status, c.ad_id, ${ts("c.handled_at")} AS handled_at, ch.platform, ch.name AS channel_name
       FROM app.chat_conversation c JOIN app.integration_channel ch ON ch.id = c.channel_id WHERE c.id = $1::uuid`,
    [id],
  );
  if (!c) return null;
  const msgs = await s.query<{ body: string | null; from_customer: boolean; sent: string }>(
    `SELECT body, from_customer, ${ts("m.sent_at")} AS sent FROM (SELECT * FROM app.chat_message WHERE conversation_id = $1::uuid ORDER BY sent_at DESC LIMIT 1000) m ORDER BY m.sent_at, m.id`,
    [id],
  );
  return {
    id: String(c.id),
    customerName: str(c.customer_name) ?? "",
    phone: str(c.phone) ?? "",
    email: realEmail(str(c.email)) ?? "",
    platform: str(c.platform),
    channelName: String(c.channel_name),
    ...leadThread(msgs.map((m) => ({ body: m.body ?? undefined, fromCustomer: m.from_customer, sentAt: m.sent })), str(c.handled_at)),
    adId: str(c.ad_id),
    status: c.status as LinkableChat["status"],
  };
}

/** Ngày nhận + ghi chú của khách, chỉ lấy từ đợt trao đổi hiện tại (`currentThread`) — dùng chung cho Pancake Leads, form Request mới, AI */
export function leadThread(messages: { body?: string; fromCustomer: boolean; sentAt: string }[], handledAt?: string): { customerNotes: string; receivedAt?: string } {
  const thread = currentThread(messages, handledAt);
  return {
    customerNotes: thread.filter((m) => m.fromCustomer && m.body).map((m) => m.body).join("\n").slice(0, 1500),
    receivedAt: thread[0] && vnDay(thread[0].sentAt),
  };
}

/** Nguồn request mặc định theo nền tảng của trang (lấy từ danh sách nguồn ở Thông số kinh doanh) */
export function defaultChatSource(sources: string[], platform?: string): string {
  const p = (platform ?? "facebook").toLowerCase();
  const re = p.includes("insta") ? /insta/i : p.includes("zalo") ? /zalo/i : p.includes("tiktok") ? /tiktok/i : /fanpage|facebook|fb page|messenger/i;
  return sources.find((s) => re.test(s)) ?? "";
}
