"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { passwordPolicyError, hashPassword, verifyPassword } from "@/lib/auth/password";
import { takeReturn } from "@/lib/auth/return-to";
import { createSession, destroySession, ipBlock, requestMeta, revokeSession, revokeUserSessions } from "@/lib/auth/session";
import { revokeUserApiTokens } from "@/lib/auth/api-token";
import { hit, settle } from "@/lib/auth/rate-limit";
import { audit, getUser } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { notifyRoles } from "@/lib/data/trip-notify";
import { forbidWhileImpersonating, impersonation, requireUser } from "@/lib/session";

/** Sai mật khẩu: khoá theo cặp email + nơi đăng nhập (IP), không khoá cả tài khoản — người ngoài không khoá được nhân viên */
const MAX_FAILED = 5;
/** Mỗi IP (cả văn phòng chung một IP), mọi email cộng lại */
const MAX_FAILED_IP = 40;
/** Mỗi email, mọi nơi cộng lại: chặn dò mật khẩu bằng nhiều IP. Cao hơn hẳn MAX_FAILED để vài người phá không khoá được cả tài khoản */
const MAX_FAILED_EMAIL = 60;
const LOCK_MINUTES = 15;

/** Production không bao giờ bật, kể cả khi còn sót DEMO_LOGIN */
export const demoLoginEnabled = async () => process.env.VERCEL_ENV !== "production" && (process.env.DEMO_LOGIN === "1" || !process.env.DATABASE_URL);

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
  name: string;
  active: boolean;
  login_methods: string[];
  password_hash: string | null;
  must_change_password: boolean;
}

const GENERIC = "Email hoặc mật khẩu không đúng";
const LOCKED = `Nhập sai nhiều lần — thử lại sau ${LOCK_MINUTES} phút`;

export async function signInWithPassword(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Nhập email và mật khẩu" };
  const { query } = await sql();
  const { ip } = await requestMeta();
  // Đếm trước khi so mật khẩu và đếm cả email không có thật: câu trả lời không cho biết email nào có tài khoản
  const pair = `login:${email}:${ipBlock(ip)}`, place = ip ? `login-ip:${ipBlock(ip)}` : undefined;
  const byIp = place ? await hit(query, place, MAX_FAILED_IP, LOCK_MINUTES) : undefined;
  if (byIp?.over) {
    if (byIp.hits === MAX_FAILED_IP + 1) await audit(undefined, "auth", undefined, "ip_blocked", { ip });
    return { error: LOCKED };
  }
  const tries = await hit(query, pair, MAX_FAILED, LOCK_MINUTES);
  if (tries.over) return { error: LOCKED };
  if ((await hit(query, `login-email:${email}`, MAX_FAILED_EMAIL, LOCK_MINUTES)).over) return { error: LOCKED };
  const [row] = await query<AuthRow>(
    `SELECT id, name, active, login_methods, password_hash, must_change_password
     FROM app.app_user WHERE lower(email) = $1`,
    [email],
  );
  const u = row?.active && row.login_methods.includes("password") && row.password_hash ? row : undefined;
  // Không có tài khoản vẫn băm một lần: cân bằng thời gian trả lời
  if (!(await verifyPassword(password, u?.password_hash ?? "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA")) || !u) {
    const lock = tries.hits >= MAX_FAILED;
    if (u) await audit(u.id, "auth", u.id, lock ? "locked" : "login_failed", { failed: tries.hits, ip });
    if (u && lock) await notifyRoles(query, ["ADMIN"], u.id, `${u.name} bị tạm khoá đăng nhập ${LOCK_MINUTES} phút: sai mật khẩu ${MAX_FAILED} lần${ip ? ` từ ${ip}` : ""}`, "/admin/log?type=auth");
    return { error: lock ? LOCKED : GENERIC };
  }
  await settle(query, [pair, `login-email:${email}`], place);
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
  const ai = form.get("revokeAi") === "on";
  if (ai) await revokeUserApiTokens(s.query, me.id, me.id);
  await audit(me.id, "auth", me.id, "password_changed", { revokeAi: ai });
  redirect((await takeReturn()) ?? "/");
}

/** Đăng xuất một thiết bị khác của mình, hoặc mọi thiết bị trừ thiết bị đang dùng */
export async function signOutDevice(sessionId?: string): Promise<{ error?: string; ok?: boolean }> {
  const me = await requireUser();
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  if (sessionId) {
    if (!(await revokeSession(sessionId, me.id))) return { error: "Thiết bị này đã đăng xuất — tải lại trang" };
  } else await revokeUserSessions(me.id, true);
  await audit(me.id, "auth", me.id, sessionId ? "device_signed_out" : "other_devices_signed_out");
  revalidatePath("/account");
  return { ok: true };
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
