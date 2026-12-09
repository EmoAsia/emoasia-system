import { revalidatePath } from "next/cache";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken, verifyApiToken } from "@/lib/auth/api-token";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import type { Settings } from "@/lib/domain/types";
import { mcpEnabled } from "@/lib/features";
import { createMcpServer } from "@/lib/mcp/server";
import { ToolError, type ToolCtx } from "@/lib/mcp/tools";

/**
 * MCP server cho Claude Desktop / Claude Code (docs/MCP.md): Streamable HTTP, stateless, chỉ POST.
 * Xác thực bằng token cá nhân `Authorization: Bearer emo_…` (tạo ở trang Kết nối AI). Không qua middleware đăng nhập.
 * AI đại diện người tạo token: thấy / làm đúng những gì người đó làm được trong app (rbac.ts).
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status, headers });

export async function POST(req: Request) {
  const s = await sql();
  const [setting] = await s.query<{ value: Settings }>("SELECT value FROM app.setting WHERE id = 1");
  if (!mcpEnabled(setting?.value)) return rpcError(403, "Kết nối AI (MCP) đang tắt — Quản trị bật ở Quản trị › Tính năng");

  const token = bearerToken(req.headers.get("authorization"));
  const auth = token ? await verifyApiToken(s.query, token) : null;
  if (!auth) return rpcError(401, "Token không hợp lệ, đã hết hạn hoặc đã bị thu hồi — tạo token mới trong app (Kết nối AI)", { "WWW-Authenticate": 'Bearer realm="emoasia"' });


  const baseUrl = new URL(req.url).origin;
  const ctx = async (): Promise<ToolCtx> => {
    const d = await db();
    const user = d.users.find((u) => u.id === auth.userId);
    if (!user?.active) throw new ToolError("Tài khoản đã ngưng hoạt động");
    return { user, d, today: todayISO(), baseUrl };
  };
  const log = (tool: string, args: unknown) => audit(auth.userId, "mcp", auth.tokenId, tool, { args });

  const server = createMcpServer(ctx, log, { tx: (fn) => s.tx(fn), afterWrite: () => revalidatePath("/", "layout") });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}

/** Stateless: không mở luồng SSE / không có phiên để xoá */
const notAllowed = () => rpcError(405, "Chỉ hỗ trợ POST", { Allow: "POST" });
export const GET = notAllowed;
export const DELETE = notAllowed;
