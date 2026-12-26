import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Query } from "../data/sql";
import { newToken, prefixOf } from "./api-token";

/**
 * OAuth 2.1 cho MCP (docs/MCP.md): Claude / ChatGPT thêm "connector tùy chỉnh" bằng địa chỉ /api/mcp →
 * tự đăng ký client (RFC 7591) → mở trang /oauth/authorize, người dùng đăng nhập app và bấm Cho phép →
 * đổi mã (PKCE S256) lấy access token (`emo_…`, sống 1 giờ) + refresh token (`emr_…`, xoay vòng mỗi lần dùng).
 * Mỗi kết nối là 1 dòng `api_token` (client_id ≠ null): hiện ở trang Kết nối AI, thu hồi được như token thường.
 * Ai được kết nối: người dùng có vai trò được AI đọc (kiểm ở trang cho phép và mỗi lần gọi /api/mcp).
 */
export const OAUTH_ACCESS_SECONDS = 3600;
/** Kết nối không dùng (không làm mới token) quá N ngày thì hết hạn; mỗi lần làm mới lại tính lại */
export const OAUTH_CONNECTION_DAYS = 90;
const CODE_MINUTES = 10;
const REFRESH_PREFIX = "emr_";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export class OAuthError extends Error {
  constructor(
    public code: "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type" | "invalid_client_metadata" | "invalid_redirect_uri",
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
  hasSecret: boolean;
}

/** Ứng dụng AI được phép nhận quyền: tên lấy theo tên miền nhận quyền, không theo tên ứng dụng tự khai (ai cũng đăng ký được) */
const KNOWN_APPS: Record<string, string> = { "claude.ai": "Claude", "claude.com": "Claude", "chatgpt.com": "ChatGPT", "chat.openai.com": "ChatGPT" };
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Nơi nhận quyền: ứng dụng đã biết, hoặc chương trình trên chính máy người dùng (Claude Code…). Không phải hai loại này → undefined */
export function redirectTarget(uri: unknown): { app: string; local: boolean } | undefined {
  if (typeof uri !== "string" || uri.length > 500) return undefined;
  try {
    const u = new URL(uri);
    if (u.hash || u.username || u.password) return undefined;
    if (u.protocol === "https:" && !u.port && Object.hasOwn(KNOWN_APPS, u.hostname)) return { app: KNOWN_APPS[u.hostname], local: false };
    return u.protocol === "http:" && LOCAL_HOSTS.includes(u.hostname) ? { app: "Ứng dụng trên máy này", local: true } : undefined;
  } catch {
    return undefined;
  }
}

/** Đăng ký client (RFC 7591). Client công khai (PKCE) mặc định; xin client_secret_post / _basic thì cấp secret (hiện 1 lần) */
export async function registerClient(q: Query, meta: Record<string, unknown>) {
  const uris = meta.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) throw new OAuthError("invalid_redirect_uri", "redirect_uris phải là danh sách 1–10 địa chỉ");
  if (!uris.every(redirectTarget)) throw new OAuthError("invalid_redirect_uri", "Chỉ nhận Claude, ChatGPT hoặc ứng dụng trên máy (http://localhost)");
  const method = meta.token_endpoint_auth_method ?? "none";
  if (method !== "none" && method !== "client_secret_post" && method !== "client_secret_basic") {
    throw new OAuthError("invalid_client_metadata", "token_endpoint_auth_method không hỗ trợ");
  }
  const grants = meta.grant_types;
  if (grants !== undefined && (!Array.isArray(grants) || grants.some((g) => g !== "authorization_code" && g !== "refresh_token"))) {
    throw new OAuthError("invalid_client_metadata", "grant_types chỉ hỗ trợ authorization_code, refresh_token");
  }
  const name = (typeof meta.client_name === "string" && meta.client_name.trim() ? meta.client_name.trim() : "Ứng dụng AI").slice(0, 80);
  const id = "emc_" + randomBytes(16).toString("base64url");
  const secret = method === "none" ? undefined : "ems_" + randomBytes(32).toString("base64url");
  await q("INSERT INTO app.oauth_client (id, name, redirect_uris, secret_hash) VALUES ($1, $2, $3, $4)", [
    id, name, JSON.stringify(uris), secret ? sha256(secret) : null,
  ]);
  return {
    client_id: id,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris as string[],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: method,
  };
}

/** Cron hằng ngày: xoá mã cho phép đã hết hạn, ứng dụng 30 ngày không có kết nối nào hoạt động */
export async function cleanupOAuth(q: Query) {
  await q("DELETE FROM app.oauth_code WHERE expires_at < now() - interval '1 day'");
  await q(`DELETE FROM app.oauth_client c WHERE c.created_at < now() - interval '30 days' AND NOT EXISTS (
    SELECT 1 FROM app.api_token t WHERE t.client_id = c.id AND ((t.revoked_at IS NULL AND t.expires_at > now()) OR coalesce(t.last_used_at, t.created_at) > now() - interval '30 days'))`);
}

