import { RETURN_COOKIE, safeReturn } from "@/lib/auth/return-to";
import { NextResponse, type NextRequest } from "next/server";
import { googleConfig, OAUTH_COOKIE } from "@/lib/auth/google";
import { createSession } from "@/lib/auth/session";
import { audit } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";

export const dynamic = "force-dynamic";

/** Google gọi lại: kiểm tra state, đổi code lấy token, lấy email đã xác minh, tạo phiên nếu email có trong hệ thống */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const fail = (code: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${code}`, origin));
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  };
  const cfg = googleConfig();
  if (!cfg) return fail("google_not_configured");

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return fail("google_cancelled");
  const [state, verifier] = (req.cookies.get(OAUTH_COOKIE)?.value ?? "").split(".");
  if (!state || !verifier || params.get("state") !== state) return fail("google_state");
  const code = params.get("code");
  if (!code) return fail("google_state");

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: `${origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  if (!tokenRes.ok) return fail("google_token");
  const { access_token } = (await tokenRes.json()) as { access_token?: string };
  if (!access_token) return fail("google_token");

  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${access_token}` },
  });
  if (!infoRes.ok) return fail("google_token");
  const info = (await infoRes.json()) as { email?: string; email_verified?: boolean };
  const email = info.email?.toLowerCase();
  if (!email || !info.email_verified) return fail("google_unverified");

  const [u] = await (await sql()).query<{ id: string; active: boolean; login_methods: string[] }>(
    `SELECT id, active, login_methods FROM app.app_user WHERE lower(email) = $1`,
    [email],
  );
  if (!u || !u.active || !u.login_methods.includes("google")) {
    await audit(undefined, "auth", undefined, "google_denied", { email });
    return fail("not_allowed");
  }
  await createSession(u.id, "google");
  const back = safeReturn(req.cookies.get(RETURN_COOKIE)?.value);
  const res = NextResponse.redirect(new URL(back ?? "/", origin));
  res.cookies.delete(OAUTH_COOKIE);
  res.cookies.delete(RETURN_COOKIE);
  return res;
}
