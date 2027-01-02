/**
 * Pancake (pages.fm) — hàm thuần dùng cho webhook + gọi API. Có test (tests/pancake.test.ts).
 * Tài liệu: https://developer.pancake.biz (REST: openapi/openapi.yaml, webhook: openapi/webhook.yaml).
 */
export const PANCAKE_API = "https://pages.fm/api/public_api";
/** Pancake gửi mọi webhook từ 1 IP cố định (theo tài liệu) */
export const PANCAKE_WEBHOOK_IP = "203.171.22.6";

export interface PancakeEventInfo {
  pageId: string;
  eventType: string;
  /** Khoá chống trùng (Pancake có thể gửi lại cùng sự kiện) */
  dedupeKey: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** Đọc phần đầu của 1 webhook Pancake; null nếu không đúng dạng */
export function parsePancakeEvent(body: unknown): PancakeEventInfo | null {
  const b = obj(body);
  const eventType = str(b.event_type);
  if (!eventType) return null;
  const data = obj(b.data);
  const pageId = str(b.page_id) || str(obj(data.conversation).page_id) || str(obj(data.message).page_id);
  if (!pageId && eventType !== "subscription") return null;
  const msg = obj(data.message);
  const conv = obj(data.conversation);
  const post = obj(data.post);
  const ref =
    str(b.request_id) ||
    (str(msg.id) && `msg:${str(msg.id)}:${str(msg.updated_at) || str(msg.inserted_at)}`) ||
    (str(conv.id) && `conv:${str(conv.id)}:${str(conv.updated_at) || str(b.timestamp)}`) ||
    (str(post.id) && `post:${str(post.id)}:${str(post.updated_at) || str(b.timestamp)}`) ||
    `${eventType}:${str(b.timestamp) || JSON.stringify(b).length}`;
  return { pageId, eventType, dedupeKey: `${eventType}:${ref}` };
}

/** IP thật của người gọi (Vercel đặt IP gốc ở đầu x-forwarded-for) */
export const clientIp = (forwardedFor: string | null, realIp: string | null) => (forwardedFor ?? "").split(",")[0].trim() || (realIp ?? "").trim();

/** GET hội thoại có hoạt động trong khoảng thời gian (API v2, tối đa 60 hội thoại, mới nhất trước) */
export function pancakeConversationsUrl(pageId: string, token: string, sinceSec: number, untilSec: number) {
  const u = new URL(`${PANCAKE_API}/v2/pages/${encodeURIComponent(pageId)}/conversations`);
  u.searchParams.set("page_access_token", token);
  u.searchParams.set("since", String(sinceSec));
  u.searchParams.set("until", String(untilSec));
  return u.toString();
}
/** GET danh sách hội thoại đi từ mới về cũ, 60 / trang; `lastId` = hội thoại cuối trang trước → trang kế (API v2) */
export function pancakeConversationPageUrl(pageId: string, token: string, lastId?: string) {
  const u = new URL(`${PANCAKE_API}/v2/pages/${encodeURIComponent(pageId)}/conversations`);
  u.searchParams.set("page_access_token", token);
  u.searchParams.set("order_by", "updated_at");
  if (lastId) u.searchParams.set("last_conversation_id", lastId);
  return u.toString();
}
/** URL kiểm tra kết nối: hội thoại trong 1 phút gần nhất (nhẹ) */
export const pancakeCheckUrl = (pageId: string, token: string, nowSec = Math.floor(Date.now() / 1000)) => pancakeConversationsUrl(pageId, token, nowSec - 60, nowSec);

/** Che token trong chuỗi lỗi / log */
export const redactToken = (s: string, token: string) => (token ? s.split(token).join("•••") : s);

// ---------------- GĐ1: dựng hội thoại / tin nhắn từ sự kiện ----------------

export interface ParsedConversation {
  externalId: string;
  type: string;
  customerExtId?: string;
  pancakeCustomerId?: string;
  customerName?: string;
  email?: string;
  snippet?: string;
  postId?: string;
  postText?: string;
  /** Nhân viên Pancake đang được gán (UUID); undefined = sự kiện không có thông tin gán (giữ nguyên giá trị cũ) */
  assigneeIds?: string[];
  /** Mã tag đang gắn trên Pancake; undefined = sự kiện không có thông tin tag (giữ nguyên giá trị cũ) */
  tagIds?: number[];
  /** Thời điểm sự kiện theo Pancake (ISO, từ `timestamp` giây) — sự kiện đến muộn không ghi đè người gán / tag mới hơn */
  eventAt?: string;
}

export interface ParsedMessage {
  externalId: string;
  fromCustomer: boolean;
  senderName?: string;
  body?: string;
  attachments?: unknown[];
  /** ISO UTC */
  sentAt: string;
  /** Tin trang gửi tự động (trả lời tức thì của Facebook, bot…) — chưa tính là đã có người trả lời khách */
  auto?: boolean;
  phones: string[];
  emails: string[];
  /** Khách đến từ quảng cáo: đính kèm `ad_click` (Pancake gắn vào tin khi khách bấm quảng cáo để nhắn) */
  adId?: string;
}

/** Thời gian Pancake ("2024-12-25T11:06:07.000000", UTC, thiếu Z) → ISO */
export function pancakeTime(v: unknown, fallback = new Date().toISOString()): string {
  const s = str(v);
  if (!s) return fallback;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

/** 9–15 chữ số, ngăn cách tối đa 3 ký tự; không cắt giữa một dãy số ("0912345678 - 0987654321" là 2 số) */
const PHONE_RE = /(?<!\d)\+?\d(?:[ \u00a0.\-()]{0,3}\d){8,14}(?!\d)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Chuẩn hoá SĐT: giữ + đầu, bỏ ký tự ngăn cách và "(0)" sau mã nước; 9–15 chữ số */
export function normalizePhone(raw: string): string | null {
  const plus = raw.trim().startsWith("+");
  const digits = raw.replace(/\(0\)/g, "").replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 15) return null;
  return (plus ? "+" : "") + digits;
}

/** Từ đứng sau một con số không phải SĐT: "+61 412 555 018 2 adults", "0912 345 678 10am", "… 12 Jan" */
const UNIT = "adults?|pax|people|persons?|kids?|child(?:ren)?|guests?|travell?ers?|infants?|bab(?:y|ies)|of\\s+us|days?|nights?|weeks?|months?|years?|yrs?|rooms?|am|pm|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|người|nguoi|khách|khach|bé|trẻ|tuổi|tuoi|ngày|ngay|đêm|dem|tháng|thang|phòng|phong";

/** Ngày tháng, giờ, số lượng, số tiền trong tin: bỏ trước khi dò SĐT ("25.12.2026 - 05.01.2027", "45.000.000 - 50.000.000 VND" ghép lại dài đúng như SĐT) */
const NOT_PHONE = [
  /(?<![\d+])(?:19|20)\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:[12]\d|3[01]|0?[1-9])(?!\d)/g,
  /(?<![\d+][-./]?)(?:[12]\d|3[01]|0?[1-9])[-./](?:[12]\d|3[01]|0?[1-9])[-./](?:20)?\d{2}(?![-./]?\d)/g,
  // "24/12", "12/2027", "10:30"
  /(?<![\d+])\d{1,2}(?:\/(?:\d{1,2}|20\d{2})|[:h]\d{2})(?![\d/])/g,
  new RegExp(`(?<![\\d+])\\d{1,2}(?:\\s*[-–]\\s*\\d{1,2})?\\s*(?:${UNIT})(?![\\p{L}\\d])`, "giu"),
  // Tiền có ký hiệu trước / sau
  /(?:[$€£₫]|\b(?:usd|vnd|eur|aud))\s*\d[\d.,]*/gi,
  /(?<![\d+])\d[\d.,]*\s*(?:[$€£₫đ]|(?:usd|vnđ|vnd|eur|aud|triệu|tr|k|million|mil)(?![\p{L}]))/giu,
  // Nhóm nghìn lặp lại: 45.000.000
  /(?<![\d+.,-])[1-9]\d{0,2}(?:[.,]\d{3}){2,}(?![\d])/g,
];

