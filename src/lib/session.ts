import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "./data/repo";
import type { User } from "./domain/types";

/**
 * Đăng nhập GIẢ cho giai đoạn frontend-first: cookie chứa id người dùng.
 * Giai đoạn backend thay bằng Auth.js (Google Workspace + email/mật khẩu).
 */
export const SESSION_COOKIE = "emo_uid";

export async function currentUser(): Promise<User | null> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  const u = await getUser(id);
  return u && u.active ? u : null;
}

export async function requireUser(): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}
