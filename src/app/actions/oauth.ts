"use server";

import { redirect } from "next/navigation";
import { requestOrigin } from "@/lib/auth/origin";
import { checkAuthorize, createAuthCode, redirectWith, type AuthorizeParams } from "@/lib/auth/oauth";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor } from "@/lib/mcp/access";
import { impersonation, requireUser } from "@/lib/session";

const KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;
const paramsOf = (form: FormData): AuthorizeParams =>
  Object.fromEntries(KEYS.map((k) => [k, form.get(k) == null ? undefined : String(form.get(k))]));

/** Người dùng trả lời trang "Cho phép … truy cập EmoAsia?" — kiểm lại toàn bộ ở server rồi chuyển về client */
export async function answerOAuth(form: FormData) {
  const user = await requireUser();
  const q = (await sql()).query;
  const check = await checkAuthorize(q, paramsOf(form), await requestOrigin());
  if (check.kind === "fatal") throw new Error(check.message);
  if (check.kind === "redirect") redirect(check.url);
  if (form.get("decision") !== "allow") {
    await audit(user.id, "mcp", undefined, "oauth_deny", { clientId: check.client.id, client: check.app });
    redirect(redirectWith(check.redirectUri, { error: "access_denied", error_description: "Người dùng không cho phép", state: check.state }));
  }
  const d = await db();
  if (!mcpEnabled(d.settings)) throw new Error("Kết nối AI (MCP) đang tắt");
  if (await impersonation()) throw new Error("Không kết nối AI khi đang đăng nhập thay");
  if (!aiAccessFor(d.settings, user.role).read) throw new Error("Vai trò của bạn chưa được dùng AI");
  const code = await createAuthCode(q, {
    clientId: check.client.id, userId: user.id, redirectUri: check.redirectUri, codeChallenge: check.codeChallenge, resource: check.resource,
  });
  await audit(user.id, "mcp", undefined, "oauth_allow", { clientId: check.client.id, client: check.app });
  redirect(redirectWith(check.redirectUri, { code, state: check.state }));
}
