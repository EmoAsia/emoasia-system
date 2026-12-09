import { CORS, protectedResourceMetadata } from "@/lib/auth/oauth";

/** OAuth Protected Resource Metadata (RFC 9728) cho /api/mcp — docs/MCP.md */
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return Response.json(protectedResourceMetadata(new URL(req.url).origin), { headers: CORS });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
