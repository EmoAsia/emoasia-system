import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Đăng nhập / phiên / quyền gọi server action — chạy phiên thật (cookie giả lập) trên PGlite (rà 12/2026) */
const S = vi.hoisted(() => ({ jar: new Map<string, string>(), headers: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => S.headers,
  cookies: async () => ({
    get: (k: string) => (S.jar.has(k) ? { name: k, value: S.jar.get(k)! } : undefined),
    set: (k: string, v: string) => void S.jar.set(k, v),
    delete: (k: string) => void S.jar.delete(k),
  }),
}));
import AuthorizePage from "@/app/oauth/authorize/page";
import * as SES from "@/app/actions/session";
import { startImpersonation, stopImpersonation } from "@/app/actions/impersonate";
import { saveUser, setTempPassword, signOutEverywhere } from "@/app/actions/settings";
import { GET as cron } from "@/app/api/cron/daily/route";
import { GET as oauthLogin } from "@/app/api/oauth/login/route";
import { POST as oauthRegister } from "@/app/api/oauth/register/route";
import { POST as oauthToken } from "@/app/api/oauth/token/route";
import { createApiToken, issueApiToken, listApiTokens, tokenActive, verifyApiToken } from "@/lib/auth/api-token";
import { registerClient } from "@/lib/auth/oauth";
import { hashPassword } from "@/lib/auth/password";
import { RETURN_COOKIE, takeReturn } from "@/lib/auth/return-to";
import { ADMIN_COOKIE, createSession, destroySession, listSessions, SESSION_COOKIE, sessionUserId } from "@/lib/auth/session";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { currentUser, impersonation } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });

const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
/** Nơi chuyển hướng tới (redirect ném lỗi có digest), hoặc undefined nếu trả về bình thường */
const goesTo = async (p: Promise<unknown>) => p.then(() => undefined, (e: { digest?: string }) => (e.digest?.startsWith("NEXT_REDIRECT") ? e.digest.split(";")[2] : Promise.reject(e)));
let n = 0;
const PASS = "matkhau-dung-1";
async function user(role: string, o: { password?: boolean } = {}) {
  const email = `auth${++n}@example.com`;
  const [u] = await q<{ id: string }>(
    "INSERT INTO app.app_user (email, name, role, login_methods, password_hash) VALUES ($1, $2, $3, ARRAY['google','password'], $4) RETURNING id",
    [email, `Auth ${n}`, role, o.password ? await hashPassword(PASS) : null],
  );
  return { id: u.id, email, name: `Auth ${n}` };
}
const login = (email: string, password: string) => SES.signInWithPassword({}, fd({ email, password }));
const sessions = async (id: string) => Number((await q<{ n: number }>("SELECT count(*) n FROM app.session WHERE user_id = $1", [id]))[0].n);
const userForm = (u: { name: string; email: string }, o: Record<string, unknown> = {}) =>
  fd({ name: u.name, email: u.email, role: "SALES", rateSolo: 0, ratePairMain: 0, ratePairSub: 0, kpiTarget: 0, google: "on", password: "on", active: "on", ...o });

