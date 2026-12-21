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
  href: string;
  /** Nhóm theo chuyến đi */
  groupKey: string;
  groupLabel: string;
  target?: { requestId?: string; bookingId?: string };
}

/** Dữ liệu ngăn thông báo (giao diện mới) — tải khi mở chuông */
export async function notificationPanel(): Promise<PanelItem[]> {
  const user = await requireUser();
  const [list, d] = await Promise.all([listNotifications(user.id, { limit: 80 }), db()]);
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
    };
  });
}

export async function markNotificationRead(id: string) {
  const user = await requireUser();
  await (await sql()).query("UPDATE app.notification SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL", [id, user.id]);
  revalidatePath("/", "layout");
}
