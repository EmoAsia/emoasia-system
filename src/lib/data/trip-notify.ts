import { todayISO } from "@/lib/domain/dates";
import type { Booking, Role, User } from "@/lib/domain/types";
import { insertRow } from "./rows";
import { rolesWith } from "@/lib/rbac";

type Query = Parameters<typeof insertRow>[0];
type Kind = "BOOKING_CHANGED" | "SUPPLIER_REPLY" | "OPS_ASSIGNED";

/** Lọc người dùng đang hoạt động, giữ thứ tự */
async function activeUsers(q: Query, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const on = new Set((await q<{ id: string }>("SELECT id FROM app.app_user WHERE active AND id = ANY($1::uuid[])", [ids])).map((r) => r.id));
  return ids.filter((x) => on.has(x));
}

/**
 * Thông báo phối hợp sales ↔ điều hành (dùng lại các loại thông báo có sẵn, chữ nằm ở `text`).
 * Người gây ra thay đổi không tự nhận thông báo; tài khoản đã khoá không nhận.
 */
export async function sendNotice(q: Query, b: Booking, actorId: string | undefined, to: string[], text: string, kind: Kind, group?: string, once?: boolean) {
  for (const uid of await activeUsers(q, [...new Set(to)].filter((x) => x && x !== actorId))) {
    // once: người nhận còn tin giống hệt chưa đọc của booking này → không gửi lại
    if (once && (await q(`SELECT 1 FROM app.notification WHERE user_id = $1 AND booking_id = $2 AND kind = $3 AND text = $4 AND read_at IS NULL LIMIT 1`, [uid, b.id, kind, text])).length) continue;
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

/**
 * Người điều hành nhận tin của booking: người phụ trách; chưa phân công (hoặc tài khoản người phụ trách đã khoá) thì team Ops có vai trò xem mọi booking (Ops Manager, Quản lý, Admin).
 * Truy vấn qua `q` (không dùng db()): hàm hay được gọi trong transaction, mở kết nối khác sẽ treo trên PGlite.
 */
export async function opsRecipients(q: Query, b: Booking): Promise<string[]> {
  if (b.opsOwnerId && (await activeUsers(q, [b.opsOwnerId])).length) return [b.opsOwnerId];
  // Team Ops chỉ là phân nhóm; chưa ai phụ trách thì báo người phân công được (role có ops.edit_all)
  const roles = rolesWith("ops.edit_all");
  const rows = await q<{ id: string }>(`SELECT id FROM app.app_user WHERE active AND 'OPS' = ANY(teams) AND role = ANY($1)`, [roles]);
  return rows.map((r) => r.id);
}

/** Báo điều hành (chỉ khi booking đã gửi điều hành) + ghi Nhật ký điều hành */
export async function notifyOps(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string, opts: { log?: boolean; group?: string } = {}) {
  if (b.opsStatus === "NOT_SENT") return;
  if (opts.log !== false) await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: opts.group ? `${opts.group}: ${text}` : text, byId: actor?.id });
  await sendNotice(q, b, actor?.id, await opsRecipients(q, b), text, "BOOKING_CHANGED", opts.group);
}

/** Báo sales của booking (sales chính + sales hỗ trợ). Text cố định nên dùng một hằng chung. */
export async function notifySales(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string, opts: { kind?: Kind; group?: string; once?: boolean } = {}) {
  await sendNotice(q, b, actor?.id, [b.salesId, ...(b.supportSalesId ? [b.supportSalesId] : [])], text, opts.kind ?? "BOOKING_CHANGED", opts.group, opts.once);
}

/** Báo Quản lý (Quản lý + Ops Manager đang hoạt động) */
export async function notifyManagers(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string) {
  const to = (await q<{ id: string }>(`SELECT id FROM app.app_user WHERE active AND role IN ('MANAGER', 'OPS_MANAGER')`)).map((r) => r.id);
  await sendNotice(q, b, actor?.id, to, text, "BOOKING_CHANGED");
}

/** Báo sales khi mọi dịch vụ đã được NCC xác nhận (không lặp lại khi sales chưa đọc tin trước) */
export const ALL_BOOKED_TEXT = "Đã đặt xong toàn bộ dịch vụ — sales gửi xác nhận cuối cho khách";
export async function notifyAllBooked(q: Query, b: Booking, actor: Pick<User, "id"> | undefined) {
  await notifySales(q, b, actor, ALL_BOOKED_TEXT, { kind: "SUPPLIER_REPLY", once: true });
}


/** Báo Kế toán (D26: tiền khách chờ xác nhận, đề nghị thanh toán) — người dùng vai trò Kế toán đang hoạt động */
export async function notifyFinance(q: Query, b: Booking, actor: Pick<User, "id"> | undefined, text: string) {
  const to = (await q<{ id: string }>(`SELECT id FROM app.app_user WHERE active AND role = 'ACCOUNTANT'`)).map((r) => r.id);
  // Chưa có ai vai trò Kế toán → Quản lý + Quản trị nhận thay, tránh đề nghị không ai biết
  const fallback = to.length ? [] : (await q<{ id: string }>(`SELECT id FROM app.app_user WHERE active AND role IN ('MANAGER', 'ADMIN')`)).map((r) => r.id);
  await sendNotice(q, b, actor?.id, [...to, ...fallback], text, "BOOKING_CHANGED");
}

