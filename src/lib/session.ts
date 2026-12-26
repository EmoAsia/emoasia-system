import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SessionExpiredError } from "./auth/expired";
import { PATH_HEADER, returnPath } from "./auth/return-path";
import { sessionInfo } from "./auth/session";
import { audit, getUser } from "./data/repo";
import type { User } from "./domain/types";

/**
 * AI (MCP) chạy server action thay người dùng sở hữu token (src/lib/mcp/actions.ts): trong `actAs`, phiên = người đó,
 * không đọc cookie, không phải "đăng nhập thay". Chỉ route /api/mcp gọi.
 */
const acting = new AsyncLocalStorage<{ userId: string }>();
export const actAs = <T,>(userId: string, fn: () => Promise<T>) => acting.run({ userId }, fn);
export const actingUserId = () => acting.getStore()?.userId;

/** Người dùng của phiên hiện tại (phiên còn hạn + tài khoản đang hoạt động) */
export async function currentUser(): Promise<User | null> {
  const aid = actingUserId();
  if (aid) {
    const u = await getUser(aid);
    return u && u.active ? u : null;
  }
  const info = await sessionInfo();
  const u = await getUser(info?.userId);
  return u && u.active ? u : null;
}

/** Đang "đăng nhập thay": quản trị thật + giờ hết hạn (null nếu không) */
export const impersonation = cache(async (): Promise<{ admin: User; expiresAt: string } | null> => {
  if (actingUserId()) return null;
  const info = await sessionInfo();
  if (!info?.impersonatorId) return null;
  const admin = await getUser(info.impersonatorId);
  return admin ? { admin, expiresAt: info.expiresAt } : null;
});

/** Ghi 1 lần / request (layout, trang và action cùng gọi requireUser) */
const logImpersonatedAction = cache(async (adminId: string, userId: string, actionId: string, path: string) => {
  await audit(adminId, "impersonation", userId, "action", { actionId, path: path || undefined });
});

/** Chặn thao tác nhạy cảm (mật khẩu, người dùng, cài đặt) khi đang đăng nhập thay */
export async function forbidWhileImpersonating(): Promise<string | null> {
  return (await impersonation()) ? "Không làm được khi đang đăng nhập thay người dùng" : null;
}

/** Bắt buộc đăng nhập; tài khoản dùng mật khẩu tạm bị chuyển sang trang đổi mật khẩu */
export async function requireUser(opts: { allowMustChange?: boolean } = {}): Promise<User> {
  const u = await currentUser();
  if (!u) {
    if (actingUserId()) redirect("/login");
    const h = await headers();
    if (h.get("next-action")) throw new SessionExpiredError();
    // Cookie còn mà phiên đã hết hạn / bị thu hồi: đăng nhập xong quay lại đúng trang này
    const path = returnPath(h.get(PATH_HEADER));
    redirect(path && path !== "/" ? `/api/oauth/login?next=${encodeURIComponent(path)}` : "/login");
  }
  const imp = await impersonation();
  if (imp) {
    // Mọi lần gọi server action trong lúc đăng nhập thay đều ghi nhật ký kèm quản trị thật
    const h = await headers();
    const action = h.get("next-action");
    if (action) await logImpersonatedAction(imp.admin.id, u.id, action, h.get("referer") ?? "");
    return u;
  }
  if (u.mustChangePassword && !opts.allowMustChange) redirect("/change-password");
  return u;
}
