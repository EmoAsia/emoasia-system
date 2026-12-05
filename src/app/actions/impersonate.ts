"use server";

import { redirect } from "next/navigation";
import { endImpersonationSession, IMPERSONATE_MINUTES, startImpersonationSession } from "@/lib/auth/session";
import { audit, getUser } from "@/lib/data/repo";
import { currentUser, impersonation, requireUser } from "@/lib/session";

/**
 * Quản trị "đăng nhập thay" người dùng (không cần mật khẩu). Chỉ vai trò Quản trị; không áp dụng cho Quản trị khác.
 * Phiên hết hạn sau IMPERSONATE_MINUTES phút; không báo cho người dùng; ghi nhật ký bắt đầu / thao tác / kết thúc.
 */
export async function startImpersonation(userId: string): Promise<{ error?: string }> {
  const me = await requireUser();
  if (await impersonation()) return { error: "Đang đăng nhập thay người khác — thoát trước" };
  if (me.role !== "ADMIN") return { error: "Chỉ Quản trị được đăng nhập thay" };
  const u = await getUser(userId);
  if (!u) return { error: "Không tìm thấy người dùng" };
  if (u.id === me.id) return { error: "Không đăng nhập thay chính mình" };
  if (!u.active) return { error: "Tài khoản đang ngưng hoạt động" };
  if (u.role === "ADMIN") return { error: "Không đăng nhập thay Quản trị khác" };
  await startImpersonationSession(me.id, u.id);
  await audit(me.id, "impersonation", u.id, "start", { minutes: IMPERSONATE_MINUTES, name: u.name });
  redirect("/");
}

export async function stopImpersonation() {
  const imp = await impersonation();
  // currentUser (không phải requireUser) để lần thoát không bị tính là 1 thao tác
  const user = imp ? await currentUser() : null;
  const back = await endImpersonationSession();
  if (imp && user) await audit(imp.admin.id, "impersonation", user.id, "stop", { name: user.name });
  redirect(back ? "/admin/users" : "/login");
}