export async function getClient(q: Query, id: string | null | undefined): Promise<OAuthClient | null> {
  if (!id || id.length > 100) return null;
  const [r] = await q<{ id: string; name: string; redirect_uris: string[]; secret_hash: string | null }>(
    "SELECT id, name, redirect_uris, secret_hash FROM app.oauth_client WHERE id = $1",
    [id],
  );
  return r ? { id: r.id, name: r.name, redirectUris: r.redirect_uris, hasSecret: !!r.secret_hash } : null;
}

/** Client có secret thì phải gửi đúng secret; client công khai thì thôi */
async function authenticateClient(q: Query, clientId: string | undefined, secret: string | undefined): Promise<OAuthClient> {
  const [r] = clientId
    ? await q<{ id: string; name: string; redirect_uris: string[]; secret_hash: string | null }>(
        "SELECT id, name, redirect_uris, secret_hash FROM app.oauth_client WHERE id = $1",
        [clientId],
      )
    : [];
  if (!r) throw new OAuthError("invalid_client", "client_id không đúng", 401);
  if (r.secret_hash) {
    const a = Buffer.from(sha256(secret ?? ""));
    if (!secret || !timingSafeEqual(a, Buffer.from(r.secret_hash))) throw new OAuthError("invalid_client", "client_secret không đúng", 401);
  }
  return { id: r.id, name: r.name, redirectUris: r.redirect_uris, hasSecret: !!r.secret_hash };
}

/** Người dùng bấm Cho phép → mã dùng 1 lần, sống CODE_MINUTES phút */
export async function createAuthCode(
  q: Query,
  v: { clientId: string; userId: string; redirectUri: string; codeChallenge: string; resource?: string | null },
): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await q(
    `INSERT INTO app.oauth_code (code_hash, client_id, user_id, redirect_uri, code_challenge, resource, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => ${CODE_MINUTES}))`,
    [sha256(code), v.clientId, v.userId, v.redirectUri, v.codeChallenge, v.resource ?? null],
  );
  return code;
}

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

const issue = () => ({ access: newToken(), refresh: REFRESH_PREFIX + randomBytes(32).toString("base64url") });
const respond = (t: { access: string; refresh: string }): TokenResponse => ({
  access_token: t.access, token_type: "Bearer", expires_in: OAUTH_ACCESS_SECONDS, refresh_token: t.refresh, scope: "mcp",
});

