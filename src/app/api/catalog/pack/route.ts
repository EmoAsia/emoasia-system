import { NextResponse, type NextRequest } from "next/server";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { PACK_TYPE } from "@/lib/catalog-pack-client";
import { catalogPackGzip, catalogPackKey } from "@/lib/data/catalog-pack";
import { canViewCatalog } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Gói danh mục cho màn soạn (`src/lib/data/catalog-pack.ts`). Mã đúng bản hiện tại → trình duyệt giữ lâu dài; mã cũ → trả bản mới, không giữ.
 * Trình duyệt tự giải nén: Next gỡ header content-encoding của route */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return NextResponse.json({ error: SESSION_EXPIRED }, { status: 401 });
  if (!canViewCatalog(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const key = await catalogPackKey(), same = req.nextUrl.searchParams.get("k") === key;
  return new NextResponse(new Uint8Array(await catalogPackGzip(key)), {
    headers: { "content-type": PACK_TYPE, "cache-control": same ? "private, max-age=31536000, immutable" : "no-store" },
  });
}
