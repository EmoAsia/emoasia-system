import { NextResponse } from "next/server";
import { RETURN_COOKIE, RETURN_MINUTES, safeReturn } from "@/lib/auth/return-to";

/** Trang cho phép OAuth cần đăng nhập: nhớ trang đó rồi chuyển sang /login (đăng nhập xong quay lại) */
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeReturn(url.searchParams.get("next"));
  const res = NextResponse.redirect(new URL("/login", url.origin));
  if (next) {
    res.cookies.set(RETURN_COOKIE, encodeURIComponent(next), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: RETURN_MINUTES * 60,
    });
  }
  return res;
}
