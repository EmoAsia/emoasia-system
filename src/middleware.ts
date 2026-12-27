import { NextResponse, type NextRequest } from "next/server";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { PATH_HEADER, rememberReturn } from "@/lib/auth/return-path";

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname + req.nextUrl.search;
  if (!req.cookies.has("emo_session") && !req.nextUrl.pathname.startsWith("/login")) {
    // Bấm Lưu lúc đã hết phiên: form báo tại chỗ (components/use-run.ts), không chuyển trang làm mất chữ đang nhập
    if (req.headers.has("next-action")) return new NextResponse(SESSION_EXPIRED, { status: 401, headers: { "content-type": "text/plain" } });
    if (req.nextUrl.pathname === "/api/pulse") return NextResponse.json({ error: SESSION_EXPIRED }, { status: 401 });
    return rememberReturn(NextResponse.redirect(new URL("/login", req.url)), path);
  }
  // Trang nào đang mở: requireUser cần để quay lại sau khi đăng nhập (phiên hết hạn trong DB nhưng cookie còn)
  const headers = new Headers(req.headers);
  headers.set(PATH_HEADER, path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next|api/health|api/auth|api/cron|api/integrations|api/mcp|api/v1/|api/oauth|oauth/|p/|s/|v/|g/|i/|favicon.ico|.*\\..*).*)"],
};
