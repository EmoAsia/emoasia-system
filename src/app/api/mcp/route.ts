import { revalidatePath } from "next/cache";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { apiCaller } from "@/lib/auth/api-caller";
import { audit, db, dbWithCatalog } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { emailConfig } from "@/lib/email/config";
import { deliverEmail } from "@/lib/email/send";
import { todayISO } from "@/lib/domain/dates";
import { tasksEnabled } from "@/lib/features";
import { runAction } from "@/lib/mcp/actions";
import { createMcpServer } from "@/lib/mcp/server";
import { citiesData } from "@/lib/data/cities";
import { tourDetail, toursData } from "@/lib/data/tours";
import { countChatLeads, isMyChat, listChatLeads } from "@/lib/integrations/leads";
import { chatConversations } from "@/lib/integrations/chat";
import { openPancakeChat, searchPancakeDirectory } from "@/lib/integrations/directory";
import { ensureHistory } from "@/lib/integrations/fetch-history";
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
/** run_action fill_passports đọc vài ảnh bằng AI trong một lần gọi */
export const maxDuration = 120;

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status, headers });

export async function POST(req: Request) {
  const s = await sql();
  const baseUrl = new URL(req.url).origin;
  const caller = await apiCaller(s.query, req);
  if (!caller.ok) {
    // OAuth (RFC 9728): Claude / ChatGPT đọc resource_metadata để tự mở trang đăng nhập
    return rpcError(caller.status, caller.message, caller.status === 401 ? {
      "WWW-Authenticate": `Bearer realm="emoasia", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/api/mcp"`,
    } : {});
  }
  const { auth, access, role, settings } = caller;
  const ctx = async (): Promise<ToolCtx> => {
    const d = await dbWithCatalog();
    const user = d.users.find((u) => u.id === auth.userId);
    if (!user?.active) throw new ToolError("Tài khoản đã ngưng hoạt động");
    if (user.role !== role) throw new ToolError("Vai trò của bạn vừa thay đổi — thử lại");
    return { user, d, today: todayISO(), baseUrl };
  };
  const log = (tool: string, args: unknown) => audit(auth.userId, "mcp", auth.tokenId, tool, { args });

  const server = createMcpServer(ctx, log, {
    tx: access.write ? (fn) => s.tx(fn) : undefined,
    runAction: access.write ? (c, input) => runAction(c.user.id, c.d, baseUrl, input) : undefined,
    loaders: { cities: citiesData, tours: async () => (await toursData()).tours, tour: tourDetail, tourDays: toursData },
    chat: { leads: listChatLeads, counts: countChatLeads, conversations: chatConversations, assignedTo: isMyChat, history: ensureHistory, pancake: { search: searchPancakeDirectory, open: openPancakeChat } },
    tasks: tasksEnabled(settings) ? s.query : undefined,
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
