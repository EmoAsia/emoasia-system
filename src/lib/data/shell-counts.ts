import "server-only";
import { hrData } from "../hr/repo";
import { canApproveLeave, isLeaveApprover } from "../hr/access";
import type { User } from "../domain/types";
import { countNewChatLeads, hasChatChannels } from "../integrations/leads";
import { can, chatLeadScope } from "../rbac";
import { listNotifications, notificationHref, unreadCount } from "./notifications";
import { getUser } from "./repo";
import { sql } from "./sql";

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

async function leaveBadge(user: User): Promise<number> {
  const { employees, leaves } = await hrData();
  return leaves.filter((l) => {
    const e = l.status === "PENDING" && employees.find((x) => x.id === l.employeeId);
    return e && canApproveLeave(user, e);
  }).length;
}

export async function shellCounts(user: User): Promise<ShellCounts> {
  const scope = chatLeadScope(user);
  const [unread, [n], chat, cash, leave] = await Promise.all([
    unreadCount(user.id),
    listNotifications(user.id, { unreadOnly: true, limit: 1 }),
    scope ? hasChatChannels().then((has) => (has ? countNewChatLeads(scope === "MINE" ? user.id : undefined) : undefined)) : undefined,
    can(user, "finance.manage") ? cashBadge() : undefined,
    isLeaveApprover(user) ? leaveBadge(user) : undefined,
  ]);
  const badges = Object.fromEntries(([["/leads", chat], ["/cash", cash], ["/hr/leaves", leave]] as const).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])));
  return {
    unread,
    latest: n && { at: n.createdAt, text: n.text ?? (n.kind === "MENTION" ? `${(await getUser(n.actorId))?.name ?? "Có người"} nhắc bạn` : "Thông báo mới"), href: notificationHref(n) },
    badges,
  };
}

/**
 * Phiên bản của thứ đang mở, để trang chỉ tải lại khi có thay đổi: "leads" = hội thoại Pancake;
 * "trip:<id>[,<id>]" = ghi chú nội bộ + nhật ký của request / booking.
 */
export async function watchVersion(key: string): Promise<string | undefined> {
  const { query } = await sql();
  if (key === "leads") {
    const [r] = await query<{ v: string }>("SELECT md5(count(*) || coalesce(max(updated_at)::text, '')) AS v FROM app.chat_conversation");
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
