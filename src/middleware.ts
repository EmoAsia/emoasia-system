import { NextResponse, type NextRequest } from "next/server";

export function middleware(req: NextRequest) {
  const hasSession = req.cookies.has("emo_session");
  const isLogin = req.nextUrl.pathname.startsWith("/login");
  if (!hasSession && !isLogin) return NextResponse.redirect(new URL("/login", req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next|api/health|api/auth|api/cron|api/integrations|api/mcp|api/oauth|oauth/|p/|s/|v/|g/|i/|favicon.ico|.*\\..*).*)"],
};
