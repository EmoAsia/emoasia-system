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

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function requestMeta() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || undefined,
    userAgent: h.get("user-agent")?.slice(0, 300) ?? undefined,
  };
}

export async function createSession(userId: string, method: "password" | "google" | "demo") {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  const meta = await requestMeta();
  const s = await sql();
  await s.query(
    `INSERT INTO app.session (token_hash, user_id, method, ip, user_agent, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [sha256(token), userId, method, meta.ip ?? null, meta.userAgent ?? null, expires.toISOString()],
  );
  await s.query(`UPDATE app.app_user SET last_login_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1`, [userId]);
  await audit(userId, "auth", userId, "login", { method, ip: meta.ip });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

/** Trả về user_id của phiên hợp lệ (chưa hết hạn), hoặc null */
export async function sessionUserId(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await (await sql()).query<{ user_id: string }>(
    `SELECT user_id FROM app.session WHERE token_hash = $1 AND expires_at > now()`,
    [sha256(token)],
  );
  return rows[0]?.user_id ?? null;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await (await sql()).query(`DELETE FROM app.session WHERE token_hash = $1`, [sha256(token)]);
  jar.delete(SESSION_COOKIE);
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
