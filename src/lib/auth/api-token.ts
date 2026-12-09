import { createHash, randomBytes } from "node:crypto";
import type { Query } from "../data/sql";

/**
 * Token cá nhân cho MCP server (/api/mcp) — docs/MCP.md.
 * Token gốc chỉ hiện 1 lần lúc tạo; DB lưu SHA-256. Token chạy dưới quyền người tạo (vai trò hiện tại, tài khoản phải còn hoạt động).
 * Hàm nhận `q` (kết nối) để test được trên Postgres nhúng.
 */
export const API_TOKEN_PREFIX = "emo_";
/** Hạn mặc định; tối đa 1 năm */
export const API_TOKEN_DAYS = 90;
export const API_TOKEN_MAX_DAYS = 365;
/** Mỗi người tối đa bao nhiêu token còn hiệu lực */
export const API_TOKEN_MAX_ACTIVE = 5;
/** Ghi last_used_at tối đa 1 lần / N phút (tránh ghi DB mỗi lần gọi tool) */
const TOUCH_MINUTES = 5;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface ApiTokenRow {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  scope: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const COLS = `id, user_id AS "userId", name, prefix, scope, ${ts("created_at")} AS "createdAt", ${ts("expires_at")} AS "expiresAt",
  ${ts("last_used_at")} AS "lastUsedAt", ${ts("revoked_at")} AS "revokedAt"`;

/** Lấy token từ header `Authorization: Bearer emo_…` (null nếu sai dạng) */
export function bearerToken(header: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m && m[1].startsWith(API_TOKEN_PREFIX) && m[1].length >= 40 ? m[1] : null;
}

/** Token còn dùng được (chưa thu hồi, chưa hết hạn) */
export const tokenActive = (t: Pick<ApiTokenRow, "revokedAt" | "expiresAt">, now = new Date()) => !t.revokedAt && new Date(t.expiresAt) > now;

export async function createApiToken(q: Query, userId: string, name: string, days = API_TOKEN_DAYS): Promise<{ token: string; row: ApiTokenRow }> {
  const token = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const d = Math.min(Math.max(1, Math.round(days)), API_TOKEN_MAX_DAYS);
  const [row] = await q<ApiTokenRow>(
    `INSERT INTO app.api_token (user_id, name, token_hash, prefix, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(days => $5::int)) RETURNING ${COLS}`,
    [userId, name.trim().slice(0, 80), sha256(token), token.slice(0, API_TOKEN_PREFIX.length + 6), d],
  );
  return { token, row };
}

/**
 * Tra token → người dùng (id). Null nếu không có / đã thu hồi / hết hạn / tài khoản ngưng hoạt động.
 * Cập nhật last_used_at (thưa).
 */
export async function verifyApiToken(q: Query, token: string): Promise<{ tokenId: string; userId: string; scope: string } | null> {
  const [t] = await q<{ id: string; userId: string; scope: string; stale: boolean }>(
    `SELECT t.id, t.user_id AS "userId", t.scope, (t.last_used_at IS NULL OR t.last_used_at < now() - make_interval(mins => ${TOUCH_MINUTES})) AS stale
       FROM app.api_token t JOIN app.app_user u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > now() AND u.active`,
    [sha256(token)],
  );
  if (!t) return null;
  if (t.stale) await q("UPDATE app.api_token SET last_used_at = now() WHERE id = $1", [t.id]);
  return { tokenId: t.id, userId: t.userId, scope: t.scope };
}

/** Token của 1 người (userId) hoặc của mọi người (undefined — chỉ Quản trị), mới nhất trước */
export async function listApiTokens(q: Query, userId?: string): Promise<ApiTokenRow[]> {
  return userId
    ? q<ApiTokenRow>(`SELECT ${COLS} FROM app.api_token WHERE user_id = $1 ORDER BY created_at DESC`, [userId])
    : q<ApiTokenRow>(`SELECT ${COLS} FROM app.api_token ORDER BY created_at DESC LIMIT 200`);
}

export async function countActiveTokens(q: Query, userId: string): Promise<number> {
  const [r] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.api_token WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()", [userId]);
  return r?.n ?? 0;
}

/** Thu hồi; onlyUserId: chỉ thu hồi nếu token thuộc người này. Trả về token đã thu hồi (null nếu không có / đã thu hồi) */
export async function revokeApiToken(q: Query, id: string, byId: string, onlyUserId?: string): Promise<ApiTokenRow | null> {
  const [row] = await q<ApiTokenRow>(
    `UPDATE app.api_token SET revoked_at = now(), revoked_by_id = $2
      WHERE id = $1 AND revoked_at IS NULL ${onlyUserId ? "AND user_id = $3" : ""} RETURNING ${COLS}`,
    onlyUserId ? [id, byId, onlyUserId] : [id, byId],
  );
  return row ?? null;
}
