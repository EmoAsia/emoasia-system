import { NextResponse } from "next/server";
import { rememberReturn } from "@/lib/auth/return-path";

/** Cần đăng nhập (trang cho phép OAuth, hoặc phiên vừa hết hạn): nhớ trang đang mở rồi chuyển sang /login, đăng nhập xong quay lại */
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const url = new URL(req.url);
  return rememberReturn(NextResponse.redirect(new URL("/login", url.origin)), url.searchParams.get("next"));
}