beforeAll(async () => { await db(); }, 120_000);
beforeEach(() => { S.jar.clear(); S.headers.clear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("server action phải có đăng nhập", () => {
  /** Không cần phiên: đăng nhập / đăng xuất, và link công khai (kiểm bằng mã link) */
  const PUBLIC = new Set([
    "session.demoLoginEnabled", "session.signInAs", "session.signInWithPassword", "session.signOut", "impersonate.stopImpersonation",
    "program.confirmProgram", "ops.supplierRespond", "ops.markSupplierViewed", "invoice.recordInvoiceView",
  ]);
  // Trường tối thiểu để qua bước kiểm đầu vào đứng trước bước kiểm phiên
  const ID = "00000000-0000-4000-8000-000000000001";
  const ARGS: Record<string, unknown[]> = {
    "quick.peekEntity": [`/bookings/${ID}`],
    "payment-confirm.flagCustomerPayments": [[ID], "ly do"],
    "payment-requests.rejectRequests": [[ID], "ly do"],
    "rates.linkSupplierProductForm": [{}, fd({ supplierId: ID, productId: ID })],
    "chat-link.moveChat": [ID, "EA26-0001"],
    "payment-requests.markPaid": [[ID], { date: "2026-12-20" }],
  };
  const dir = path.join(__dirname, "../src/app/actions");
  it.each(fs.readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3)))("%s", async (name) => {
    const mod = (await import(`../src/app/actions/${name}.ts`)) as Record<string, unknown>;
    const open: string[] = [];
    for (const [fn, f] of Object.entries(mod)) {
      const key = `${name}.${fn}`;
      if (typeof f !== "function" || PUBLIC.has(key)) continue;
      const form = fd({ confirm: "on" });
      const args = ARGS[key] ?? (f.length <= 1 ? [form] : [ID, ...Array(f.length - 1).fill(form)]);
      let to: unknown;
      try {
        to = await goesTo((f as (...a: unknown[]) => Promise<unknown>)(...args));
      } catch (e) {
        to = `lỗi ${String(e).slice(0, 80)}`;
      }
      if (to !== "/login") open.push(`${key} → ${to}`);
    }
    expect(open).toEqual([]);
  });
});

describe("đăng nhập mật khẩu", () => {
  const at = (ip: string) => S.headers.set("x-forwarded-for", ip);
  it("nhiều lần sai cùng lúc vẫn bị đếm đủ và khoá; hết giờ thì thử lại được", async () => {
    const u = await user("SALES", { password: true });
    at("10.0.0.1");
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => login(u.email, `sai-${i}`)));
    expect(rs.every((r) => r.error)).toBe(true);
    expect((await login(u.email, PASS)).error).toContain("thử lại sau");
    await q("UPDATE app.rate_limit SET reset_at = now() - interval '1 minute' WHERE key LIKE 'login:' || $1 || ':%'", [u.email]);
    expect((await login(u.email, "sai")).error).toBe("Email hoặc mật khẩu không đúng");
    expect(await goesTo(login(u.email, PASS))).toBe("/");
    expect(await q("SELECT 1 FROM app.rate_limit WHERE key LIKE 'login:' || $1 || ':%'", [u.email])).toEqual([]);
    expect((await currentUser())?.id).toBe(u.id);
  });

  it("người ngoài thử sai không khoá được nhân viên đăng nhập từ nơi khác; Quản trị được báo", async () => {
    const [a, u] = [await user("ADMIN"), await user("SALES", { password: true })];
    at("203.0.113.9");
    for (let i = 0; i < 7; i++) await login(u.email, "do-tham");
    at("10.0.0.2");
    expect(await goesTo(login(u.email, PASS))).toBe("/");
    expect((await q<{ text: string }>("SELECT text FROM app.notification WHERE user_id = $1 AND kind = 'SYSTEM'", [a.id])).map((x) => x.text).join()).toContain(u.name);
  });

  it("câu trả lời giống hệt nhau cho email có thật và không có thật", async () => {
    const u = await user("SALES", { password: true });
    at("10.0.0.3");
    const say = async (email: string) => { const out: unknown[] = []; for (let i = 0; i < 7; i++) out.push((await login(email, "sai")).error); return out; };
    expect(await say("khong-co@example.com")).toEqual(await say(u.email));
  });

  it("một nơi thử nhiều email bị chặn cả nơi đó; đăng nhập đúng không bị tính", async () => {
    const u = await user("SALES", { password: true });
    at("198.51.100.7");
    await goesTo(login(u.email, PASS));
    await login("thu1@example.com", "sai");
    expect(await q("SELECT hits FROM app.rate_limit WHERE key = 'login-ip:198.51.100.7'")).toEqual([{ hits: 1 }]);
    await q("UPDATE app.rate_limit SET hits = 40 WHERE key = 'login-ip:198.51.100.7'");
    expect((await login(u.email, PASS)).error).toContain("thử lại sau");
    at("10.0.0.4");
    expect(await goesTo(login(u.email, PASS))).toBe("/");
  });

  it("chọn nhanh vai trò không chạy ở Production dù DEMO_LOGIN còn bật", async () => {
    const u = await user("ADMIN");
    vi.stubEnv("DEMO_LOGIN", "1");
    expect(await SES.demoLoginEnabled()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await SES.demoLoginEnabled()).toBe(false);
    await expect(SES.signInAs(u.id)).rejects.toThrow("đã tắt");
    expect(await sessions(u.id)).toBe(0);
  });
});