/** Đổi mã lấy token (grant authorization_code). Kết nối mới thay kết nối cũ của cùng người + cùng client */
export async function exchangeCode(
  q: Query,
  v: { code?: string; clientId?: string; clientSecret?: string; redirectUri?: string; codeVerifier?: string },
): Promise<{ tokens: TokenResponse; tokenId: string; userId: string; app: string }> {
  const client = await authenticateClient(q, v.clientId, v.clientSecret);
  if (!v.code || !v.codeVerifier) throw new OAuthError("invalid_request", "Thiếu code hoặc code_verifier");
  const [c] = await q<{ user_id: string; redirect_uri: string; code_challenge: string; client_id: string }>(
    `UPDATE app.oauth_code SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id, redirect_uri, code_challenge, client_id`,
    [sha256(v.code)],
  );
  if (!c || c.client_id !== client.id) throw new OAuthError("invalid_grant", "Mã không hợp lệ, đã dùng hoặc đã hết hạn");
  if (v.redirectUri !== undefined && v.redirectUri !== c.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri không khớp");
  if (s256(v.codeVerifier) !== c.code_challenge) throw new OAuthError("invalid_grant", "code_verifier không khớp");
  const [u] = await q<{ active: boolean }>("SELECT active FROM app.app_user WHERE id = $1", [c.user_id]);
  if (!u?.active) throw new OAuthError("invalid_grant", "Tài khoản đã ngưng hoạt động");

  await q(
    `UPDATE app.api_token SET revoked_at = now(), revoked_by_id = $1, refresh_hash = NULL
      WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
    [c.user_id, client.id],
  );
  const t = issue(), app = redirectTarget(c.redirect_uri)?.app ?? client.name;
  const [row] = await q<{ id: string }>(
    `INSERT INTO app.api_token (user_id, name, token_hash, prefix, created_by_id, claimed_at, valid_days, client_id, refresh_hash,
                                access_expires_at, expires_at)
     VALUES ($1, $2, $3, $4, $1, now(), ${OAUTH_CONNECTION_DAYS}, $5, $6,
             now() + make_interval(secs => ${OAUTH_ACCESS_SECONDS}), now() + make_interval(days => ${OAUTH_CONNECTION_DAYS}))
     RETURNING id`,
    [c.user_id, app, sha256(t.access), prefixOf(t.access), client.id, sha256(t.refresh)],
  );
  return { tokens: respond(t), tokenId: row.id, userId: c.user_id, app };
}

/** Làm mới (grant refresh_token): cấp cặp token mới, refresh token cũ hết dùng được; gia hạn kết nối */
export async function refreshTokens(q: Query, v: { refreshToken?: string; clientId?: string; clientSecret?: string }): Promise<TokenResponse> {
  const client = await authenticateClient(q, v.clientId, v.clientSecret);
  if (!v.refreshToken?.startsWith(REFRESH_PREFIX)) throw new OAuthError("invalid_grant", "refresh_token không hợp lệ");
  const t = issue();
  const [row] = await q<{ id: string }>(
    `UPDATE app.api_token t SET token_hash = $3, prefix = $4, refresh_hash = $5,
            access_expires_at = now() + make_interval(secs => ${OAUTH_ACCESS_SECONDS}),
            expires_at = now() + make_interval(days => ${OAUTH_CONNECTION_DAYS})
       FROM app.app_user u
      WHERE u.id = t.user_id AND u.active AND t.refresh_hash = $1 AND t.client_id = $2 AND t.revoked_at IS NULL AND t.expires_at > now()
      RETURNING t.id`,
    [sha256(v.refreshToken), client.id, sha256(t.access), prefixOf(t.access), sha256(t.refresh)],
  );
  if (!row) throw new OAuthError("invalid_grant", "refresh_token không hợp lệ, đã dùng, đã thu hồi hoặc hết hạn");
  return respond(t);
}

/** Địa chỉ resource (MCP) mà token dùng được */
export const mcpResource = (origin: string) => `${origin}/api/mcp`;

/** RFC 8414 — Claude / ChatGPT đọc để biết đăng nhập ở đâu */
export const authServerMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/api/oauth/token`,
  registration_endpoint: `${origin}/api/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  scopes_supported: ["mcp"],
});

/** RFC 9728 — /api/mcp trả 401 kèm địa chỉ trang này */
export const protectedResourceMetadata = (origin: string) => ({
  resource: mcpResource(origin),
  authorization_servers: [origin],
  scopes_supported: ["mcp"],
  bearer_methods_supported: ["header"],
  resource_name: "EmoAsia",
});

/** resource gửi kèm (RFC 8707) phải là /api/mcp của app này (bỏ qua dấu / cuối); không gửi thì thôi */
export const validResource = (resource: string | null | undefined, origin: string) =>
  !resource || resource.replace(/\/+$/, "") === mcpResource(origin) || resource.replace(/\/+$/, "") === origin;

export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version" };

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

/** Chuyển về client kèm lỗi (RFC 6749 §4.1.2.1) */
export function redirectWith(redirectUri: string, params: Record<string, string | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Kiểm tra yêu cầu cho phép. `fatal`: không tin được redirect_uri → báo lỗi tại trang, không chuyển đi.
 * `redirect`: lỗi báo về client qua redirect_uri. `ok`: hiện trang cho phép.
 */
export async function checkAuthorize(
  q: Query,
  p: AuthorizeParams,
  origin: string,
): Promise<
  | { kind: "fatal"; message: string }
  | { kind: "redirect"; url: string }
  | { kind: "ok"; client: OAuthClient; app: string; local: boolean; redirectUri: string; codeChallenge: string; state?: string; resource?: string }
> {
  const client = await getClient(q, p.client_id);
  if (!client) return { kind: "fatal", message: "Ứng dụng chưa đăng ký (client_id không đúng). Thêm lại connector trong Claude / ChatGPT." };
  const redirectUri = p.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) return { kind: "fatal", message: "Địa chỉ chuyển về (redirect_uri) không khớp ứng dụng đã đăng ký." };
  // Kiểm lại cả ứng dụng đăng ký từ trước khi có danh sách này
  const target = redirectTarget(redirectUri);
  if (!target) return { kind: "fatal", message: "Ứng dụng này không nằm trong danh sách được kết nối (Claude, ChatGPT). Không tiếp tục, báo Quản trị nếu bạn không tự mở trang này." };
  const fail = (error: string, description: string) => ({ kind: "redirect" as const, url: redirectWith(redirectUri, { error, error_description: description, state: p.state }) });
  if (p.response_type !== "code") return fail("unsupported_response_type", "Chỉ hỗ trợ response_type=code");
  if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) {
    return fail("invalid_request", "Cần PKCE (code_challenge_method=S256)");
  }
  if (!validResource(p.resource, origin)) return fail("invalid_target", "resource không phải MCP của EmoAsia");
  return { kind: "ok", client, ...target, redirectUri, codeChallenge: p.code_challenge, state: p.state, resource: p.resource };
}
