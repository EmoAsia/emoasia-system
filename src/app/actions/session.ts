"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, getUser, resetDb } from "@/lib/data/repo";
import { SESSION_COOKIE } from "@/lib/session";

/** Đăng nhập giả: chọn người dùng. Thay bằng Auth.js ở giai đoạn backend. */
export async function signInAs(userId: string) {
  const u = getUser(userId);
  if (!u || !u.active) throw new Error("Tài khoản không tồn tại hoặc đã khoá");
  (await cookies()).set(SESSION_COOKIE, u.id, { httpOnly: true, sameSite: "lax", path: "/" });
  redirect("/");
}

export type PasswordLoginState = { error?: string };

/** Mô phỏng đăng nhập email + mật khẩu (mật khẩu demo: "demo1234"). */
export async function signInWithPassword(_: PasswordLoginState, form: FormData): Promise<PasswordLoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const u = db().users.find((x) => x.email.toLowerCase() === email);
  if (!u || !u.active) return { error: "Email không có trong hệ thống hoặc đã bị khoá" };
  if (!u.loginMethods.includes("password")) return { error: "Tài khoản này chỉ đăng nhập bằng Google Workspace" };
  if (password !== "demo1234") return { error: "Sai mật khẩu" };
  (await cookies()).set(SESSION_COOKIE, u.id, { httpOnly: true, sameSite: "lax", path: "/" });
  redirect("/");
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export async function resetDemoData() {
  resetDb();
  redirect("/");
}
