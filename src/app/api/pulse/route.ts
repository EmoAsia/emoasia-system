import { NextResponse, type NextRequest } from "next/server";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { renewSession } from "@/lib/auth/session";
import { appBuild, shellCounts, watchVersion } from "@/lib/data/shell-counts";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** App đang mở hỏi đều đặn: số trên chuông / menu, thứ đang xem có đổi không, app có bản mới không. Đang dùng thì gia hạn phiên */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return NextResponse.json({ error: SESSION_EXPIRED }, { status: 401 });
  const keys = [...new Set(req.nextUrl.searchParams.getAll("w"))].slice(0, 3);
  const [counts, versions] = await Promise.all([shellCounts(user), Promise.all(keys.map(watchVersion)), renewSession()]);
  return NextResponse.json({ build: appBuild(), counts, watch: Object.fromEntries(keys.map((k, i) => [k, versions[i]])) }, { headers: { "cache-control": "no-store" } });
}