describe("đăng nhập thay", () => {
  const start = async () => {
    const [a, u] = [await user("ADMIN"), await user("SALES", { password: true })];
    await createSession(a.id, "google");
    expect(await goesTo(startImpersonation(u.id))).toBe("/");
    expect((await impersonation())?.admin.id).toBe(a.id);
    return { a, u };
  };

  it("bắt đầu / thoát; không đăng nhập thay Quản trị khác; mất quyền Quản trị là hết phiên", async () => {
    const { a, u } = await start();
    expect((await currentUser())?.id).toBe(u.id);
    expect(await goesTo(stopImpersonation())).toBe("/admin/users");
    expect((await currentUser())?.id).toBe(a.id);
    expect((await startImpersonation((await user("ADMIN")).id)).error).toContain("Quản trị khác");
    await goesTo(startImpersonation(u.id));
    await q("UPDATE app.app_user SET role = 'MANAGER' WHERE id = $1", [a.id]);
    expect(await currentUser()).toBeNull();
  });

  it("đăng nhập tài khoản khác trên cùng trình duyệt thì bỏ phiên quản trị đang cất", async () => {
    const { u } = await start();
    await q("DELETE FROM app.session WHERE user_id = $1", [u.id]); // phiên thay bị thu hồi giữa chừng
    expect(await goesTo(login(u.email, PASS))).toBe("/");
    expect(S.jar.has(ADMIN_COOKIE)).toBe(false);
    await goesTo(stopImpersonation());
    expect(await currentUser()).toBeNull();
  });

  it("đăng xuất khi phiên thay đã hỏng: xoá luôn phiên quản trị đang cất", async () => {
    const { a, u } = await start();
    await q("DELETE FROM app.session WHERE user_id = $1", [u.id]);
    expect(await goesTo(SES.signOut())).toBe("/login");
    expect(await sessions(a.id)).toBe(0);
  });
});

describe("Quản trị sửa người dùng", () => {
  const admin = async () => {
    const a = await user("ADMIN");
    await createSession(a.id, "google");
    return a;
  };

  it("khoá tài khoản: phiên và kết nối AI bị thu hồi, mở lại không sống lại", async () => {
    await admin();
    const u = await user("SALES");
    await q("INSERT INTO app.session (token_hash, user_id, method, expires_at) VALUES ('x1', $1, 'google', now() + interval '1 day')", [u.id]);
    const query = (await sql()).query;
    await createApiToken(query, u.id, "Claude");
    await issueApiToken(query, u.id, "cho nhan", 30, u.id);
    expect(await saveUser(u.id, {}, userForm(u, { active: "" }))).toEqual({ ok: true });
    expect(await sessions(u.id)).toBe(0);
    expect(await saveUser(u.id, {}, userForm(u))).toEqual({ ok: true });
    const tokens = await listApiTokens(query, u.id);
    expect(tokens).toHaveLength(2);
    expect(tokens.filter((t) => tokenActive(t))).toEqual([]);
  });

  it("đổi email / bỏ cách đăng nhập → đăng nhập lại; sửa thông tin khác thì giữ phiên", async () => {
    await admin();
    const u = await user("SALES");
    const open = (h: string) => q("INSERT INTO app.session (token_hash, user_id, method, expires_at) VALUES ($2, $1, 'google', now() + interval '1 day')", [u.id, h]);
    await open("x2");
    await saveUser(u.id, {}, userForm(u, { name: "Ten moi", role: "MARKETING" }));
    expect(await sessions(u.id)).toBe(1);
    await saveUser(u.id, {}, userForm(u, { email: "khac@example.com" }));
    expect(await sessions(u.id)).toBe(0);
    await open("x3");
    await saveUser(u.id, {}, fd({ ...Object.fromEntries(userForm({ ...u, email: "khac@example.com" })), google: "" }));
    expect(await sessions(u.id)).toBe(0);
  });

  it("tự đổi email vẫn giữ phiên đang dùng", async () => {
    const a = await admin();
    expect(await saveUser(a.id, {}, userForm(a, { role: "ADMIN", email: "toi-moi@example.com" }))).toEqual({ ok: true });
    expect((await currentUser())?.id).toBe(a.id);
  });

  it("đang đăng nhập thay thì không đặt mật khẩu tạm / sửa người dùng", async () => {
    await admin();
    const u = await user("SALES");
    await goesTo(startImpersonation(u.id));
    expect((await setTempPassword(u.id)).error).toBeTruthy();
    expect((await saveUser(u.id, {}, userForm(u))).error).toBeTruthy();
  });
});