/** Báo sales phụ trách / sales hỗ trợ khi người khác chốt / tạo booking cho họ (người tự làm không nhận) */
export async function notifyBookingSales(
  q: Query,
  b: Pick<Booking, "id" | "requestId" | "code" | "holdUntil">,
  actor: Pick<User, "id" | "name">,
  salesId: string | undefined,
  supportSalesId: string | undefined,
) {
  const bk = b as Booking, did = `${actor.name} ${b.holdUntil ? "tạo booking giữ chỗ" : "chốt booking"} ${b.code}`;
  if (salesId) await sendNotice(q, bk, actor.id, [salesId], `${did} — bạn là sales phụ trách`, "BOOKING_CHANGED");
  if (supportSalesId && supportSalesId !== salesId) await sendNotice(q, bk, actor.id, [supportSalesId], `${did} — bạn là sales hỗ trợ`, "BOOKING_CHANGED");
}

/**
 * Báo sales được giao request (tạo mới / chia sales / đổi sales / tạo từ Pancake / AI); đổi sales thì báo cả người cũ (`from`),
 * không gắn request vì họ không mở được nữa. Người tự giao / tự nhường thì không báo mình.
 */
export async function notifyRequestAssigned(
  q: Query,
  actor: Pick<User, "id" | "name">,
  salesId: string | null | undefined,
  r: { id: string; customerName: string; code?: string | null },
  via = "",
  from?: string | null,
) {
  const who = `${r.customerName}${r.code ? ` (${r.code})` : ""}`;
  if (salesId && salesId !== actor.id)
    await insertRow(q, "notification", { userId: salesId, actorId: actor.id, kind: "LEAD_ASSIGNED", requestId: r.id, text: `${actor.name} giao bạn request${via}: ${who}` });
  if (from && from !== actor.id && from !== salesId && (await activeUsers(q, [from])).length) {
    const [to] = salesId ? await q<{ name: string }>("SELECT name FROM app.app_user WHERE id = $1", [salesId]) : [];
    await insertRow(q, "notification", { userId: from, actorId: actor.id, kind: "LEAD_ASSIGNED", text: to ? `${actor.name} chuyển request ${who} của bạn sang ${to.name}` : `${actor.name} rút request ${who} khỏi bạn, chưa chia lại` });
  }
}

/** Tin không gắn chuyến đi (bảo mật tài khoản, tài khoản ngân hàng NCC…), bấm vào mở `link`; còn tin giống hệt chưa đọc thì không gửi lại */
export async function notifyUsers(q: Query, to: string[], actorId: string | undefined, text: string, link: string) {
  for (const uid of await activeUsers(q, [...new Set(to)].filter((x) => x && x !== actorId))) {
    if ((await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND kind = 'SYSTEM' AND text = $2 AND read_at IS NULL LIMIT 1", [uid, text])).length) continue;
    await insertRow(q, "notification", { userId: uid, actorId, kind: "SYSTEM", text, link });
  }
}
/** Như notifyUsers, gửi cho mọi người đang hoạt động có vai trò trong `roles` */
export async function notifyRoles(q: Query, roles: Role[], actorId: string | undefined, text: string, link: string) {
  await notifyUsers(q, (await q<{ id: string }>("SELECT id FROM app.app_user WHERE active AND role = ANY($1)", [roles])).map((r) => r.id), actorId, text, link);
}

/**
 * Khách đang được sales khác theo mà vẫn tạo thêm request: không chặn, chỉ báo Sales Manager (chưa có ai vai trò này thì Quản lý) để phân xử.
 * `openTrips`: chuyến còn chạy của khách, trừ chuyến vừa tạo.
 */
export async function notifySharedCustomer(
  q: Query,
  actor: Pick<User, "id" | "name">,
  salesId: string | null | undefined,
  r: { id: string; customerName: string },
  openTrips: { salesId?: string; sales?: string }[],
) {
  const others = [...new Set(openTrips.filter((t) => t.salesId && t.salesId !== salesId).map((t) => t.sales ?? "sales khác"))];
  if (!others.length) return;
  const people = await q<{ id: string; role: string }>("SELECT id, role FROM app.app_user WHERE active AND role IN ('SALES_MANAGER', 'MANAGER')");
  const managers = people.some((u) => u.role === "SALES_MANAGER") ? people.filter((u) => u.role === "SALES_MANAGER") : people;
  for (const u of managers) {
    if (u.id === actor.id) continue;
    await insertRow(q, "notification", { userId: u.id, actorId: actor.id, kind: "LEAD_ASSIGNED", requestId: r.id, text: `${actor.name} tạo request cho khách đang do ${others.join(", ")} theo: ${r.customerName}` });
  }
}
