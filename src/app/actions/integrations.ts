"use server";

import { isTagGroup } from "@/lib/domain/chat-tags";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { encryptSecret, encryptionAvailable, randomToken, secretHint, sha256 } from "@/lib/crypto";
import { audit } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { matchStaffByName, pancakeCheckUrl, pancakeUsersUrl, parsePageUsers, redactToken, type PancakeStaff } from "@/lib/integrations/pancake";
import { startDirectory } from "@/lib/integrations/directory";
import { pauseHistory, startHistory } from "@/lib/integrations/history-job";
import { channelToken } from "@/lib/integrations/store";
import { todayISO } from "@/lib/domain/dates";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

/** Chỉ Quản trị, không trong lúc "đăng nhập thay" */
async function admin() {
  const me = await requireUser();
  if (me.role !== "ADMIN") return { error: "Chỉ Quản trị được cấu hình tích hợp" } as const;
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

/** Ngày bắt đầu tải + trang có token dùng được ở môi trường này */
async function pullFrom(id: string, form: FormData): Promise<{ from: string } | Result> {
  const from = String(form.get("from") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from)) || from < "2015-01-01" || from >= todayISO()) return { fieldErrors: { from: "Chọn ngày trước hôm nay" } };
  try {
    if (!(await channelToken(id))) return { error: "Trang chưa có token" };
  } catch {
    return { error: "Không giải mã được token ở môi trường này (chỉ bản production có khoá)" };
  }
  return { from };
}

/** Tải danh bạ hội thoại (chỉ tên, `directory.ts`) từ ngày đã chọn; đã có thì đi tiếp về trước */
export async function startChatDirectory(id: string, _: Result, form: FormData): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const p = await pullFrom(id, form);
  if (!("from" in p)) return p;
  await startDirectory(id, `${p.from}T00:00:00+07:00`);
  await audit(a.me.id, "integration", id, "directory_start", { from: p.from });
  revalidatePath("/admin/integrations");
  return { ok: true };
}

/** Xếp tag Pancake (theo tên, mọi trang) vào nhóm của app */
export async function setTagGroup(text: string, group: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  if (!isTagGroup(group)) return { error: "Nhóm không hợp lệ" };
  const rows = await (await sql()).query("UPDATE app.pancake_tag SET grp = $2 WHERE text = $1 RETURNING id", [text, group]);
  if (!rows.length) return { error: "Không tìm thấy tag — tải lại trang" };
  await audit(a.me.id, "integration", undefined, "tag_group", { tag: text, group });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Tải chat cũ từ ngày đã chọn (chạy nền, `history-job.ts`); đang dở / đã xong thì đi tiếp từ chỗ đã tới */
export async function startChatHistory(id: string, _: Result, form: FormData): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const p = await pullFrom(id, form);
  if (!("from" in p)) return p;
  const { from } = p;
  await startHistory(id, `${from}T00:00:00+07:00`, a.me.id);
  await audit(a.me.id, "integration", id, "history_start", { from });
  revalidatePath("/admin/integrations");
  return { ok: true };
}

export async function pauseChatHistory(id: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  if (await pauseHistory(id)) await audit(a.me.id, "integration", id, "history_pause");
  revalidatePath("/admin/integrations");
  return { ok: true };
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

/**
 * Gỡ trang Pancake. Trang đã có hội thoại: ngừng dùng (bỏ token + URL webhook, tắt nhận tin), chat đã gắn vào request / booking giữ nguyên;
 * chưa có hội thoại nào thì xoá hẳn. DB cũng chặn xoá trang còn hội thoại (db/0174).
 */
export async function removeChannel(id: string): Promise<Result & { retired?: boolean }> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const gone = await (await sql()).tx(async (q) => {
    const [c] = await q("SELECT 1 FROM app.integration_channel WHERE id = $1 FOR UPDATE", [id]);
    if (!c) return undefined;
    const rows = await q("DELETE FROM app.integration_channel c WHERE c.id = $1 AND NOT EXISTS (SELECT 1 FROM app.chat_conversation v WHERE v.channel_id = c.id) RETURNING id", [id]);
    if (rows.length) return "delete" as const;
    await q("UPDATE app.integration_channel SET active = false, token_enc = NULL, token_hint = NULL, webhook_secret_hash = NULL, updated_at = now() WHERE id = $1", [id]);
    return "retire" as const;
  });
  if (!gone) return { error: "Không tìm thấy trang — tải lại" };
  await audit(a.me.id, "integration", id, gone);
  revalidatePath("/admin/integrations");
  revalidatePath("/leads");
  return { ok: true, retired: gone === "retire" };
}

