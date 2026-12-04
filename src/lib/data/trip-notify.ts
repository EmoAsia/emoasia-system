import { todayISO } from "@/lib/domain/dates";
import type { Booking, User } from "@/lib/domain/types";
import { isManagerRole, isOpsTeam } from "@/lib/rbac";
import { db } from "./repo";
import { insertRow } from "./rows";

type Query = Parameters<typeof insertRow>[0];
type Kind = "BOOKING_CHANGED" | "SUPPLIER_REPLY" | "OPS_ASSIGNED";

/**
 * Thông báo phối hợp sales ↔ điều hành (dùng lại các loại thông báo có sẵn, chữ nằm ở `text`).
 * Người gây ra thay đổi không tự nhận thông báo.
 */
export async function sendNotice(q: Query, b: Booking, actorId: string | undefined, to: string[], text: string, kind: Kind, group?: string) {
  for (const uid of [...new Set(to)].filter((x) => x && x !== actorId)) {
    if (group) {
      // Gom: thông báo cùng nhóm, chưa đọc, của cùng người trong 30 phút → nối thêm thay vì tạo mới
      const prefix = `${group}: `;
      const hit = await q<{ id: string }>(
        `UPDATE app.notification SET text = left(text || ' · ' || $1, 600), created_at = now()
          WHERE id = (SELECT id FROM app.notification
                       WHERE user_id = $2 AND booking_id = $3 AND kind = $4 AND actor_id IS NOT DISTINCT FROM $5 AND read_at IS NULL
                         AND left(text, length($6)) = $6 AND created_at > now() - interval '30 minutes'
                       ORDER BY created_at DESC LIMIT 1)
          RETURNING id`,
        [text, uid, b.id, kind, actorId ?? null, prefix],
      );
      if (hit.length) continue;
      await insertRow(q, "notification", { userId: uid, actorId, kind, bookingId: b.id, requestId: b.requestId, text: `${prefix}${text}` });
      continue;
    }
    await insertRow(q, "notification", { userId: uid, actorId, kind, bookingId: b.id, requestId: b.requestId, text });
  }
}

/** Người điều hành nhận tin của booking: người phụ trách, chưa phân công thì cả team Ops */
export async function opsRecipients(b: Booking): Promise<string[]> {
  if (b.opsOwnerId) return [b.opsOwnerId];
  return (await db()).users.filter(isOpsTeam).map((u) => u.id);
}

/** Báo điều hành (chỉ khi booking đã gửi điều hành) + ghi Nhật ký điều hành */
export async function notifyOps(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string, opts: { log?: boolean; group?: string } = {}) {
  if (b.opsStatus === "NOT_SENT") return;
  if (opts.log !== false) await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: opts.group ? `${opts.group}: ${text}` : text, byId: actor?.id });
  await sendNotice(q, b, actor?.id, await opsRecipients(b), text, "BOOKING_CHANGED", opts.group);
}

/** Báo sales của booking (sales chính + sales hỗ trợ) */
export async function notifySales(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string, opts: { kind?: Kind; group?: string } = {}) {
  await sendNotice(q, b, actor?.id, [b.salesId, ...(b.supportSalesId ? [b.supportSalesId] : [])], text, opts.kind ?? "BOOKING_CHANGED", opts.group);
}

/** Báo Quản lý (Quản lý + Ops Manager đang hoạt động) */
export async function notifyManagers(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string) {
  const to = (await db()).users.filter((u) => u.active && isManagerRole(u.role)).map((u) => u.id);
  await sendNotice(q, b, actor?.id, to, text, "BOOKING_CHANGED");
}