/** SĐT trong 1 đoạn chữ. Số không có dấu + chỉ nhận khi bắt đầu bằng 0 hoặc dài 9–12 số (mã đơn, mã quảng cáo… dài hơn) */
export function findPhones(text?: string | null): string[] {
  if (!text) return [];
  const clean = NOT_PHONE.reduce((t, re) => t.replace(re, " | "), text.replace(/\(0\)/g, "").replace(/\s*[\r\n]+\s*/g, " | "));
  const out = new Set<string>();
  for (const m of clean.match(PHONE_RE) ?? []) {
    // "10-20 2027 5 pax": cụm có năm đứng riêng, mở đầu bằng số ngày
    if (/^\d{1,2}\D/.test(m) && /(?<!\d)20[2-4]\d(?!\d)/.test(m)) continue;
    const p = normalizePhone(m);
    if (p && (p.startsWith("+") || p.startsWith("0") || p.length <= 12)) out.add(p);
  }
  return [...out];
}

/** Số đáng tin nhất trong tin: ưu tiên số khách ghi kèm mã nước */
export const bestPhone = (phones: string[]): string | undefined => phones.find((p) => p.startsWith("+")) ?? phones[0];

/**
 * Email giả Pancake tự đặt cho khách Facebook / Instagram (nền tảng không cho biết email thật): "<mã người dùng>@facebook.com".
 * Không phải email của khách → bỏ qua (không lưu, không điền form, không dùng để ghép khách).
 */
