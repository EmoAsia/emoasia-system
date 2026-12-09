import "server-only";
import { sql } from "../data/sql";

/** Nhân viên Pancake đã tải về + người dùng app đã ghép */
export interface PancakeStaffRow {
  id: string;
  name: string;
  disabled: boolean;
  userId?: string;
  userName?: string;
  /** Số hội thoại đang được gán cho nhân viên này */
  assigned: number;
  syncedAt?: string;
}

/** Người được gán của 1 hội thoại, đã đổi sang tên hiển thị */
export interface ChatAssignee {
  id: string;
  /** Tên người dùng app (nếu đã ghép), không thì tên trên Pancake, không thì "Nhân viên …xxxx" */
  name: string;
  userId?: string;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** Danh sách nhân viên + số hội thoại đang gán; kèm số mã người gán chưa có trong danh sách (chưa tải) */
export async function listPancakeStaff(): Promise<{ staff: PancakeStaffRow[]; unknownIds: number }> {
  try {
    const s = await sql();
    const [rows, unknown] = await Promise.all([
      s.query<Record<string, unknown>>(
        `WITH a AS (SELECT x AS id, count(*)::int AS n FROM app.chat_conversation c, jsonb_array_elements_text(COALESCE(c.assignee_ids, '[]'::jsonb)) x GROUP BY x)
         SELECT p.id, p.name, p.disabled, p.user_id, u.name AS user_name, COALESCE(a.n, 0) AS assigned, ${ts("p.synced_at")} AS synced_at
           FROM app.pancake_staff p LEFT JOIN app.app_user u ON u.id = p.user_id LEFT JOIN a ON a.id = p.id
          ORDER BY p.disabled, COALESCE(a.n, 0) DESC, p.name`,
      ),
      s.query<{ n: number }>(
        `SELECT count(DISTINCT x)::int AS n FROM app.chat_conversation c, jsonb_array_elements_text(COALESCE(c.assignee_ids, '[]'::jsonb)) x
          WHERE NOT EXISTS (SELECT 1 FROM app.pancake_staff p WHERE p.id = x)`,
      ),
    ]);
    return {
      staff: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        disabled: !!r.disabled,
        userId: (r.user_id as string) ?? undefined,
        userName: (r.user_name as string) ?? undefined,
        assigned: Number(r.assigned ?? 0),
        syncedAt: (r.synced_at as string) ?? undefined,
      })),
      unknownIds: Number(unknown[0]?.n ?? 0),
    };
  } catch {
    return { staff: [], unknownIds: 0 };
  }
}

/** Bảng tra mã nhân viên Pancake → tên hiển thị / người dùng app (rỗng nếu chưa có bảng) */
export async function pancakeStaffMap(): Promise<Map<string, { name: string; userId?: string }>> {
  try {
    const rows = await (await sql()).query<{ id: string; name: string; user_id: string | null; user_name: string | null }>(
      "SELECT p.id, p.name, p.user_id, u.name AS user_name FROM app.pancake_staff p LEFT JOIN app.app_user u ON u.id = p.user_id",
    );
    return new Map(rows.map((r) => [r.id, { name: r.user_name ?? r.name, userId: r.user_id ?? undefined }]));
  } catch {
    return new Map();
  }
}

/** assignee_ids (jsonb) → danh sách người được gán */
export function resolveAssignees(raw: unknown, map: Map<string, { name: string; userId?: string }>): ChatAssignee[] {
  const list = typeof raw === "string" ? safeJson(raw) : raw;
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(String).filter(Boolean))].map((id) => {
    const hit = map.get(id);
    return { id, name: hit?.name ?? `Nhân viên …${id.slice(-4)}`, userId: hit?.userId };
  });
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
