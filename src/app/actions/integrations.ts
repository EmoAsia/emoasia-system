"use server";

import { canAdministerSystem } from "@/lib/rbac";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { encryptSecret, encryptionAvailable, randomToken, secretHint, sha256 } from "@/lib/crypto";
import { audit } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { pancakeCheckUrl, redactToken } from "@/lib/integrations/pancake";
import { channelToken } from "@/lib/integrations/store";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

/** Quản trị / Quản lý, không trong lúc "đăng nhập thay" */
async function admin() {
  const me = await requireUser();
  if (!canAdministerSystem(me)) return { error: "Chỉ Quản trị / Quản lý được cấu hình tích hợp" } as const;
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked } as const;
  return { me } as const;
}

const ChannelSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên trang"),
  pageId: z.string().trim().min(3, "Nhập page_id").max(80).regex(/^[A-Za-z0-9_:.-]+$/, "page_id chỉ gồm chữ, số, _ : . -"),
  platform: z.string().trim().max(40).optional().transform((v) => v || undefined),
  token: z.string().trim().optional().transform((v) => v || undefined),
  active: z.string().optional(),
});

/** Thêm / sửa trang. Token chỉ ghi (không đọc lại được); để trống khi sửa = giữ token cũ */
export async function saveChannel(id: string | null, _: Result, form: FormData): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const p = ChannelSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = p.data;
  if (!id && !v.token) return { fieldErrors: { token: "Nhập token trang (Pancake › Cài đặt › Công cụ › Public API access token)" } };
  if (v.token && !encryptionAvailable()) return { error: "Môi trường này chưa có khoá mã hoá (APP_ENCRYPTION_KEY) — chỉ lưu token trên bản production" };
  const data: Record<string, unknown> = { name: v.name, pageId: v.pageId, platform: v.platform ?? null, active: !!v.active, updatedAt: new Date() };
  if (v.token) Object.assign(data, { tokenEnc: encryptSecret(v.token), tokenHint: secretHint(v.token), lastCheckAt: null, lastCheckOk: null, lastCheckError: null });
  const s = await sql();
  try {
    if (id) await updateRow(s.query, "integration_channel", id, data);
    else id = await insertRow(s.query, "integration_channel", { provider: "PANCAKE", ...data });
  } catch (e) {
    if (String(e).includes("integration_channel_provider_page_key")) return { fieldErrors: { pageId: "Trang này đã có" } };
    throw e;
  }
  await audit(a.me.id, "integration", id, v.token ? "save_with_token" : "save", { name: v.name, pageId: v.pageId, active: !!v.active });
  revalidatePath("/admin/integrations");
  return { ok: true };
}

/** Gọi thử API Pancake bằng token đã lưu */
export async function checkChannel(id: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  let ch: { pageId: string; token: string } | null;
  try {
    ch = await channelToken(id);
  } catch {
    return { error: "Không giải mã được token ở môi trường này (chỉ bản production có khoá)" };
  }
  if (!ch) return { error: "Trang chưa có token" };
  let ok = false;
  let err: string | undefined;
  try {
    const res = await fetch(pancakeCheckUrl(ch.pageId, ch.token), { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    const body = await res.text();
    ok = res.ok && !/"success"\s*:\s*false/.test(body);
    if (!ok) err = redactToken(`HTTP ${res.status}: ${body.slice(0, 200)}`, ch.token);
  } catch (e) {
    err = redactToken(String(e).slice(0, 200), ch.token);
  }
  await (await sql()).query("UPDATE app.integration_channel SET last_check_at = now(), last_check_ok = $2, last_check_error = $3 WHERE id = $1", [id, ok, err ?? null]);
  await audit(a.me.id, "integration", id, "check", { ok });
  revalidatePath("/admin/integrations");
  return ok ? { ok: true } : { error: err ?? "Không kết nối được" };
}

/** Tạo (lại) URL webhook — mã bí mật chỉ hiện 1 lần, DB chỉ lưu bản băm */
export async function rotateWebhook(id: string): Promise<{ url?: string; error?: string }> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const secret = randomToken(32);
  await (await sql()).query("UPDATE app.integration_channel SET webhook_secret_hash = $2, updated_at = now() WHERE id = $1", [id, sha256(secret)]);
  await audit(a.me.id, "integration", id, "webhook_rotated");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  revalidatePath("/admin/integrations");
  return { url: `${proto}://${host}/api/integrations/pancake/${secret}` };
}

export async function deleteChannel(id: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  await (await sql()).query("DELETE FROM app.integration_channel WHERE id = $1", [id]);
  await audit(a.me.id, "integration", id, "delete");
  revalidatePath("/admin/integrations");
  return { ok: true };
}
