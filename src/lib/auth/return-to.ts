import { cookies } from "next/headers";

/**
 * Quay lại trang đang dở sau khi đăng nhập — hiện chỉ cho trang cho phép OAuth (/oauth/authorize?…),
 * để không thành chỗ chuyển hướng tuỳ ý. Lưu trong cookie ngắn hạn.
 */
export const RETURN_COOKIE = "emo_return";
export const RETURN_MINUTES = 15;

export function safeReturn(v: string | null | undefined): string | null {
  if (!v) return null;
  let path: string;
  try {
    path = decodeURIComponent(v);
  } catch {
    return null;
  }
  return path.startsWith("/oauth/authorize?") && path.length < 4000 && !path.includes("\\") ? path : null;
}

/** Lấy (và xoá) trang cần quay lại — dùng trong server action / route handler sau khi tạo phiên */
export async function takeReturn(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(RETURN_COOKIE)?.value;
  if (raw === undefined) return null;
  jar.delete(RETURN_COOKIE);
  return safeReturn(raw);
}
