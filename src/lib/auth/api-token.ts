import { createHash, randomBytes } from "node:crypto";
import type { Query } from "../data/sql";

/**
 * Token cá nhân cho MCP server (/api/mcp) — docs/MCP.md.
 * Quản trị cấp (`issueApiToken`: dòng "chờ nhận", chưa có token) → người dùng nhận (`claimApiToken`: lúc này mới sinh token, hiện 1 lần).
 * DB chỉ lưu SHA-256; Quản trị không thấy token. Token chạy dưới quyền người dùng nhận (vai trò hiện tại, tài khoản phải còn hoạt động).
 * Hàm nhận `q` (kết nối) để test được trên Postgres nhúng.
 */
export const API_TOKEN_PREFIX = "emo_";
/** Hạn dùng mặc định (ngày, tính từ lúc nhận); tối đa 1 năm */
export const API_TOKEN_DAYS = 90;
export const API_TOKEN_MAX_DAYS = 365;
/** Token chờ nhận quá N ngày thì hết hạn */
export const API_TOKEN_CLAIM_DAYS = 30;
/** Mỗi người tối đa bao nhiêu token còn hiệu lực (kể cả chờ nhận) */
export const API_TOKEN_MAX_ACTIVE = 5;
/** Ghi last_used_at tối đa 1 lần / N phút (tránh ghi DB mỗi lần gọi tool) */
const TOUCH_MINUTES = 5;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface ApiTokenRow {
  id: string;
  userId: string;
  name: string;
  /** null = chờ nhận */
  prefix: string | null;
  scope: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdById: string | null;
  claimedAt: string | null;
  validDays: number | null;
  /** Kết nối OAuth (Claude / ChatGPT tự kết nối) — null = token Quản trị cấp */
  clientId: string | null;
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const COLS = `id, user_id AS "userId", name, prefix, scope, ${ts("created_at")} AS "createdAt", ${ts("expires_at")} AS "expiresAt",
  ${ts("last_used_at")} AS "lastUsedAt", ${ts("revoked_at")} AS "revokedAt", created_by_id AS "createdById", ${ts("claimed_at")} AS "claimedAt",
  valid_days AS "validDays", client_id AS "clientId"`;

/** Lấy token từ header `Authorization: Bearer emo_…` (null nếu sai dạng) */
export function bearerToken(header: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m && m[1].startsWith(API_TOKEN_PREFIX) && m[1].length >= 40 ? m[1] : null;
}

/** Token còn hiệu lực (chưa thu hồi, chưa hết hạn) — gồm cả token chờ nhận */
export const tokenActive = (t: Pick<ApiTokenRow, "revokedAt" | "expiresAt">, now = new Date()) => !t.revokedAt && new Date(t.expiresAt) > now;
/** Chờ người dùng nhận */
export const tokenPending = (t: Pick<ApiTokenRow, "revokedAt" | "expiresAt" | "claimedAt">, now = new Date()) => !t.claimedAt && tokenActive(t, now);

export const newToken = () => API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
export const prefixOf = (token: string) => token.slice(0, API_TOKEN_PREFIX.length + 6);
const clampDays = (days: number) => Math.min(Math.max(1, Math.round(days)), API_TOKEN_MAX_DAYS);

/** Quản trị cấp token cho `userId`: dòng chờ nhận (chưa có token), hết hạn nếu không nhận trong API_TOKEN_CLAIM_DAYS ngày */
export async function issueApiToken(q: Query, userId: string, name: string, days: number, byId: string): Promise<ApiTokenRow> {
  const [row] = await q<ApiTokenRow>(
    `INSERT INTO app.api_token (user_id, name, valid_days, created_by_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => ${API_TOKEN_CLAIM_DAYS})) RETURNING ${COLS}`,
    [userId, name.trim().slice(0, 80), clampDays(days), byId],
  );
  return row;
}

/** Người dùng nhận token được cấp: sinh token, hạn tính từ lúc nhận. Null nếu không phải của người này / đã nhận / thu hồi / quá hạn nhận */
export async function claimApiToken(q: Query, id: string, userId: string): Promise<{ token: string; row: ApiTokenRow } | null> {
  const token = newToken();
  const [row] = await q<ApiTokenRow>(
    `UPDATE app.api_token SET token_hash = $3, prefix = $4, claimed_at = now(),
            expires_at = now() + make_interval(days => COALESCE(valid_days, ${API_TOKEN_DAYS}))
      WHERE id = $1 AND user_id = $2 AND claimed_at IS NULL AND token_hash IS NULL AND revoked_at IS NULL AND expires_at > now()
      RETURNING ${COLS}`,
    [id, userId, sha256(token), prefixOf(token)],
  );
  return row ? { token, row } : null;
}

/** Tạo token dùng ngay (test / công cụ nội bộ) — giao diện dùng issue + claim */
export async function createApiToken(q: Query, userId: string, name: string, days = API_TOKEN_DAYS): Promise<{ token: string; row: ApiTokenRow }> {
  const token = newToken();
  const [row] = await q<ApiTokenRow>(
    `INSERT INTO app.api_token (user_id, name, token_hash, prefix, claimed_at, valid_days, expires_at)
     VALUES ($1, $2, $3, $4, now(), $5::int, now() + make_interval(days => $5::int)) RETURNING ${COLS}`,
    [userId, name.trim().slice(0, 80), sha256(token), prefixOf(token), clampDays(days)],
  );
  return { token, row };
}

/**
 * Tra token → người dùng (id). Null nếu không có / đã thu hồi / hết hạn / tài khoản ngưng hoạt động / còn mật khẩu tạm chưa đổi.
 * Cập nhật last_used_at (thưa).
 */
export async function verifyApiToken(q: Query, token: string): Promise<{ tokenId: string; userId: string; scope: string } | null> {
  const [t] = await q<{ id: string; userId: string; scope: string; stale: boolean }>(
    `SELECT t.id, t.user_id AS "userId", t.scope, (t.last_used_at IS NULL OR t.last_used_at < now() - make_interval(mins => ${TOUCH_MINUTES})) AS stale
       FROM app.api_token t JOIN app.app_user u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > now() AND u.active AND NOT u.must_change_password
        AND (t.access_expires_at IS NULL OR t.access_expires_at > now())`,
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

/** Số token Quản trị cấp còn hiệu lực (không tính kết nối OAuth) */
export async function countActiveTokens(q: Query, userId: string): Promise<number> {
  const [r] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.api_token WHERE user_id = $1 AND client_id IS NULL AND revoked_at IS NULL AND expires_at > now()", [userId]);
  return r?.n ?? 0;
}

/** Khoá tài khoản, đặt lại mật khẩu: thu hồi mọi token / kết nối AI (cả chờ nhận) — mở khoá lại không tự sống lại */
export async function revokeUserApiTokens(q: Query, userId: string, byId: string): Promise<void> {
  await q("UPDATE app.api_token SET revoked_at = now(), revoked_by_id = $2, refresh_hash = NULL WHERE user_id = $1 AND revoked_at IS NULL", [userId, byId]);
}

/** Thu hồi; onlyUserId: chỉ thu hồi nếu token thuộc người này. Trả về token đã thu hồi (null nếu không có / đã thu hồi) */
export async function revokeApiToken(q: Query, id: string, byId: string, onlyUserId?: string): Promise<ApiTokenRow | null> {
  const [row] = await q<ApiTokenRow>(
    `UPDATE app.api_token SET revoked_at = now(), revoked_by_id = $2, refresh_hash = NULL
      WHERE id = $1 AND revoked_at IS NULL ${onlyUserId ? "AND user_id = $3" : ""} RETURNING ${COLS}`,
    onlyUserId ? [id, byId, onlyUserId] : [id, byId],
  );
  return row ?? null;
}