describe("thiết bị đang đăng nhập", () => {
  /** Mở thêm 1 thiết bị khác cho người này, trả về cookie của thiết bị đó */
  const device = async (id: string) => { const keep = S.jar.get(SESSION_COOKIE); await createSession(id, "google"); const t = S.jar.get(SESSION_COOKIE)!; if (keep) S.jar.set(SESSION_COOKIE, keep); return t; };

  it("xem và đăng xuất từng thiết bị / mọi thiết bị khác; không đụng được phiên người khác", async () => {
    const [u, v] = [await user("SALES"), await user("SALES")];
    await device(v.id);
    S.jar.clear();
    await createSession(u.id, "google");
    await device(u.id); await device(u.id);
    const list = await listSessions(u.id);
    expect(list.map((x) => x.current)).toEqual([true, false, false]);
    expect(await SES.signOutDevice((await listSessions(v.id))[0].id)).toHaveProperty("error");
    expect(await SES.signOutDevice(list[1].id)).toEqual({ ok: true });
    expect(await sessions(u.id)).toBe(2);
    expect(await SES.signOutDevice()).toEqual({ ok: true });
    expect((await listSessions(u.id)).map((x) => x.current)).toEqual([true]);
    expect(await sessions(v.id)).toBe(1);
  });

  it("7 ngày không mở app thì phiên hết hạn; đang dùng thì lần dùng cuối được ghi", async () => {
    const u = await user("SALES");
    await createSession(u.id, "google");
    await q("UPDATE app.session SET last_seen_at = now() - interval '6 days' WHERE user_id = $1", [u.id]);
    expect((await currentUser())?.id).toBe(u.id);
    expect((await q<{ ok: boolean }>("SELECT last_seen_at > now() - interval '1 minute' AS ok FROM app.session WHERE user_id = $1", [u.id]))[0].ok).toBe(true);
    await q("UPDATE app.session SET last_seen_at = now() - interval '8 days' WHERE user_id = $1", [u.id]);
    expect(await currentUser()).toBeNull();
  });

  it("đặt mật khẩu tạm, đăng xuất mọi thiết bị: ngắt cả kết nối AI; chưa đổi mật khẩu tạm thì token không chạy", async () => {
    const [a, u] = [await user("ADMIN"), await user("SALES", { password: true })];
    await createSession(a.id, "google");
    const query = (await sql()).query;
    const one = await createApiToken(query, u.id, "Claude");
    await device(u.id);
    expect((await setTempPassword(u.id)).tempPassword).toBeTruthy();
    expect(await verifyApiToken(query, one.token)).toBeNull();
    const two = await createApiToken(query, u.id, "Claude");
    expect(await verifyApiToken(query, two.token)).toBeNull(); // mật khẩu tạm
    await q("UPDATE app.app_user SET must_change_password = false WHERE id = $1", [u.id]);
    expect((await verifyApiToken(query, two.token))?.userId).toBe(u.id);
    await device(u.id);
    expect(await signOutEverywhere(u.id)).toEqual({ ok: true });
    expect(await sessions(u.id)).toBe(0);
    expect(await verifyApiToken(query, two.token)).toBeNull();
  });

  it("tự đổi mật khẩu: tick thì ngắt cả kết nối AI, bỏ tick thì giữ; chỉ Quản trị đăng xuất người khác", async () => {
    const u = await user("SALES", { password: true });
    await createSession(u.id, "password");
    const query = (await sql()).query, t = await createApiToken(query, u.id, "Claude");
    const change = (current: string, next: string, o = {}) => goesTo(SES.changePassword({}, fd({ current, next, confirm: next, ...o })));
    expect(await change(PASS, "matkhau-moi-22")).toBe("/");
    expect(await verifyApiToken(query, t.token)).not.toBeNull();
    expect(await change("matkhau-moi-22", "matkhau-moi-33", { revokeAi: "on" })).toBe("/");
    expect(await verifyApiToken(query, t.token)).toBeNull();
    expect((await signOutEverywhere((await user("ADMIN")).id)).error).toBeTruthy();
  });
});

