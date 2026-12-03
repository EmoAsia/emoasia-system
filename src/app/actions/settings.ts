"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getUser } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { ROLES, TEAMS } from "@/lib/domain/types";
import { can } from "@/lib/rbac";
import { generateTempPassword, hashPassword } from "@/lib/auth/password";
import { revokeUserSessions } from "@/lib/auth/session";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const pct = z.coerce.number().min(0).max(100);

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

const UserSchema = z
  .object({
    name: z.string().trim().min(2, "Nhập tên"),
    email: z.string().trim().toLowerCase().email("Email không hợp lệ"),
    role: z.enum(ROLES),
    salesCode: opt,
    codeTag: opt,
    whatsapp: opt,
    rateSolo: pct,
    ratePairMain: pct,
    ratePairSub: pct,
    kpiTarget: z.coerce.number().min(0),
    google: z.string().optional(),
    password: z.string().optional(),
    active: z.string().optional(),
  })
  .refine((v) => v.google || v.password, { message: "Chọn ít nhất 1 cách đăng nhập", path: ["google"] });

export async function saveUser(userId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!can(me, "settings.manage")) return { error: "Chỉ Quản trị / Quản lý được sửa người dùng" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const parsed = UserSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = await db();
  if (d.users.some((u) => u.email.toLowerCase() === v.email && u.id !== userId)) return { fieldErrors: { email: "Email đã tồn tại" } };
  const data = {
    name: v.name,
    email: v.email,
    role: v.role,
    salesCode: v.salesCode,
    codeTag: v.codeTag,
    whatsapp: v.whatsapp,
    rateSolo: v.rateSolo / 100,
    ratePairMain: v.ratePairMain / 100,
    ratePairSub: v.ratePairSub / 100,
    kpiTarget: v.kpiTarget,
    loginMethods: [v.google ? "google" : null, v.password ? "password" : null].filter(Boolean) as ("google" | "password")[],
    teams: TEAMS.filter((t) => form.get(`team_${t}`)),
    active: !!v.active,
  };
  if (userId) {
    const u = await getUser(userId);
    if (!u) return { error: "Không tìm thấy" };
    if (u.id === me.id && !data.active) return { error: "Không thể tự khoá tài khoản của mình" };
    await updateRow((await sql()).query, "app_user", u.id, nullify(data, ["salesCode", "codeTag", "whatsapp"]));
    await audit(me.id, "app_user", u.id, "update", { role: data.role, teams: data.teams, active: data.active, loginMethods: data.loginMethods });
    if (!data.active) await revokeUserSessions(u.id); // khoá → mất quyền ngay
  } else {
    const id = await insertRow((await sql()).query, "app_user", data);
    await audit(me.id, "app_user", id, "create", { email: data.email, role: data.role });
  }
  revalidatePath("/settings");
  return { ok: true };
}

const SettingsSchema = z.object({
  usdRate: z.coerce.number().positive(),
  highMarginThreshold: pct,
  minMarginB2C: pct,
  minMarginGroup10: pct,
  minMarginGroup20: pct,
  requestSources: z.string(),
  paymentMethods: z.string(),
  depositPercent: z.coerce.number().min(0).max(100).optional(),
  quoteValidDays: z.coerce.number().int().min(1).max(365).optional(),
  companyWhatsapp: z.string().trim().max(50).optional(),
  companyEmail: z.string().trim().max(200).optional(),
  companyWebsite: z.string().trim().max(200).optional(),
  companyName: z.string().trim().max(100).optional(),
  companyAddress: z.string().trim().max(200).optional(),
  companyBranch: z.string().trim().max(200).optional(),
  companyPhone: z.string().trim().max(50).optional(),
  invoicePaymentInfo: z.string().trim().max(2000).optional(),
  featureQuotes: z.string().optional(),
  featureSettlement: z.string().optional(),
  featureChatReply: z.string().optional(),
});

export async function saveSettings(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!can(me, "settings.manage")) return { error: "Bạn không có quyền" };
  const blockedS = await forbidWhileImpersonating();
  if (blockedS) return { error: blockedS };
  const parsed = SettingsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const list = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  // Gộp với giá trị cũ để không mất các thông số không có trên form
  const old = (await (await sql()).query<{ value: Record<string, unknown> }>("SELECT value FROM app.setting WHERE id = 1"))[0]?.value ?? {};
  const { featureQuotes, featureSettlement, featureChatReply, ...rest } = v;
  const oldFeatures = (old.features ?? {}) as Record<string, unknown>;
  const value = { ...old, ...rest, requestSources: list(v.requestSources), paymentMethods: list(v.paymentMethods), features: { ...oldFeatures, quotes: !!featureQuotes, settlement: !!featureSettlement, chatReply: !!featureChatReply } };
  await (await sql()).query("INSERT INTO app.setting (id, value) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
  await audit(me.id, "setting", undefined, "update", value);
  revalidatePath("/", "layout");
  return { ok: true };
}

export type TempPasswordState = { error?: string; tempPassword?: string };

/** Quản trị đặt mật khẩu tạm: người dùng phải đổi ở lần đăng nhập đầu; mọi phiên cũ bị thu hồi */
export async function setTempPassword(userId: string): Promise<TempPasswordState> {
  const me = await requireUser();
  if (!can(me, "settings.manage")) return { error: "Bạn không có quyền" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const u = await getUser(userId);
  if (!u) return { error: "Không tìm thấy người dùng" };
  const temp = generateTempPassword();
  const methods = [...new Set([...u.loginMethods, "password"])];
  await (await sql()).query(
    `UPDATE app.app_user SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL, login_methods = $3 WHERE id = $1`,
    [u.id, await hashPassword(temp), methods],
  );
  await revokeUserSessions(u.id);
  await audit(me.id, "app_user", u.id, "temp_password_set");
  revalidatePath("/settings");
  return { tempPassword: temp };
}
