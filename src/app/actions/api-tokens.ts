"use server";

import { revalidatePath } from "next/cache";
import { API_TOKEN_DAYS, API_TOKEN_MAX_ACTIVE, API_TOKEN_MAX_DAYS, claimApiToken, countActiveTokens, issueApiToken, revokeApiToken } from "@/lib/auth/api-token";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor } from "@/lib/mcp/access";
import { isAdmin } from "@/lib/rbac";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";

export type IssueTokenState = { error?: string; ok?: boolean; userName?: string };

/** Quản trị cấp token MCP cho người dùng (docs/MCP.md): tạo dòng chờ nhận — người dùng tự nhận trong trang Kết nối AI */
export async function issueApiTokenAction(_: IssueTokenState, form: FormData): Promise<IssueTokenState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được cấp token" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const d = await db();
  if (!mcpEnabled(d.settings)) return { error: "Kết nối AI (MCP) đang tắt" };
  const u = d.users.find((x) => x.id === String(form.get("userId") ?? ""));
  if (!u?.active) return { error: "Chọn người dùng đang hoạt động" };
  if (!aiAccessFor(d.settings, u.role).read) return { error: `Vai trò của ${u.name} chưa được dùng AI — bật Đọc ở Quản trị › Tính năng` };
  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "Đặt tên để nhận ra token (vd. Claude Desktop máy công ty)" };
  const days = Number(form.get("days") ?? API_TOKEN_DAYS);
  if (!Number.isFinite(days) || days < 1 || days > API_TOKEN_MAX_DAYS) return { error: `Hạn dùng từ 1 đến ${API_TOKEN_MAX_DAYS} ngày` };
  const s = await sql();
  if ((await countActiveTokens(s.query, u.id)) >= API_TOKEN_MAX_ACTIVE) return { error: `${u.name} đã có ${API_TOKEN_MAX_ACTIVE} token còn hiệu lực — thu hồi bớt token cũ` };
  const row = await issueApiToken(s.query, u.id, name, days, me.id);
  await audit(me.id, "api_token", row.id, "issue", { name: row.name, owner: u.id, validDays: row.validDays });
  revalidatePath("/ai-connect");
  return { ok: true, userName: u.name };
}

export type ClaimTokenState = { error?: string; token?: string; name?: string };

/** Người dùng nhận token Quản trị cấp: lúc này mới sinh token, trả về 1 lần. Không làm được khi đang đăng nhập thay. */
export async function claimMyApiToken(id: string): Promise<ClaimTokenState> {
  const me = await requireUser();
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const d = await db();
  if (!mcpEnabled(d.settings)) return { error: "Kết nối AI (MCP) đang tắt" };
  if (!aiAccessFor(d.settings, me.role).read) return { error: "Vai trò của bạn chưa được dùng AI — liên hệ Quản trị" };
  const r = await claimApiToken((await sql()).query, id, me.id);
  if (!r) return { error: "Token không còn chờ nhận (đã nhận, đã thu hồi hoặc quá hạn nhận) — nhờ Quản trị cấp lại" };
  await audit(me.id, "api_token", r.row.id, "claim", { name: r.row.name, expiresAt: r.row.expiresAt });
  // Không revalidate: trang tải lại sẽ làm mất ô hiện token (chỉ hiện 1 lần) — bảng cập nhật ở lần mở sau
  return { token: r.token, name: r.row.name };
}

/** Thu hồi (cả token chờ nhận): token của mình; Quản trị thu hồi được token của mọi người */
export async function revokeApiTokenAction(id: string): Promise<{ error?: string }> {
  const me = await requireUser();
  const admin = isAdmin(me) && !(await forbidWhileImpersonating());
  const row = await revokeApiToken((await sql()).query, id, me.id, admin ? undefined : me.id);
  if (!row) return { error: "Không tìm thấy token hoặc token đã bị thu hồi" };
  await audit(me.id, "api_token", row.id, "revoke", { name: row.name, owner: row.userId });
  revalidatePath("/ai-connect");
  return {};
}
