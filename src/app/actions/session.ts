"use server";

import { redirect } from "next/navigation";
import { passwordPolicyError, hashPassword, verifyPassword } from "@/lib/auth/password";
import { takeReturn } from "@/lib/auth/return-to";
import { createSession, destroySession, revokeUserSessions } from "@/lib/auth/session";
import { audit, getUser } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { forbidWhileImpersonating, impersonation, requireUser } from "@/lib/session";

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export const demoLoginEnabled = async () => process.env.DEMO_LOGIN === "1" || !process.env.DATABASE_URL;

/** Chọn nhanh vai trò — CHỈ khi bật DEMO_LOGIN=1 (hoặc chạy local không có DB thật) */
export async function signInAs(userId: string) {
  if (!(await demoLoginEnabled())) throw new Error("Đăng nhập demo đã tắt");
  const u = await getUser(userId);
  if (!u || !u.active) throw new Error("Tài khoản không tồn tại hoặc đã khoá");
  await createSession(u.id, "demo");
  redirect((await takeReturn()) ?? "/");
}

export type LoginState = { error?: string };

interface AuthRow {
  id: string;
  active: boolean;
  login_methods: string[];
  password_hash: string | null;
  failed_logins: number;
  locked_until: string | null;
  must_change_password: boolean;
}

const GENERIC = "Email hoặc mật khẩu không đúng";

export async function signInWithPassword(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Nhập email và mật khẩu" };
  const s = await sql();
  const [u] = await s.query<AuthRow>(
    `SELECT id, active, login_methods, password_hash, failed_logins, locked_until::text AS locked_until, must_change_password
     FROM app.app_user WHERE lower(email) = $1`,
    [email],
  );
  // Không tiết lộ email có tồn tại hay không
  if (!u || !u.active || !u.login_methods.includes("password") || !u.password_hash) {
    await verifyPassword(password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA"); // cân bằng thời gian
    return { error: GENERIC };
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    return { error: `Tài khoản tạm khoá do nhập sai nhiều lần. Thử lại sau ${LOCK_MINUTES} phút hoặc liên hệ quản trị.` };
  }
  if (!(await verifyPassword(password, u.password_hash))) {
    const failed = u.failed_logins + 1;
    const lock = failed >= MAX_FAILED;
    await s.query(`UPDATE app.app_user SET failed_logins = $2, locked_until = $3 WHERE id = $1`, [
      u.id,
      lock ? 0 : failed,
      lock ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null,
    ]);
    await audit(u.id, "auth", u.id, lock ? "locked" : "login_failed", { failed });
    return { error: lock ? `Sai mật khẩu ${MAX_FAILED} lần — tài khoản bị khoá ${LOCK_MINUTES} phút.` : GENERIC };
  }
  await createSession(u.id, "password");
  // Phải đổi mật khẩu trước: giữ trang cần quay lại cho bước đổi mật khẩu
  redirect(u.must_change_password ? "/change-password" : ((await takeReturn()) ?? "/"));
}

export async function signOut() {
  // Đang đăng nhập thay: "Đăng xuất" = thoát về tài khoản quản trị
  if (await impersonation()) {
    const { stopImpersonation } = await import("./impersonate");
    return stopImpersonation();
  }
  await destroySession();
  redirect("/login");
}

export type ChangePasswordState = { error?: string; fieldErrors?: Record<string, string> };

export async function changePassword(_: ChangePasswordState, form: FormData): Promise<ChangePasswordState> {
  const me = await requireUser({ allowMustChange: true });
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const s = await sql();
  const [row] = await s.query<{ password_hash: string | null }>(`SELECT password_hash FROM app.app_user WHERE id = $1`, [me.id]);
  if (!(await verifyPassword(current, row?.password_hash))) return { fieldErrors: { current: "Mật khẩu hiện tại không đúng" } };
  const policy = passwordPolicyError(next);
  if (policy) return { fieldErrors: { next: policy } };
  if (next !== confirm) return { fieldErrors: { confirm: "Nhập lại không khớp" } };
  if (next === current) return { fieldErrors: { next: "Mật khẩu mới phải khác mật khẩu cũ" } };
  await s.query(`UPDATE app.app_user SET password_hash = $2, must_change_password = false WHERE id = $1`, [me.id, await hashPassword(next)]);
  await revokeUserSessions(me.id, true);
  await audit(me.id, "auth", me.id, "password_changed");
  redirect((await takeReturn()) ?? "/");
}

/** Chỉ cho môi trường demo (DEMO_SEED=1) và tài khoản Quản trị */
export async function resetDemoData() {
  const me = await requireUser();
  if (process.env.DATABASE_URL && process.env.DEMO_SEED !== "1") throw new Error("Không cho phép reset dữ liệu ở môi trường thật");
  if (me.role !== "ADMIN") throw new Error("Chỉ Quản trị được reset dữ liệu mẫu");
  const { seedDatabase } = await import("@/lib/data/seed-db");
  await seedDatabase(await sql(), { force: true });
  await destroySession();
  redirect("/login");
}
