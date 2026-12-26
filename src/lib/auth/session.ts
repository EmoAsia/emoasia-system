import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { audit } from "../data/repo";
import { sql } from "../data/sql";

/**
 * Phiên đăng nhập lưu trong DB. Cookie chỉ chứa token ngẫu nhiên; DB lưu SHA-256 của token.
 * Khoá tài khoản / đăng xuất / đổi mật khẩu → xoá phiên trong DB là mất quyền ngay.
 */
export const SESSION_COOKIE = "emo_session";
const SESSION_DAYS = 14;
/** Còn dùng thì được gia hạn, nhưng quá N ngày từ lúc đăng nhập là phải đăng nhập lại */
const MAX_DAYS = 90;
/** Không mở app quá N ngày thì phải đăng nhập lại */
const IDLE_DAYS = 7;
/** Ghi last_seen_at tối đa 1 lần / N phút (tránh ghi DB mỗi lần mở trang) */
const TOUCH_MINUTES = 10;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function requestMeta() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || undefined,
    userAgent: h.get("user-agent")?.slice(0, 300) ?? undefined,
  };
}

/** Một nơi truy cập: IPv4 nguyên, IPv6 lấy khối /64 (một máy tự đổi địa chỉ trong khối này) */
export const ipBlock = (ip: string | undefined) => (!ip ? "-" : ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip).slice(0, 60);

