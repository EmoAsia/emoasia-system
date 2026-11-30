import "server-only";
import { redirect } from "next/navigation";
import { sessionUserId } from "./auth/session";
import { getUser } from "./data/repo";
import type { User } from "./domain/types";

/** Người dùng của phiên hiện tại (phiên còn hạn + tài khoản đang hoạt động) */
export async function currentUser(): Promise<User | null> {
  const id = await sessionUserId();
  const u = await getUser(id ?? undefined);
  return u && u.active ? u : null;
}

/** Bắt buộc đăng nhập; tài khoản dùng mật khẩu tạm bị chuyển sang trang đổi mật khẩu */
export async function requireUser(opts: { allowMustChange?: boolean } = {}): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (u.mustChangePassword && !opts.allowMustChange) redirect("/change-password");
  return u;
}
