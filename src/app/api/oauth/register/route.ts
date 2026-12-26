import { CORS, OAuthError, registerClient } from "@/lib/auth/oauth";
import { hit } from "@/lib/auth/rate-limit";
import { ipBlock, requestMeta } from "@/lib/auth/session";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";

/** Đăng ký client động (RFC 7591) — Claude / ChatGPT tự gọi khi thêm connector. Chưa cấp quyền gì: người dùng còn phải bấm Cho phép. MCP tắt → từ chối */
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
  const { query } = await sql();
  const refuse = (status: number, text: string) => Response.json({ error: "access_denied", error_description: text }, { status, headers: CORS });
  if (!mcpEnabled((await db()).settings)) return refuse(403, "Kết nối AI (MCP) đang tắt");
  // Claude / ChatGPT gọi từ vài IP của họ cho mọi khách hàng nên hạn mức rộng; chỉ để chặn đăng ký hàng loạt
  if ((await hit(query, `oauth-register:${ipBlock((await requestMeta()).ip)}`, 30, 60)).over) return refuse(429, "Đăng ký quá nhiều ứng dụng, thử lại sau 1 giờ");
  try {
    const out = await registerClient(query, meta as Record<string, unknown>);
    return Response.json(out, { status: 201, headers: { ...CORS, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: CORS });
    throw e;
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
