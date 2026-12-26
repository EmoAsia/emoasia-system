import "server-only";
import { logWhere, type LogRow, type LogType } from "../domain/audit-log";
import { sql } from "./sql";

export const LOG_PAGE = 100;

/** Nhật ký việc nhạy cảm, mới nhất trước. `userId`: người làm hoặc tài khoản bị tác động. `from` / `to`: ngày giờ Việt Nam */
export async function auditLog(f: { type?: LogType; userId?: string; from?: string; to?: string; page?: number }): Promise<{ rows: LogRow[]; more: boolean }> {
  const args: unknown[] = [], where: string[] = [logWhere(f.type)];
  if (f.userId) where.push(`(a.user_id = $${args.push(f.userId)}::uuid OR (a.entity IN ('auth', 'app_user', 'impersonation') AND a.entity_id = $${args.length}::uuid))`);
  if (f.from) where.push(`a.created_at >= ($${args.push(f.from)}::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'`);
  if (f.to) where.push(`a.created_at < ($${args.push(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'`);
  const rows = await (await sql()).query<LogRow & { stoppedAt: string | null; actions: number }>(
    `SELECT a.id, to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, a.user_id AS "userId", a.entity, a.entity_id AS "entityId", a.action, a.detail,
            e.stopped_at::text AS "stoppedAt",
            (SELECT count(*)::int FROM app.audit_log x WHERE a.entity = 'impersonation' AND x.entity = 'impersonation' AND x.action = 'action' AND x.user_id = a.user_id
                AND x.entity_id = a.entity_id AND x.created_at BETWEEN a.created_at AND coalesce(e.stopped_at, a.created_at + interval '1 hour')) AS actions
       FROM (SELECT a.* FROM app.audit_log a WHERE ${where.join(" AND ")} ORDER BY a.created_at DESC, a.id LIMIT ${LOG_PAGE + 1} OFFSET ${Math.max(0, (f.page ?? 1) - 1) * LOG_PAGE}) a
       -- Đăng nhập thay: mỗi thao tác là 1 dòng riêng, gộp vào dòng bắt đầu (số thao tác tới lúc thoát, hoặc hết 1 giờ)
       LEFT JOIN LATERAL (SELECT min(x.created_at) AS stopped_at FROM app.audit_log x WHERE a.entity = 'impersonation' AND x.entity = 'impersonation' AND x.action = 'stop'
          AND x.user_id = a.user_id AND x.entity_id = a.entity_id AND x.created_at BETWEEN a.created_at AND a.created_at + interval '1 hour') e ON true
      ORDER BY a.created_at DESC, a.id`,
    args,
  );
  return {
    rows: rows.slice(0, LOG_PAGE).map(({ stoppedAt, actions, ...r }) => (r.entity === "impersonation" ? { ...r, detail: { ...r.detail, stoppedAt, actions } } : r)),
    more: rows.length > LOG_PAGE,
  };
}
