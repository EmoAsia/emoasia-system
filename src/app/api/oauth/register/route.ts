import { CORS, OAuthError, registerClient } from "@/lib/auth/oauth";
import { sql } from "@/lib/data/sql";

/** Đăng ký client động (RFC 7591) — Claude / ChatGPT tự gọi khi thêm connector. Chưa cấp quyền gì: người dùng còn phải bấm Cho phép */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let meta: unknown;
  try {
    meta = await req.json();
  } catch {
    return Response.json({ error: "invalid_client_metadata", error_description: "Body phải là JSON" }, { status: 400, headers: CORS });
  }
  if (!meta || typeof meta !== "object") return Response.json({ error: "invalid_client_metadata" }, { status: 400, headers: CORS });
  try {
    const out = await registerClient((await sql()).query, meta as Record<string, unknown>);
    return Response.json(out, { status: 201, headers: { ...CORS, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: CORS });
    throw e;
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
