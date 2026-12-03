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

/** URL kiểm tra kết nối: 1 lần gọi danh sách hội thoại trong 1 phút gần nhất (nhẹ) */
export function pancakeCheckUrl(pageId: string, token: string, nowSec = Math.floor(Date.now() / 1000)) {
  const u = new URL(`${PANCAKE_API}/v2/pages/${encodeURIComponent(pageId)}/conversations`);
  u.searchParams.set("page_access_token", token);
  u.searchParams.set("since", String(nowSec - 60));
  u.searchParams.set("until", String(nowSec));
  return u.toString();
}

/** Che token trong chuỗi lỗi / log */
export const redactToken = (s: string, token: string) => (token ? s.split(token).join("•••") : s);