export function isPlaceholderEmail(email?: string | null): boolean {
  return /^[0-9]+@(facebook|instagram|messenger)\.com$/i.test((email ?? "").trim());
}

/** Email thật (bỏ email giả của nền tảng); rỗng → undefined */
export const realEmail = (email?: string | null): string | undefined => {
  const e = (email ?? "").trim().toLowerCase();
  return e && !isPlaceholderEmail(e) ? e : undefined;
};

export const findEmails = (text?: string | null) => [...new Set((text ?? "").match(EMAIL_RE)?.map((e) => e.toLowerCase()).filter((e) => !isPlaceholderEmail(e)) ?? [])];

/** SĐT Pancake tự phát hiện (phone_info: mảng object, cấu trúc không cố định) */
function phonesFromInfo(info: unknown): string[] {
  if (!Array.isArray(info)) return [];
  const out = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === "string" || typeof v === "number") {
      const p = normalizePhone(String(v));
      if (p) out.add(p);
    } else if (v && typeof v === "object") Object.values(v as Obj).forEach(visit);
  };
  info.forEach(visit);
  return [...out];
}

/** Đọc hội thoại (+ tin nhắn nếu có) từ 1 sự kiện `messaging` / `conversation` */
export function parseChatEvent(body: unknown): { conversation: ParsedConversation; message?: ParsedMessage } | null {
  const b = obj(body);
  const pageId = str(b.page_id);
  const data = obj(b.data);
  const conv = obj(data.conversation);
  const msg = obj(data.message);
  const post = obj(data.post);
  const convId = str(conv.id) || str(msg.conversation_id);
  if (!convId) return null;
  const cFrom = obj(conv.from);
  const conversation: ParsedConversation = {
    externalId: convId,
    type: str(conv.type) || str(msg.type) || "INBOX",
    customerExtId: str(cFrom.id) || undefined,
    pancakeCustomerId: str(conv.customer_id) || undefined,
    customerName: str(cFrom.name) || undefined,
    email: realEmail(str(cFrom.email)),
    snippet: str(conv.snippet) || undefined,
    postId: str(post.id) || undefined,
    postText: str(post.message) ? str(post.message).slice(0, 300) : undefined,
    assigneeIds: Array.isArray(conv.assignee_ids) ? [...new Set(conv.assignee_ids.map(str).filter(Boolean))] : undefined,
    tagIds: Array.isArray(conv.tags) ? tagIdList(conv.tags) : undefined,
    eventAt: typeof b.timestamp === "number" && b.timestamp > 0 ? new Date(b.timestamp * 1000).toISOString() : undefined,
  };
  if (!str(msg.id)) return { conversation };
  const message = parseChatMessage(msg, pageId);
  const fromCustomer = message.fromCustomer;
  if (fromCustomer && !conversation.customerName && message.senderName) conversation.customerName = message.senderName;
  return { conversation, message };
}

/** Kết quả API danh sách hội thoại → hội thoại + thời điểm hoạt động cuối; null nếu Pancake báo lỗi */
export function parseConversationsResponse(body: unknown, pageId: string): { conversation: ParsedConversation; updatedAt: string }[] | null {
  const list = obj(body).conversations;
  if (!Array.isArray(list)) return null;
  return list.flatMap((c) => {
    const conversation = parseChatEvent({ page_id: pageId, data: { conversation: c } })?.conversation;
    const updatedAt = pancakeTime(obj(c).updated_at, "");
    return conversation && updatedAt ? [{ conversation: { ...conversation, eventAt: updatedAt }, updatedAt }] : [];
  });
}

