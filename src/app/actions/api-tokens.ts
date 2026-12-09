"use server";

import { revalidatePath } from "next/cache";
import { API_TOKEN_DAYS, API_TOKEN_MAX_ACTIVE, API_TOKEN_MAX_DAYS, countActiveTokens, createApiToken, revokeApiToken } from "@/lib/auth/api-token";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor } from "@/lib/mcp/access";
import { isAdmin } from "@/lib/rbac";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

export type CreateTokenState = { error?: string; ok?: boolean; token?: string; name?: string };

/** Tạo token cá nhân cho MCP (docs/MCP.md). Token gốc chỉ trả về 1 lần. */
export async function createMyApiToken(_: CreateTokenState, form: FormData): Promise<CreateTokenState> {
  const me = await requireUser();
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const d = await db();
  if (!mcpEnabled(d.settings)) return { error: "Kết nối AI (MCP) đang tắt" };
  if (!aiAccessFor(d.settings, me.role).read) return { error: "Vai trò của bạn chưa được dùng AI — liên hệ Quản trị" };
  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "Đặt tên để nhận ra token (vd. Claude Desktop máy công ty)" };
  const days = Number(form.get("days") ?? API_TOKEN_DAYS);
  if (!Number.isFinite(days) || days < 1 || days > API_TOKEN_MAX_DAYS) return { error: `Hạn dùng từ 1 đến ${API_TOKEN_MAX_DAYS} ngày` };
  const s = await sql();
  if ((await countActiveTokens(s.query, me.id)) >= API_TOKEN_MAX_ACTIVE) return { error: `Tối đa ${API_TOKEN_MAX_ACTIVE} token còn hiệu lực — thu hồi bớt token cũ` };
  const { token, row } = await createApiToken(s.query, me.id, name, days);
  await audit(me.id, "api_token", row.id, "create", { name: row.name, expiresAt: row.expiresAt });
  revalidatePath("/ai-connect");
  return { ok: true, token, name: row.name };
}

/** Thu hồi: token của mình; Quản trị thu hồi được token của mọi người */
export async function revokeApiTokenAction(id: string): Promise<{ error?: string }> {
  const me = await requireUser();
  const admin = isAdmin(me) && !(await forbidWhileImpersonating());
  const row = await revokeApiToken((await sql()).query, id, me.id, admin ? undefined : me.id);
  if (!row) return { error: "Không tìm thấy token hoặc token đã bị thu hồi" };
  await audit(me.id, "api_token", row.id, "revoke", { name: row.name, owner: row.userId });
  revalidatePath("/ai-connect");
  return {};
}
