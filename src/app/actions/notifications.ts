"use server";

import { revalidatePath } from "next/cache";
import { listNotifications, markAllRead, notificationHref } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { requireUser } from "@/lib/session";

export async function markAllNotificationsRead() {
  const user = await requireUser();
  await markAllRead(user.id);
  revalidatePath("/", "layout");
}

export interface PanelItem {
  id: string;
  kind: string;
  unread: boolean;
  mention: boolean;
  /** Ai / việc gì — 1 dòng */
  head: string;
  body?: string;
  at: string;
  href?: string;
  /** Nhóm theo chuyến đi */
  groupKey: string;
  groupLabel: string;
  target?: { requestId?: string; bookingId?: string };
  /** Việc tiếp theo theo loại tin (ngoài Mở) */
  extra?: { label: string; href: string }[];
}

/** Dữ liệu ngăn thông báo (giao diện mới) — tải khi mở chuông */
export async function notificationPanel(): Promise<PanelItem[]> {
  const user = await requireUser();
  // Tin chưa đọc lấy riêng: tin cũ hơn 80 tin mới nhất vẫn phải hiện, không thì chuông báo còn mà ngăn trống
  const [latest, unread, d] = await Promise.all([listNotifications(user.id, { limit: 80 }), listNotifications(user.id, { unreadOnly: true, limit: 300 }), db()]);
  const list = [...new Map([...latest, ...unread].map((n) => [n.id, n])).values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const users = new Map(d.users.map((u) => [u.id, u]));
  return list.map((n) => {
    const actor = n.actorId ? users.get(n.actorId) : undefined;
    const r = n.requestId ? d.requests.find((x) => x.id === n.requestId) : undefined;
    const b = n.bookingId ? d.bookings.find((x) => x.id === n.bookingId) : undefined;
    const rv = n.quoteId ? d.quotes.find((x) => x.id === n.quoteId)?.revision : undefined;
    const head =
      n.kind === "MENTION" ? `${actor?.name ?? "?"} nhắc bạn`
      : n.kind === "QUOTE_CONFIRMED" ? `Khách đã xác nhận chương trình RV${rv ?? ""}`
      : n.kind === "QUOTE_VIEWED" ? `Khách đã mở chương trình RV${rv ?? ""}`
      : n.kind === "SUPPLIER_REPLY" ? (n.text ?? "Nhà cung cấp đã trả lời yêu cầu đặt dịch vụ")
      : (n.text ?? "Thông báo");
    const label = b ? `${b.bookingNo} · ${b.customerName}` : r ? `${r.customerName}${r.code ? ` · ${r.code}` : ""}` : "Khác";
    return {
      id: n.id, kind: n.kind, unread: !n.readAt, mention: n.kind === "MENTION", head, body: n.body, at: n.createdAt,
      href: notificationHref(n), groupKey: b?.id ?? r?.id ?? "other", groupLabel: label,
      target: n.kind === "MENTION" ? (b ? { bookingId: b.id } : r ? { requestId: r.id } : undefined) : undefined,
      extra: extraActions(n.kind, r?.id, b?.id, !!r?.bookingId),
    };
  });
}

/** Nút việc tiếp theo trong ngăn thông báo (UX-PLAN 1.2) — chỉ dẫn tới đúng chỗ làm, không tự đổi dữ liệu */
function extraActions(kind: string, requestId?: string, bookingId?: string, converted?: boolean): PanelItem["extra"] {
  if (!bookingId && requestId) {
    if (kind === "QUOTE_MESSAGE") return [{ label: "Báo giá", href: `/requests/${requestId}/quotes` }];
    if (kind === "QUOTE_VIEWED") return [{ label: "Ghi follow-up", href: `/requests/${requestId}/follow-up` }];
    if (kind === "QUOTE_CONFIRMED" && !converted) return [{ label: "Chốt booking", href: `/requests/${requestId}` }];
    return undefined;
  }
  if (!bookingId) return undefined;
  if (kind === "BOOKING_CHANGED") return [{ label: "Xem Booking form", href: `/bookings/${bookingId}/services` }];
  if (kind === "SUPPLIER_REPLY" && converted !== undefined && requestId) return [{ label: "Chat khách", href: `/bookings/${bookingId}/chat` }];
  if (kind === "QUOTE_CONFIRMED") return [{ label: "Invoice & đợt thu", href: `/bookings/${bookingId}/payments` }];
  return undefined;
}

export async function markNotificationRead(id: string) {
  const user = await requireUser();
  await (await sql()).query("UPDATE app.notification SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL", [id, user.id]);
  revalidatePath("/", "layout");
}
