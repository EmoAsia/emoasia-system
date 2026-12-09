import { authServerMetadata, CORS } from "@/lib/auth/oauth";

/** OAuth Authorization Server Metadata (RFC 8414) cho kết nối AI — docs/MCP.md */
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return Response.json(authServerMetadata(new URL(req.url).origin), { headers: CORS });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