export async function createSession(userId: string, method: "password" | "google" | "demo") {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  const meta = await requestMeta();
  const s = await sql();
  await s.query(
    `INSERT INTO app.session (token_hash, user_id, method, ip, user_agent, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [sha256(token), userId, method, meta.ip ?? null, meta.userAgent ?? null, expires.toISOString()],
  );
  await s.query(`UPDATE app.app_user SET last_login_at = now() WHERE id = $1`, [userId]);
  await audit(userId, "auth", userId, "login", { method, ip: meta.ip });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, cookieOpts(expires));
  jar.delete(ADMIN_COOKIE); // còn sót từ lần đăng nhập thay trước trên trình duyệt này
}

export interface SessionInfo {
  userId: string;
  /** Quản trị đang "đăng nhập thay" (phiên do quản trị tạo) */
  impersonatorId?: string;
  expiresAt: string;
}

/**
 * Phiên hợp lệ (chưa hết hạn). Phiên đăng nhập thay chỉ hợp lệ khi quản trị vẫn đang hoạt động, vẫn là Quản trị
 * và phiên gốc của quản trị (cookie riêng) vẫn còn.
 */
export async function sessionInfo(): Promise<SessionInfo | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { query } = await sql();
  const rows = await query<{ id: string; stale: boolean; user_id: string; impersonator_id: string | null; expires_at: string; admin_ok: boolean | null }>(
    `SELECT s.id, s.last_seen_at < now() - make_interval(mins => ${TOUCH_MINUTES}) AS stale, s.user_id, s.impersonator_id, to_char(s.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS expires_at,
            (a.active AND a.role = 'ADMIN') AS admin_ok
       FROM app.session s LEFT JOIN app.app_user a ON a.id = s.impersonator_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(days => ${IDLE_DAYS})`,
    [sha256(token)],
  );
  const r = rows[0];
  if (!r) return null;
  if (r.stale) await query("UPDATE app.session SET last_seen_at = now() WHERE id = $1", [r.id]);
  if (r.impersonator_id) {
    const adminToken = jar.get(ADMIN_COOKIE)?.value;
    if (!r.admin_ok || !adminToken) return null;
    const [own] = await query<{ user_id: string }>(
      `SELECT user_id FROM app.session WHERE token_hash = $1 AND expires_at > now() AND impersonator_id IS NULL`,
      [sha256(adminToken)],
    );
    if (own?.user_id !== r.impersonator_id) return null;
  }
  return { userId: r.user_id, impersonatorId: r.impersonator_id ?? undefined, expiresAt: r.expires_at };
}

/**
 * Đang dùng app mà phiên còn dưới 7 ngày thì gia hạn tiếp, không để người mở app hằng ngày bị đăng xuất giữa buổi.
 * Tối đa MAX_DAYS từ lúc đăng nhập; không áp cho phiên đăng nhập thay. Chỉ gọi trong route handler / action (ghi cookie).
 */
export async function renewSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return;
  const [r] = await (await sql()).query<{ expires_at: Date | string }>(
    `UPDATE app.session SET expires_at = LEAST(now() + make_interval(days => ${SESSION_DAYS}), created_at + make_interval(days => ${MAX_DAYS}))
      WHERE token_hash = $1 AND impersonator_id IS NULL AND expires_at > now() AND expires_at < now() + interval '7 days'
        AND created_at + make_interval(days => ${MAX_DAYS}) > expires_at + interval '1 hour'
      RETURNING expires_at`,
    [sha256(token)],
  );
  if (r) jar.set(SESSION_COOKIE, token, cookieOpts(new Date(r.expires_at)));
}

/** Trả về user_id của phiên hợp lệ (chưa hết hạn), hoặc null */
export async function sessionUserId(): Promise<string | null> {
  return (await sessionInfo())?.userId ?? null;
}

// ---------------- Đăng nhập thay ----------------

/** Cookie giữ phiên gốc của quản trị trong lúc đăng nhập thay */
export const ADMIN_COOKIE = "emo_session_admin";
export const IMPERSONATE_MINUTES = 60;

const cookieOpts = (expires: Date) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", expires });

/** Tạo phiên của người dùng do quản trị mở; phiên gốc của quản trị được cất sang cookie riêng để quay lại */
export async function startImpersonationSession(adminId: string, userId: string) {
  const jar = await cookies();
  const adminToken = jar.get(SESSION_COOKIE)?.value;
  if (!adminToken) throw new Error("Không có phiên quản trị");
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + IMPERSONATE_MINUTES * 60_000);
  const meta = await requestMeta();
  await (await sql()).query(
    `INSERT INTO app.session (token_hash, user_id, method, ip, user_agent, expires_at, impersonator_id) VALUES ($1, $2, 'impersonate', $3, $4, $5, $6)`,
    [sha256(token), userId, meta.ip ?? null, meta.userAgent ?? null, expires.toISOString(), adminId],
  );
  // Cookie quản trị sống bằng phiên đăng nhập thay; phiên gốc của quản trị trong DB không đổi
  jar.set(ADMIN_COOKIE, adminToken, cookieOpts(expires));
  jar.set(SESSION_COOKIE, token, cookieOpts(expires));
}

/** Kết thúc đăng nhập thay: xoá phiên người dùng, trả lại phiên quản trị. Trả về false nếu không còn phiên quản trị. */
export async function endImpersonationSession(): Promise<boolean> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const adminToken = jar.get(ADMIN_COOKIE)?.value;
  if (token) await (await sql()).query(`DELETE FROM app.session WHERE token_hash = $1 AND impersonator_id IS NOT NULL`, [sha256(token)]);
  jar.delete(ADMIN_COOKIE);
  if (!adminToken) {
    jar.delete(SESSION_COOKIE);
    return false;
  }
  const [own] = await (await sql()).query<{ expires_at: Date | string }>(
    `SELECT expires_at FROM app.session WHERE token_hash = $1 AND expires_at > now() AND impersonator_id IS NULL`,
    [sha256(adminToken)],
  );
  if (!own) {
    jar.delete(SESSION_COOKIE);
    return false;
  }
  jar.set(SESSION_COOKIE, adminToken, cookieOpts(new Date(own.expires_at)));
  return true;
}

export async function destroySession() {
  const jar = await cookies();
  // Gồm cả phiên quản trị đang cất (đăng nhập thay)
  const tokens = [SESSION_COOKIE, ADMIN_COOKIE].flatMap((k) => jar.get(k)?.value ?? []);
  if (tokens.length) await (await sql()).query(`DELETE FROM app.session WHERE token_hash = ANY($1::text[])`, [tokens.map(sha256)]);
  jar.delete(SESSION_COOKIE);
  jar.delete(ADMIN_COOKIE);
}

/** Thu hồi mọi phiên của 1 người (khi khoá, đặt lại mật khẩu…) — trừ phiên hiện tại nếu keepCurrent */
export async function revokeUserSessions(userId: string, keepCurrent = false) {
  const s = await sql();
  if (keepCurrent) {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    await s.query(`DELETE FROM app.session WHERE user_id = $1 AND token_hash <> $2`, [userId, token ? sha256(token) : ""]);
  } else {
    await s.query(`DELETE FROM app.session WHERE user_id = $1`, [userId]);
  }
}

export interface DeviceSession {
  id: string;
  method: string;
  ip?: string;
  userAgent?: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** Thiết bị đang đăng nhập của 1 người, mới dùng trước (không gồm phiên Quản trị đăng nhập thay — đã có nhật ký riêng) */
export async function listSessions(userId: string): Promise<DeviceSession[]> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  return (await sql()).query<DeviceSession>(
    `SELECT id, method, ip, user_agent AS "userAgent", ${ts("created_at")} AS "createdAt", ${ts("last_seen_at")} AS "lastSeenAt", token_hash = $2 AS current
       FROM app.session WHERE user_id = $1 AND impersonator_id IS NULL AND expires_at > now() AND last_seen_at > now() - make_interval(days => ${IDLE_DAYS})
      ORDER BY token_hash = $2 DESC, last_seen_at DESC LIMIT 50`,
    [userId, token ? sha256(token) : ""],
  );
}

/** Đăng xuất 1 thiết bị của `userId`; false nếu phiên không còn */
export async function revokeSession(id: string, userId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  return (await (await sql()).query("DELETE FROM app.session WHERE id = $1 AND user_id = $2 AND impersonator_id IS NULL RETURNING id", [id, userId])).length > 0;
}
