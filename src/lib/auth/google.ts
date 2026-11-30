import "server-only";

/** Google OAuth 2.0 / OpenID Connect (authorization code + PKCE). Cấu hình qua biến môi trường. */
export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    /** Giới hạn domain Workspace (gợi ý cho màn hình chọn tài khoản; kiểm tra thật bằng danh sách người dùng) */
    hostedDomain: process.env.GOOGLE_HOSTED_DOMAIN || undefined,
  };
}

export const googleEnabled = () => googleConfig() !== null;

export const OAUTH_COOKIE = "emo_oauth";
