import type { NextResponse } from "next/server";

/** Quay lại trang đang mở sau khi đăng nhập. Phần thuần (middleware dùng được); lấy ra ở return-to.ts */
export const RETURN_COOKIE = "emo_return";
export const RETURN_MINUTES = 15;
/** Middleware ghi đường dẫn đang mở vào header này cho server component đọc */
export const PATH_HEADER = "x-emo-path";

/** Đường dẫn được phép quay lại (đã giải mã): chỉ trang trong app, không thành chỗ chuyển hướng ra ngoài */
export function returnPath(path: string | null | undefined): string | null {
  if (!path || path.length >= 4000 || !/^\/(?!\/)[^\\\u0000-\u001f]*$/.test(path)) return null;
  return /^\/(login|change-password|api|_next)(\/|\?|$)/.test(path) ? null : path;
}

/** Như returnPath, cho giá trị lưu trong cookie (mã hoá 1 lần) */
export function safeReturn(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    return returnPath(decodeURIComponent(v));
  } catch {
    return null;
  }
}

/** Ghi trang cần quay lại vào cookie ngắn hạn của câu trả lời */
export function rememberReturn<T extends NextResponse>(res: T, path: string | null | undefined): T {
  const next = returnPath(path);
  if (next) {
    res.cookies.set(RETURN_COOKIE, encodeURIComponent(next), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: RETURN_MINUTES * 60,
    });
  }
  return res;
}
