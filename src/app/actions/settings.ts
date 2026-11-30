"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, getUser, newId } from "@/lib/data/repo";
import { ROLES } from "@/lib/domain/types";
import { can } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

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
  const parsed = UserSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = db();
  if (d.users.some((u) => u.email.toLowerCase() === v.email && u.id !== userId)) return { fieldErrors: { email: "Email đã tồn tại" } };
  const data = {
    name: v.name,
    email: v.email,
    role: v.role,
    salesCode: v.salesCode,
    codeTag: v.codeTag,
    rateSolo: v.rateSolo / 100,
    ratePairMain: v.ratePairMain / 100,
    ratePairSub: v.ratePairSub / 100,
    kpiTarget: v.kpiTarget,
    loginMethods: [v.google ? "google" : null, v.password ? "password" : null].filter(Boolean) as ("google" | "password")[],
    active: !!v.active,
  };
  if (userId) {
    const u = getUser(userId);
    if (!u) return { error: "Không tìm thấy" };
    if (u.id === me.id && !data.active) return { error: "Không thể tự khoá tài khoản của mình" };
    Object.assign(u, data);
  } else {
    d.users.push({ id: newId("u"), ...data });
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
});

export async function saveSettings(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!can(me, "settings.manage")) return { error: "Bạn không có quyền" };
  const parsed = SettingsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const list = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  Object.assign(db().settings, { ...v, requestSources: list(v.requestSources), paymentMethods: list(v.paymentMethods) });
  revalidatePath("/", "layout");
  return { ok: true };
}
