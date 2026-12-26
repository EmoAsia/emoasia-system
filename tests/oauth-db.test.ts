import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { countActiveTokens, listApiTokens, revokeApiToken, verifyApiToken } from "@/lib/auth/api-token";
import {
  checkAuthorize, createAuthCode, exchangeCode, OAuthError, redirectTarget, refreshTokens, registerClient, cleanupOAuth, validResource,
} from "@/lib/auth/oauth";
import { safeReturn } from "@/lib/auth/return-to";

/** OAuth cho MCP (Postgres nhúng với toàn bộ migration) */
let pg: PGlite;
let u1: string;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;
const ORIGIN = "https://app.example.com";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");

const code = async (clientId: string, userId = u1) => createAuthCode(q, { clientId, userId, redirectUri: REDIRECT, codeChallenge: challenge });
const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof OAuthError ? e.code : String(e);
  }
  return "ok";
};

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  u1 = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('a@x', 'A', 'SALES') RETURNING id"))[0].id;
}, 60_000);

describe("đăng ký client", () => {
  it("chỉ nhận Claude, ChatGPT hoặc chương trình trên máy; tên theo tên miền", () => {
    expect(redirectTarget(REDIRECT)).toEqual({ app: "Claude", local: false });
    expect(redirectTarget("https://chatgpt.com/connector_platform_oauth_redirect")?.app).toBe("ChatGPT");
    expect(redirectTarget("http://localhost:6274/cb")?.local).toBe(true);
    for (const bad of ["http://claude.ai/cb", "https://claude.ai.khac.example/cb", "https://khac-claude.ai/cb", "https://claude.ai@khac.example/cb", "https://claude.ai:8443/cb", "https://constructor/cb", "https://x.com/cb", `${REDIRECT}#a`, "javascript:alert(1)", undefined])
      expect(redirectTarget(bad)).toBeUndefined();
  });

  it("client công khai không có secret; xin client_secret_post thì có", async () => {
    const pub = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    expect(pub.client_id).toMatch(/^emc_/);
    expect("client_secret" in pub).toBe(false);
    const conf = await registerClient(q, { client_name: "ChatGPT", redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_post" });
    expect(conf.client_secret).toMatch(/^ems_/);
    expect(await err(registerClient(q, { redirect_uris: [] }))).toBe("invalid_redirect_uri");
    expect(await err(registerClient(q, { redirect_uris: ["http://evil.com"] }))).toBe("invalid_redirect_uri");
    expect(await err(registerClient(q, { redirect_uris: [REDIRECT], grant_types: ["client_credentials"] }))).toBe("invalid_client_metadata");
  });
});

describe("trang cho phép", () => {
  it("ứng dụng đăng ký từ trước với tên miền lạ: chặn tại trang, dù tự khai tên Claude", async () => {
    await q("INSERT INTO app.oauth_client (id, name, redirect_uris) VALUES ('emc_cu', 'Claude', $1)", [JSON.stringify(["https://khac.example/cb"])]);
    const r = await checkAuthorize(q, { response_type: "code", client_id: "emc_cu", redirect_uri: "https://khac.example/cb", code_challenge: challenge, code_challenge_method: "S256" }, ORIGIN);
    expect(r.kind).toBe("fatal");
  });

  it("dọn hằng ngày: bỏ ứng dụng lâu không dùng, giữ ứng dụng còn kết nối", async () => {
    const [idle, used] = [await registerClient(q, { redirect_uris: [REDIRECT] }), await registerClient(q, { client_name: "Tên tự khai", redirect_uris: [REDIRECT] })];
    const r = await exchangeCode(q, { code: await code(used.client_id), clientId: used.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    expect(r.app).toBe("Claude"); // tên kết nối theo tên miền, không theo tên tự khai
    await q("UPDATE app.oauth_client SET created_at = now() - interval '40 days' WHERE id = ANY($1)", [[idle.client_id, used.client_id]]);
    await cleanupOAuth(q);
    expect((await q("SELECT id FROM app.oauth_client WHERE id = ANY($1)", [[idle.client_id, used.client_id]])).map((x) => (x as { id: string }).id)).toEqual([used.client_id]);
  });

  it("client / redirect_uri sai → báo tại trang; thiếu PKCE → chuyển về kèm lỗi", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const base = { response_type: "code", client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s1" };
    expect((await checkAuthorize(q, base, ORIGIN)).kind).toBe("ok");
    expect((await checkAuthorize(q, { ...base, client_id: "emc_x" }, ORIGIN)).kind).toBe("fatal");
    expect((await checkAuthorize(q, { ...base, redirect_uri: "https://evil.com/cb" }, ORIGIN)).kind).toBe("fatal");
    const noPkce = await checkAuthorize(q, { ...base, code_challenge_method: "plain" }, ORIGIN);
    expect(noPkce.kind).toBe("redirect");
    if (noPkce.kind === "redirect") {
      const u = new URL(noPkce.url);
      expect(u.origin + u.pathname).toBe(REDIRECT);
      expect(u.searchParams.get("error")).toBe("invalid_request");
      expect(u.searchParams.get("state")).toBe("s1");
    }
    expect((await checkAuthorize(q, { ...base, resource: "https://other.com/mcp" }, ORIGIN)).kind).toBe("redirect");
    expect((await checkAuthorize(q, { ...base, resource: `${ORIGIN}/api/mcp` }, ORIGIN)).kind).toBe("ok");
  });

  it("resource: /api/mcp của app (hoặc gốc) mới hợp lệ", () => {
    expect(validResource(undefined, ORIGIN)).toBe(true);
    expect(validResource(`${ORIGIN}/api/mcp/`, ORIGIN)).toBe(true);
    expect(validResource("https://evil.com/api/mcp", ORIGIN)).toBe(false);
  });

  it("quay lại sau đăng nhập chỉ cho trang cho phép", () => {
    expect(safeReturn(encodeURIComponent("/oauth/authorize?client_id=x"))).toBe("/oauth/authorize?client_id=x");
    expect(safeReturn(encodeURIComponent("https://evil.com"))).toBeNull();
    expect(safeReturn("//evil.com")).toBeNull();
    expect(safeReturn(null)).toBeNull();
  });
});

describe("đổi mã lấy token / làm mới / thu hồi", () => {
  it("PKCE đúng → access token dùng được cho /api/mcp; mã chỉ dùng 1 lần", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const k = await code(c.client_id);
    expect(await err(exchangeCode(q, { code: k, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: "w".repeat(50) }))).toBe("invalid_grant");
    // Mã đã bị đánh dấu dùng dù verifier sai → phải xin mã mới
    expect(await err(exchangeCode(q, { code: k, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("invalid_grant");

    const k2 = await code(c.client_id);
    expect(await err(exchangeCode(q, { code: k2, clientId: "emc_other", redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("invalid_client");
    const k3 = await code(c.client_id);
    const r = await exchangeCode(q, { code: k3, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    expect(r.tokens.token_type).toBe("Bearer");
    expect(r.tokens.refresh_token).toMatch(/^emr_/);
    expect(await verifyApiToken(q, r.tokens.access_token)).toMatchObject({ userId: u1, tokenId: r.tokenId });
    const row = (await listApiTokens(q, u1)).find((t) => t.id === r.tokenId)!;
    expect(row.clientId).toBe(c.client_id);
    expect(row.name).toBe("Claude");
    // Kết nối OAuth không tính vào giới hạn token Quản trị cấp
    expect(await countActiveTokens(q, u1)).toBe(0);
    expect(await err(exchangeCode(q, { code: k3, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("invalid_grant");
  });

  it("redirect_uri khác lúc cho phép → từ chối", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT, "https://claude.com/cb"] });
    const k = await code(c.client_id);
    expect(await err(exchangeCode(q, { code: k, clientId: c.client_id, redirectUri: "https://claude.com/cb", codeVerifier: verifier }))).toBe("invalid_grant");
  });

  it("client có secret phải gửi đúng secret", async () => {
    const c = await registerClient(q, { client_name: "ChatGPT", redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_post" });
    const k = await code(c.client_id);
    expect(await err(exchangeCode(q, { code: k, clientId: c.client_id, clientSecret: "ems_wrong", redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("invalid_client");
    const k2 = await code(c.client_id);
    expect(await err(exchangeCode(q, { code: k2, clientId: c.client_id, clientSecret: c.client_secret, redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("ok");
  });

  it("làm mới: token mới dùng được, refresh cũ hết dùng được; thu hồi → hết cả hai", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const r = await exchangeCode(q, { code: await code(c.client_id), clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    const n = await refreshTokens(q, { refreshToken: r.tokens.refresh_token, clientId: c.client_id });
    expect(await verifyApiToken(q, n.access_token)).toMatchObject({ tokenId: r.tokenId });
    expect(await verifyApiToken(q, r.tokens.access_token)).toBeNull();
    expect(await err(refreshTokens(q, { refreshToken: r.tokens.refresh_token, clientId: c.client_id }))).toBe("invalid_grant");
    const other = await registerClient(q, { client_name: "X", redirect_uris: [REDIRECT] });
    expect(await err(refreshTokens(q, { refreshToken: n.refresh_token, clientId: other.client_id }))).toBe("invalid_grant");

    await revokeApiToken(q, r.tokenId, u1, u1);
    expect(await verifyApiToken(q, n.access_token)).toBeNull();
    expect(await err(refreshTokens(q, { refreshToken: n.refresh_token, clientId: c.client_id }))).toBe("invalid_grant");
  });

  it("access token hết hạn sau 1 giờ (còn kết nối thì làm mới được)", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const r = await exchangeCode(q, { code: await code(c.client_id), clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    await q("UPDATE app.api_token SET access_expires_at = now() - interval '1 minute' WHERE id = $1", [r.tokenId]);
    expect(await verifyApiToken(q, r.tokens.access_token)).toBeNull();
    const n = await refreshTokens(q, { refreshToken: r.tokens.refresh_token, clientId: c.client_id });
    expect(await verifyApiToken(q, n.access_token)).not.toBeNull();
  });

  it("kết nối lại cùng ứng dụng → kết nối cũ tự thu hồi", async () => {
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const a = await exchangeCode(q, { code: await code(c.client_id), clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    const b = await exchangeCode(q, { code: await code(c.client_id), clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    expect(await verifyApiToken(q, a.tokens.access_token)).toBeNull();
    expect(await verifyApiToken(q, b.tokens.access_token)).not.toBeNull();
  });

  it("tài khoản ngưng hoạt động → không đổi mã / không làm mới được", async () => {
    const u2 = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('b@x', 'B', 'SALES') RETURNING id"))[0].id;
    const c = await registerClient(q, { client_name: "Claude", redirect_uris: [REDIRECT] });
    const r = await exchangeCode(q, { code: await code(c.client_id, u2), clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier });
    const k = await code(c.client_id, u2);
    await q("UPDATE app.app_user SET active = false WHERE id = $1", [u2]);
    expect(await err(exchangeCode(q, { code: k, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier }))).toBe("invalid_grant");
    expect(await err(refreshTokens(q, { refreshToken: r.tokens.refresh_token, clientId: c.client_id }))).toBe("invalid_grant");
  });
});