describe("OAuth cho AI", () => {
  it("đăng ký ứng dụng: chỉ khi AI đang bật, chỉ tên miền đã biết, có hạn mức", async () => {
    const reg = (uri: string) => oauthRegister(new Request("https://app.example.com/api/oauth/register", { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [uri] }) }));
    const flag = (on: boolean) => q("UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || jsonb_build_object('mcp', $1::boolean)) WHERE id = 1", [on]);
    S.headers.set("x-forwarded-for", "192.0.2.1");
    await flag(false);
    expect((await reg("https://claude.ai/api/mcp/auth_callback")).status).toBe(403);
    await flag(true);
    expect((await reg("https://claude.ai/api/mcp/auth_callback")).status).toBe(201);
    expect((await reg("https://khac.example/cb")).status).toBe(400);
    for (let i = 0; i < 30; i++) await reg("https://claude.ai/api/mcp/auth_callback");
    expect((await reg("https://claude.ai/api/mcp/auth_callback")).status).toBe(429);
  });

  it("quay lại trang cho phép sau đăng nhập: giữ nguyên tham số đã mã hoá", async () => {
    const next = `/oauth/authorize?${new URLSearchParams({ client_id: "emc_x", redirect_uri: "https://x.example/cb?a=1&b=2", state: "a+b/c==&d%" })}`;
    const res = await oauthLogin(new Request(`https://app.example.com/api/oauth/login?next=${encodeURIComponent(next)}`));
    expect(res.headers.get("location")).toBe("https://app.example.com/login");
    S.jar.set(RETURN_COOKIE, (res as unknown as { cookies: { get(k: string): { value: string } } }).cookies.get(RETURN_COOKIE).value);
    expect(await takeReturn()).toBe(next);
    const bad = await oauthLogin(new Request(`https://app.example.com/api/oauth/login?next=${encodeURIComponent("https://khac.example")}`));
    expect(bad.headers.get("set-cookie")).toBeNull();
  });

  it("yêu cầu sai tham số: báo tại trang, không tự chuyển sang địa chỉ ngoài", async () => {
    vi.stubGlobal("React", await import("react")); // trang .tsx chạy ngoài Next
    const c = await registerClient((await sql()).query, { client_name: "X", redirect_uris: ["https://claude.ai/cb"] });
    const page = AuthorizePage({ searchParams: Promise.resolve({ client_id: c.client_id, redirect_uri: "https://claude.ai/cb", response_type: "token" }) });
    expect(await goesTo(page)).toBeUndefined();
  });

  it("header Basic hỏng → lỗi 4xx đúng chuẩn, không văng lỗi server", async () => {
    const res = await oauthToken(new Request("https://app.example.com/api/oauth/token", {
      method: "POST", headers: { authorization: `Basic ${Buffer.from("%zz:%").toString("base64")}`, "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token",
    }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "invalid_client" });
  });
});

describe("route tự động", () => {
  it("cron: thiếu / sai mã → 401, đúng mã → chạy", async () => {
    const call = (h?: string) => cron({ headers: new Headers(h ? { authorization: h } : {}) } as never);
    expect((await call("Bearer undefined")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "bi-mat");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer bi-mau")).status).toBe(401);
    expect((await call("Bearer bi-mat")).status).toBe(200);
  });

  it("đăng xuất xoá phiên trong DB", async () => {
    const u = await user("SALES");
    await createSession(u.id, "google");
    expect(S.jar.has(SESSION_COOKIE)).toBe(true);
    await destroySession();
    expect(await sessions(u.id)).toBe(0);
    expect(await sessionUserId()).toBeNull();
  });
});