/**
 * Tải danh sách nhân viên của mọi trang có token (Pancake API "Get list of users"), lưu vào app.pancake_staff.
 * Nhân viên chưa ghép → tự gợi ý người dùng app trùng tên (bỏ dấu; chỉ khi đúng 1 người khớp).
 */
export async function syncPancakeStaff(): Promise<{ ok?: boolean; error?: string; count?: number; matched?: number; failed?: string[] }> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const s = await sql();
  const channels = await s.query<{ id: string; name: string }>("SELECT id, name FROM app.integration_channel WHERE token_enc IS NOT NULL AND active ORDER BY created_at");
  if (channels.length === 0) return { error: "Chưa có trang nào có token" };
  const staff = new Map<string, PancakeStaff>();
  const failed: string[] = [];
  for (const c of channels) {
    let ch: { pageId: string; token: string } | null = null;
    try {
      ch = await channelToken(c.id);
      if (!ch) continue;
      const res = await fetch(pancakeUsersUrl(ch.pageId, ch.token), { signal: AbortSignal.timeout(15_000), cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || (body && body.success === false)) throw new Error(`HTTP ${res.status}`);
      // Cùng 1 người ở nhiều trang: đang dùng ở trang nào thì coi là đang dùng
      for (const u of parsePageUsers(body)) {
        const prev = staff.get(u.id);
        staff.set(u.id, prev ? { ...prev, disabled: prev.disabled && u.disabled } : u);
      }
    } catch (e) {
      failed.push(`${c.name}: ${ch ? redactToken(String(e).slice(0, 150), ch.token) : "không giải mã được token ở môi trường này"}`);
    }
  }
  if (staff.size === 0) return { error: failed.length ? `Không tải được: ${failed.join("; ")}` : "Pancake không trả nhân viên nào" };
  let matched = 0;
  await s.tx(async (q) => {
    for (const u of staff.values()) {
      await q(
        `INSERT INTO app.pancake_staff (id, name, fb_id, disabled, synced_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, fb_id = EXCLUDED.fb_id, disabled = EXCLUDED.disabled, synced_at = now(), updated_at = now()`,
        [u.id, u.name, u.fbId ?? null, u.disabled],
      );
    }
    const unmatched = await q<{ id: string; name: string }>("SELECT id, name FROM app.pancake_staff WHERE user_id IS NULL");
    const users = await q<{ id: string; name: string }>("SELECT id, name FROM app.app_user WHERE active");
    for (const [staffId, userId] of matchStaffByName(unmatched, users)) {
      await q("UPDATE app.pancake_staff SET user_id = $2::uuid, updated_at = now() WHERE id = $1 AND user_id IS NULL", [staffId, userId]);
      matched++;
    }
  });
  await audit(a.me.id, "pancake_staff", undefined, "sync_staff", { count: staff.size, matched, failed: failed.length });
  revalidatePath("/admin/integrations");
  revalidatePath("/leads");
  return { ok: true, count: staff.size, matched, failed: failed.length ? failed : undefined };
}

/** Ghép (hoặc bỏ ghép) nhân viên Pancake với người dùng app */
export async function mapPancakeStaff(staffId: string, userId: string | null): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { error: a.error };
  const s = await sql();
  if (userId) {
    const [u] = await s.query("SELECT id FROM app.app_user WHERE id = $1::uuid", [userId]);
    if (!u) return { error: "Người dùng không tồn tại" };
  }
  const rows = await s.query("UPDATE app.pancake_staff SET user_id = $2::uuid, updated_at = now() WHERE id = $1 RETURNING id", [staffId, userId]);
  if (rows.length === 0) return { error: "Không thấy nhân viên Pancake này — tải lại danh sách" };
  await audit(a.me.id, "pancake_staff", undefined, "map_staff", { staffId, userId });
  revalidatePath("/admin/integrations");
  revalidatePath("/leads");
  return { ok: true };
}