/** 1 tin nhắn Pancake (webhook hoặc API Get messages) → tin đã chuẩn hoá */
export function parseChatMessage(raw: unknown, pageId: string): ParsedMessage {
  const msg = obj(raw);
  const mFrom = obj(msg.from);
  // Tin của trang / nhân viên: from.id = page_id hoặc có admin_id (nhân viên trả lời trên Pancake)
  const fromCustomer = !!str(mFrom.id) && str(mFrom.id) !== pageId && !str(mFrom.admin_id);
  const text = str(msg.message) || str(msg.original_message);
  return {
    externalId: str(msg.id),
    fromCustomer,
    auto: !fromCustomer && (mFrom.is_automated === true || mFrom.ai_generated === true || !(str(mFrom.admin_id) || str(mFrom.uid) || str(mFrom.admin_name))),
    senderName: str(mFrom.name) || str(mFrom.admin_name) || undefined,
    body: text ? stripHtml(text) : undefined,
    attachments: Array.isArray(msg.attachments) && msg.attachments.length ? msg.attachments : undefined,
    sentAt: pancakeTime(msg.inserted_at),
    phones: fromCustomer ? [...new Set([...phonesFromInfo(msg.phone_info), ...findPhones(text)])] : [],
    emails: fromCustomer ? findEmails(text) : [],
    adId: adIdOf(msg.attachments),
  };
}

/** ad_id trong đính kèm `ad_click` của 1 tin (lấy cái cuối nếu có nhiều) */
export function adIdOf(attachments: unknown): string | undefined {
  if (!Array.isArray(attachments)) return undefined;
  const ids = attachments.map(obj).filter((a) => str(a.type) === "ad_click").map((a) => str(a.ad_id)).filter(Boolean);
  return ids.at(-1);
}

/** Pancake có thể trả nội dung dạng HTML (vd. <div></div> cho tin chỉ có ảnh) */
export function stripHtml(s: string): string {
  if (!/<[a-z/][^>]*>/i.test(s)) return s;
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(div|p)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Kết quả API Get messages → danh sách tin (bỏ tin không có id) */
export function parseMessagesResponse(body: unknown, pageId: string): ParsedMessage[] {
  const list = obj(body).messages;
  if (!Array.isArray(list)) return [];
  return list.map((m) => parseChatMessage(m, pageId)).filter((m) => m.externalId);
}

const enc = encodeURIComponent;
/** GET/POST tin của 1 hội thoại (API v1). currentCount: lấy 30 tin trước vị trí này */
export function pancakeMessagesUrl(pageId: string, conversationId: string, token: string, currentCount?: number): string {
  const q = new URLSearchParams({ page_access_token: token });
  if (currentCount) q.set("current_count", String(currentCount));
  return `${PANCAKE_API}/v1/pages/${enc(pageId)}/conversations/${enc(conversationId)}/messages?${q}`;
}

/** Nội dung gửi trả lời: inbox → reply_inbox; comment → trả lời công khai dưới comment gần nhất của khách */
export function buildReplyBody(type: string, text: string, commentId?: string): Record<string, string> {
  if (type === "COMMENT") {
    if (!commentId) throw new Error("Không tìm thấy comment của khách để trả lời");
    return { action: "reply_comment", message_id: commentId, message: text };
  }
  return { action: "reply_inbox", message: text };
}

/**
 * Quy tắc 24h của Meta: inbox chỉ trả lời tự do trong 24h kể từ tin cuối của khách
 * (ngoài 24h Facebook có thể từ chối). Comment không áp dụng.
 */
export function replyWindow(type: string, lastCustomerMessageAt: string | undefined, now = Date.now()): { hours?: number; outside24h: boolean } {
  if (type === "COMMENT" || !lastCustomerMessageAt) return { outside24h: false };
  const hours = (now - new Date(lastCustomerMessageAt).getTime()) / 3600_000;
  return { hours, outside24h: hours > 24 };
}

/**
 * Link / mã hội thoại Pancake người dùng dán vào → { pageId, conversationId }.
 * Nhận: https://pancake.vn/<page_id>?c_id=<mã> · …/conversations/<mã> · mã trần "<page_id>_<psid>".
 * Không đọc được → null. pageId có thể thiếu (mã không có tiền tố trang) → chọn trang theo mã sau.
 */
export function parsePancakeConversationRef(input: string): { pageId?: string; conversationId: string } | null {
  const s = input.trim();
  if (!s) return null;
  const ok = (v: string | null | undefined) => !!v && /^[A-Za-z0-9_.:-]{3,200}$/.test(v);
  const pageOf = (conv: string) => (/^(\d{5,})_/.exec(conv)?.[1]);
  if (/^https?:\/\//i.test(s)) {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      return null;
    }
    const parts = u.pathname.split("/").filter(Boolean);
    const cid = u.searchParams.get("c_id") ?? u.searchParams.get("conversation_id") ?? (parts.includes("conversations") ? parts[parts.indexOf("conversations") + 1] : undefined);
    if (!ok(cid)) return null;
    const pagePart = parts.find((p) => /^\d{5,}$/.test(p) || /^[a-z]+_\d{5,}$/i.test(p));
    return { pageId: pagePart ?? pageOf(cid!), conversationId: cid! };
  }
  if (!ok(s)) return null;
  return { pageId: pageOf(s), conversationId: s };
}

