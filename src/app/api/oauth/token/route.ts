import { CORS, exchangeCode, OAuthError, refreshTokens } from "@/lib/auth/oauth";
import { audit } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { notifyUsers } from "@/lib/data/trip-notify";

/** Token endpoint (OAuth 2.1): đổi mã (PKCE) lấy token, làm mới token — docs/MCP.md */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { ...CORS, "Cache-Control": "no-store", Pragma: "no-cache" };

/** client_secret_basic: Authorization: Basic base64(id:secret) */
function basicAuth(h: string | null): { id?: string; secret?: string } {
  const m = /^Basic\s+(\S+)$/i.exec(h ?? "");
  if (!m) return {};
  const raw = Buffer.from(m[1], "base64").toString("utf8");
  const i = raw.indexOf(":");
  try {
    return i < 0 ? {} : { id: decodeURIComponent(raw.slice(0, i)), secret: decodeURIComponent(raw.slice(i + 1)) };
  } catch {
    return { id: "" }; // mã hoá hỏng → invalid_client
  }
}

export async function POST(req: Request) {
  let p: URLSearchParams;
  try {
    const type = req.headers.get("content-type") ?? "";
    p = type.includes("application/json")
      ? new URLSearchParams(Object.entries((await req.json()) as Record<string, string>).map(([k, v]) => [k, String(v)]))
      : new URLSearchParams(await req.text());
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400, headers: NO_STORE });
  }
  const basic = basicAuth(req.headers.get("authorization"));
  const clientId = basic.id ?? p.get("client_id") ?? undefined;
  const clientSecret = basic.secret ?? p.get("client_secret") ?? undefined;
  const q = (await sql()).query;
  try {
    const grant = p.get("grant_type");
    if (grant === "authorization_code") {
      const r = await exchangeCode(q, {
        code: p.get("code") ?? undefined, clientId, clientSecret, redirectUri: p.get("redirect_uri") ?? undefined, codeVerifier: p.get("code_verifier") ?? undefined,
      });
      await audit(r.userId, "mcp", r.tokenId, "oauth_connect", { clientId, client: r.app });
      await notifyUsers(q, [r.userId], undefined, `${r.app} vừa kết nối vào tài khoản của bạn. Không phải bạn thì thu hồi ở Kết nối AI`, "/ai-connect");
      return Response.json(r.tokens, { headers: NO_STORE });
    }
    if (grant === "refresh_token") {
      return Response.json(await refreshTokens(q, { refreshToken: p.get("refresh_token") ?? undefined, clientId, clientSecret }), { headers: NO_STORE });
    }
    throw new OAuthError("unsupported_grant_type", "Chỉ hỗ trợ authorization_code, refresh_token");
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: NO_STORE });
    throw e;
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
