import "server-only";
import { isLeaveApprover, leaveScope } from "../hr/access";
import { pendingLeaveCount } from "../hr/repo";
import type { User } from "../domain/types";
import { chatTabCounts, hasChatChannels } from "../integrations/leads";
import { can, canUseTasks, chatLeadScope } from "../rbac";
import { listNotifications, notificationHref, unreadCount } from "./notifications";
import { todayISO } from "../domain/dates";
import { tasksEnabled } from "../features";
import { db, getUser } from "./repo";
import { sql } from "./sql";
import { dueTaskCount } from "./work-tasks";

/** Số trên chuông và menu. Layout tính lúc tải trang, /api/pulse tính lại đều đặn (`components/live.tsx`) */
export interface ShellCounts {
  unread: number;
  /** Tin chưa đọc mới nhất — báo ngay khi vừa tới */
  latest?: { at: string; text: string; href?: string };
  /** Theo địa chỉ mục menu; không có khoá = không áp dụng (chưa nối Pancake, không có quyền) */
  badges: Record<string, number>;
}

/** Bản app đang chạy: khác với bản lúc tải trang = vừa cập nhật */
export const appBuild = () => process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "local";

/** Số chờ xử lý ở Thu chi: tiền về chờ xác nhận + đề nghị thanh toán chờ lập lệnh / chờ chi */
async function cashBadge(): Promise<number> {
  const [r] = await (await sql()).query<{ n: number }>(
    `SELECT (SELECT count(*) FROM app.fin_txn WHERE needs_confirm AND voided_at IS NULL)
          + (SELECT count(*) FROM app.payment_request WHERE status IN ('PENDING', 'ORDERED')) AS n`,
  );
  return Number(r?.n ?? 0);
}

export async function shellCounts(user: User): Promise<ShellCounts> {
  const scope = chatLeadScope(user);
  const [unread, [n], chat, cash, leave, tasks] = await Promise.all([
    unreadCount(user.id),
    listNotifications(user.id, { unreadOnly: true, limit: 1 }),
    scope ? hasChatChannels().then((has) => (has ? chatTabCounts({ assignedTo: scope === "MINE" ? user.id : undefined }).then((n) => n.WAIT) : undefined)) : undefined,
    can(user, "finance.manage") ? cashBadge() : undefined,
    isLeaveApprover(user) ? pendingLeaveCount(user.id, leaveScope(user)) : undefined,
    canUseTasks(user) && tasksEnabled((await db()).settings) ? dueTaskCount((await sql()).query, user, todayISO()) : undefined,
  ]);
  const badges = Object.fromEntries(([["/leads", chat], ["/cash", cash], ["/hr/leaves", leave], ["/tasks", tasks]] as const).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])));
  return {
    unread,
    latest: n && { at: n.createdAt, text: n.text ?? (n.kind === "MENTION" ? `${(await getUser(n.actorId))?.name ?? "Có người"} nhắc bạn` : "Thông báo mới"), href: notificationHref(n) },
    badges,
  };
}

/**
 * Phiên bản của thứ đang mở, để trang chỉ tải lại khi có thay đổi: "leads" = hội thoại Pancake; "tasks" = Công việc;
 * "trip:<id>[,<id>]" = ghi chú nội bộ + nhật ký của request / booking.
 */
export async function watchVersion(key: string): Promise<string | undefined> {
  const { query } = await sql();
  if (key === "leads") {
    // Không đếm chat cũ đang tải hàng loạt: trang đang mở khỏi tải lại liên tục
    const [r] = await query<{ v: string }>("SELECT md5(count(*) FILTER (WHERE ignored_reason IS DISTINCT FROM 'OLD') || coalesce(max(updated_at)::text, '')) AS v FROM app.chat_conversation");
    return r?.v;
  }
  if (key === "tasks") {
    if (!tasksEnabled((await db()).settings)) return undefined;
    const [r] = await query<{ v: string }>("SELECT md5(count(*) || coalesce(max(updated_at)::text, '')) AS v FROM app.work_task");
    return r?.v;
  }
  const ids = key.startsWith("trip:") ? key.slice(5).split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 2) : [];
  if (!ids.length) return undefined;
  const [r] = await query<{ v: string }>(
    `SELECT md5(concat_ws('|', (SELECT count(*) FROM app.internal_note WHERE request_id = ANY($1::uuid[]) OR booking_id = ANY($1::uuid[])),
                               (SELECT max(created_at) FROM app.audit_log WHERE entity IN ('request', 'booking') AND entity_id = ANY($1::uuid[])))) AS v`,
    [ids],
  );
  return r?.v;
}