// ---------------- Nhân viên Pancake (người được gán hội thoại) ----------------

export interface PancakeStaff {
  /** UUID nhân viên phía Pancake (trùng với assignee_ids của hội thoại) */
  id: string;
  name: string;
  fbId?: string;
  /** Đã bị tắt trên trang */
  disabled: boolean;
}

/** GET danh sách nhân viên của trang (API v1) */
export const pancakeUsersUrl = (pageId: string, token: string) =>
  `${PANCAKE_API}/v1/pages/${enc(pageId)}/users?${new URLSearchParams({ page_access_token: token })}`;

/** Kết quả API Get list of users → nhân viên (đang dùng + đã tắt), bỏ dòng thiếu id */
export function parsePageUsers(body: unknown): PancakeStaff[] {
  const b = obj(body);
  const out = new Map<string, PancakeStaff>();
  const take = (list: unknown, disabled: boolean) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const u = obj(raw);
      const id = str(u.id);
      if (!id || out.has(id)) continue;
      out.set(id, { id, name: str(u.name) || id, fbId: str(u.fb_id) || undefined, disabled });
    }
  };
  take(b.users, false);
  take(b.disabled_users, true);
  return [...out.values()];
}

/** Tên để so khớp: bỏ dấu, đ → d, chữ thường, gộp khoảng trắng */
export const nameKey = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Gợi ý ghép nhân viên Pancake ↔ người dùng app theo tên (bỏ dấu, không phân biệt hoa thường).
 * Chỉ ghép khi đúng 1 người dùng khớp; trả Map<id nhân viên Pancake, id người dùng>.
 */
export function matchStaffByName(staff: { id: string; name: string }[], users: { id: string; name: string }[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const u of users) {
    const k = nameKey(u.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), u.id]);
  }
  const out = new Map<string, string>();
  for (const s of staff) {
    const hit = byName.get(nameKey(s.name));
    if (hit?.length === 1) out.set(s.id, hit[0]);
  }
  return out;
}

// ---------------- Tag hội thoại ----------------

/** Mã tag từ mảng `tags` (webhook: số; API hội thoại: object {id}); bỏ phần tử null / sai */
export function tagIdList(list: unknown[]): number[] {
  const out = new Set<number>();
  for (const raw of list) {
    const v = raw && typeof raw === "object" ? (raw as Obj).id : raw;
    const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
    if (Number.isInteger(n) && n >= 0) out.add(n);
  }
  return [...out];
}

export interface PancakeTag {
  id: number;
  text: string;
  color?: string;
}

/** GET danh sách tag của trang (API v1) */
export const pancakeTagsUrl = (pageId: string, token: string) =>
  `${PANCAKE_API}/v1/pages/${enc(pageId)}/tags?${new URLSearchParams({ page_access_token: token })}`;

/** POST gắn / gỡ 1 tag của hội thoại (API v1): body { action: "add" | "remove", tag_id }, trả `data` = mã các tag sau khi đổi */
export const pancakeConversationTagsUrl = (pageId: string, conversationId: string, token: string) =>
  `${PANCAKE_API}/v1/pages/${enc(pageId)}/conversations/${enc(conversationId)}/tags?${new URLSearchParams({ page_access_token: token })}`;

