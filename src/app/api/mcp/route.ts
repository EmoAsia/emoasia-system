import { revalidatePath } from "next/cache";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken, verifyApiToken } from "@/lib/auth/api-token";
import { audit, db, dbWithCatalog } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { emailConfig } from "@/lib/email/config";
import { deliverEmail } from "@/lib/email/send";
import { todayISO } from "@/lib/domain/dates";
import type { Role, Settings } from "@/lib/domain/types";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor } from "@/lib/mcp/access";
import { runAction } from "@/lib/mcp/actions";
import { createMcpServer } from "@/lib/mcp/server";
import { citiesData } from "@/lib/data/cities";
import { tourDetail, toursData } from "@/lib/data/tours";
import { countChatLeads, isMyChat, listChatLeads } from "@/lib/integrations/leads";
import { chatConversations } from "@/lib/integrations/chat";
import { ToolError, type ToolCtx } from "@/lib/mcp/tools";

/**
 * MCP server cho Claude Desktop / Claude Code (docs/MCP.md): Streamable HTTP, stateless, chỉ POST.
 * Xác thực `Authorization: Bearer emo_…`: token Quản trị cấp (trang Kết nối AI) hoặc access token OAuth (connector tùy chỉnh
 * của Claude / ChatGPT — src/lib/auth/oauth.ts). Không qua middleware đăng nhập.
 * AI đại diện người dùng sở hữu token: thấy / làm đúng những gì người đó làm được trong app (rbac.ts),
 * trong giới hạn Đọc / Ghi Quản trị đặt cho vai trò (Quản trị › Tính năng, `aiAccessFor`).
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
  if (!auth) {
    // OAuth (RFC 9728): Claude / ChatGPT đọc resource_metadata để tự mở trang đăng nhập
    const meta = `${new URL(req.url).origin}/.well-known/oauth-protected-resource/api/mcp`;
    return rpcError(401, "Chưa đăng nhập, hoặc token không hợp lệ / hết hạn / đã thu hồi — kết nối lại, hoặc nhờ Quản trị cấp token mới (Kết nối AI)", {
      "WWW-Authenticate": `Bearer realm="emoasia", resource_metadata="${meta}"`,
    });
  }

  const [owner] = await s.query<{ role: Role }>("SELECT role FROM app.app_user WHERE id = $1", [auth.userId]);
  const access = aiAccessFor(setting?.value, owner.role);
  if (!access.read) return rpcError(403, "Vai trò của bạn chưa được dùng AI — liên hệ Quản trị (Quản trị › Tính năng)");

  const baseUrl = new URL(req.url).origin;
  const ctx = async (): Promise<ToolCtx> => {
    const d = await dbWithCatalog();
    const user = d.users.find((u) => u.id === auth.userId);
    if (!user?.active) throw new ToolError("Tài khoản đã ngưng hoạt động");
    if (user.role !== owner.role) throw new ToolError("Vai trò của bạn vừa thay đổi — thử lại");
    return { user, d, today: todayISO(), baseUrl };
  };
  const log = (tool: string, args: unknown) => audit(auth.userId, "mcp", auth.tokenId, tool, { args });

  const server = createMcpServer(ctx, log, {
    tx: access.write ? (fn) => s.tx(fn) : undefined,
    runAction: access.write ? (c, input) => runAction(c.user.id, c.d, baseUrl, input) : undefined,
    loaders: { cities: citiesData, tours: async () => (await toursData()).tours, tour: tourDetail },
    chat: { leads: listChatLeads, counts: countChatLeads, conversations: chatConversations, assignedTo: isMyChat },
    mail: { config: () => emailConfig(), deliver: deliverEmail },
    afterWrite: () => revalidatePath("/", "layout") });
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
