import { cookies } from "next/headers";

/**
 * Quay lại trang đang dở sau khi đăng nhập — hiện chỉ cho trang cho phép OAuth (/oauth/authorize?…),
 * để không thành chỗ chuyển hướng tuỳ ý. Lưu trong cookie ngắn hạn.
 */
export const RETURN_COOKIE = "emo_return";
export const RETURN_MINUTES = 15;

/** Đường dẫn được phép quay lại (đã giải mã) */
export const returnPath = (path: string | null | undefined): string | null =>
  path?.startsWith("/oauth/authorize?") && path.length < 4000 && !path.includes("\\") ? path : null;

/** Như returnPath, cho giá trị lưu trong cookie (mã hoá 1 lần) */
export function safeReturn(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    return returnPath(decodeURIComponent(v));
  } catch {
    return null;
  }
}

/** Lấy (và xoá) trang cần quay lại — dùng trong server action / route handler sau khi tạo phiên */
export async function takeReturn(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(RETURN_COOKIE)?.value;
  if (raw === undefined) return null;
  jar.delete(RETURN_COOKIE);
  return safeReturn(raw);
}