/** Kết quả API Get list tags → tag (bỏ dòng thiếu id / tên); nhận cả `tags` lẫn `data` */
export function parseTagsResponse(body: unknown): PancakeTag[] | null {
  const b = obj(body);
  const list = Array.isArray(body) ? body : Array.isArray(b.tags) ? b.tags : Array.isArray(b.data) ? b.data : null;
  if (!list) return null;
  const out = new Map<number, PancakeTag>();
  for (const raw of list) {
    const t = obj(raw);
    const [id] = tagIdList([t.id]);
    const text = str(t.text).trim() || str(t.name).trim();
    if (id === undefined || !text || out.has(id)) continue;
    const color = str(t.color);
    out.set(id, { id, text, color: /^#[0-9a-f]{3,8}$/i.test(color) ? color : undefined });
  }
  return [...out.values()];
}

/**
 * Số ngày từ tag chương trình. Tag thật kèm điểm đến: "7D6N - NC", "5D4N - ĐN", "VIP - 10D"; cũng nhận "7D6N" / "7d 6n" / "7N6Đ".
 * Tag follow-up ("FO5", "FO30-Last") và chữ thường không khớp → undefined.
 */
export function daysFromTag(text: string): number | undefined {
  const m = text.trim().match(/^(\d{1,2})\s*[DNĐ]\s*(\d{1,2})\s*[DNĐ](?![\p{L}\p{N}])/iu);
  if (!m) {
    const only = text.trim().match(/(?:^|[\s-])(\d{1,2})\s*D$/i);
    return only && Number(only[1]) > 0 ? Number(only[1]) : undefined;
  }
  const a = Number(m[1]);
  const b = Number(m[2]);
  // Ngày = đêm + 1 (hoặc bằng nhau với tour về đêm)
  const days = Math.max(a, b);
  return days > 0 && Math.abs(a - b) <= 1 ? days : undefined;
}

/** Tag chương trình → chữ điền sẵn ô Ref package ("7d6n -  NC" → "7D6N - NC"); nhiều tag khác nhau thì không đoán */
export function refFromTags(texts: string[]): string | undefined {
  const refs = new Set(texts.filter((t) => daysFromTag(t)).map((t) => t.trim().toUpperCase().replace(/\s+/g, " ").replace(/(\d)\s*([DNĐ])\s*(\d+)\s*([DNĐ])/, "$1$2$3$4")));
  return refs.size === 1 ? [...refs][0] : undefined;
}

// ---------------- Quảng cáo (tên quảng cáo / chiến dịch theo ad_id) ----------------

export interface PancakeAd {
  id: string;
  name?: string;
  campaignId?: string;
  campaignName?: string;
  accountId?: string;
  imageUrl?: string;
}

/** Tối đa 20 ad_id mỗi lần gọi */
export const PANCAKE_ADS_BATCH = 20;

/** GET chi tiết quảng cáo theo ad_id (API v1, Facebook) */
export const pancakeAdsUrl = (pageId: string, token: string, adIds: string[]) =>
  `${PANCAKE_API}/v1/pages/${enc(pageId)}/ads?${new URLSearchParams({ page_access_token: token, ad_ids: adIds.join(",") })}`;

/** Kết quả API Get ads → danh sách (quảng cáo Pancake chưa có thông tin chỉ có id) */
export function parseAdsResponse(body: unknown): PancakeAd[] {
  const list = obj(body).data;
  if (!Array.isArray(list)) return [];
  return list
    .map((raw) => {
      const a = obj(raw);
      const img = str(a.image_url);
      return {
        id: str(a.id),
        name: str(a.name) || undefined,
        campaignId: str(a.campaign_id) || undefined,
        campaignName: str(a.campaign_name) || undefined,
        accountId: str(a.account_id) || undefined,
        imageUrl: /^https:\/\//.test(img) ? img : undefined,
      };
    })
    .filter((a) => a.id);
}

/** Nguồn mặc định cho khách đến từ quảng cáo: mục "FB Ads" (hoặc mục có chữ "ads") trong danh mục nguồn */
export function adsSource(sources: string[]): string | undefined {
  return sources.find((s) => /\b(fb|facebook)\s*ads?\b/i.test(s)) ?? sources.find((s) => /\bads?\b/i.test(s));
}
