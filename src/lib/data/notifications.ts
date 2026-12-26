import "server-only";
import { fromRow } from "./rows";
import { sql } from "./sql";

export interface AppNotification {
  id: string;
  userId: string;
  actorId?: string;
  kind: "MENTION" | "QUOTE_VIEWED" | "QUOTE_CONFIRMED" | "SUPPLIER_REPLY" | "BOOKING_CHANGED" | "SETTLEMENT" | "OPS_ASSIGNED" | "LEAD_ASSIGNED" | "QUOTE_MESSAGE" | "SYSTEM";
  text?: string;
  quoteId?: string;
  noteId?: string;
  requestId?: string;
  bookingId?: string;
  /** Địa chỉ mở thẳng (hội thoại Pancake, trang Tích hợp…); trống → theo request / booking */
  link?: string;
  body?: string;
  createdAt: string;
  readAt?: string;
}

const ISO = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export async function unreadCount(userId: string): Promise<number> {
  const rows = await (await sql()).query<{ n: number | string }>(
    "SELECT count(*)::int AS n FROM app.notification WHERE user_id = $1 AND read_at IS NULL",
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Thông báo của người dùng (kèm nội dung note), mới nhất trước */
export async function listNotifications(userId: string, opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<AppNotification[]> {
  const rows = await (await sql()).query(
    `SELECT n.id, n.user_id, n.actor_id, n.kind, n.note_id, n.request_id, n.booking_id, n.quote_id, n.text, n.link, i.body,
            ${ISO("n.created_at")} AS created_at, ${ISO("n.read_at")} AS read_at
     FROM app.notification n LEFT JOIN app.internal_note i ON i.id = n.note_id
     WHERE n.user_id = $1 ${opts.unreadOnly ? "AND n.read_at IS NULL" : ""}
     ORDER BY n.created_at DESC LIMIT $2`,
    [userId, opts.limit ?? 100],
  );
  return rows.map((r) => fromRow<AppNotification>(r));
}

/** Đánh dấu đã đọc mọi thông báo của 1 chuyến đi (khi người dùng mở chuyến đi đó) */
export async function markTripRead(userId: string, ids: { requestId?: string; bookingId?: string }): Promise<number> {
  const rows = await (await sql()).query(
    `UPDATE app.notification SET read_at = now()
     WHERE user_id = $1 AND read_at IS NULL AND (request_id = $2::uuid OR booking_id = $3::uuid) RETURNING id`,
    [userId, ids.requestId ?? null, ids.bookingId ?? null],
  );
  return rows.length;
}

export async function markAllRead(userId: string) {
  await (await sql()).query("UPDATE app.notification SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [userId]);
}

/** Đánh dấu đã đọc thông báo mở tới 1 địa chỉ (khi người dùng đang xem chính địa chỉ đó) */
export async function markLinkRead(userId: string, link: string) {
  await (await sql()).query("UPDATE app.notification SET read_at = now() WHERE user_id = $1 AND link = $2 AND read_at IS NULL", [userId, link]);
}

/** Đường dẫn mở thông báo; không có khi tin không gắn chuyến nào (vd. request vừa chuyển cho người khác) */
export function notificationHref(n: Pick<AppNotification, "requestId" | "bookingId" | "link"> & { kind?: AppNotification["kind"] }): string | undefined {
  if (n.link) return n.link;
  if ((n.kind === "SUPPLIER_REPLY" || n.kind === "BOOKING_CHANGED" || n.kind === "OPS_ASSIGNED") && n.bookingId) return `/bookings/${n.bookingId}/ops`;
  if (n.kind === "SETTLEMENT" && n.bookingId) return `/bookings/${n.bookingId}/payments`;
  // Khách mở / xác nhận chương trình của booking → mục Chương trình
  if ((n.kind === "QUOTE_CONFIRMED" || n.kind === "QUOTE_VIEWED") && n.bookingId) return `/bookings/${n.bookingId}/quotes`;
  if (n.bookingId) return `/bookings/${n.bookingId}`;
  if (n.requestId) return `/requests/${n.requestId}`;
  return undefined;
}
