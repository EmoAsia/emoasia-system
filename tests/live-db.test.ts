import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Khung app: hết phiên, quay lại trang đang mở, số trên chuông / menu tự cập nhật (rà 12/2026) */
const S = vi.hoisted(() => ({ jar: new Map<string, string>(), headers: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));
vi.mock("next/headers", () => ({
  headers: async () => S.headers,
  cookies: async () => ({
    get: (k: string) => (S.jar.has(k) ? { name: k, value: S.jar.get(k)! } : undefined),
    set: (k: string, v: string) => void S.jar.set(k, v),
    delete: (k: string) => void S.jar.delete(k),
  }),
}));
import { NextRequest } from "next/server";
import { GET as pulse } from "@/app/api/pulse/route";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { PATH_HEADER, RETURN_COOKIE, returnPath } from "@/lib/auth/return-path";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { shellCounts, watchVersion } from "@/lib/data/shell-counts";
import { sql } from "@/lib/data/sql";
import { requireUser } from "@/lib/session";
import { middleware } from "@/middleware";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const goesTo = async (p: Promise<unknown>) => p.then(() => undefined, (e: { digest?: string }) => e.digest);
beforeAll(async () => { await db(); }, 120_000);
beforeEach(() => { S.jar.clear(); S.headers.clear(); });

describe("hết phiên", () => {
  const req = (url: string, init?: { method?: string; headers?: Record<string, string> }) => new NextRequest(`https://app.example.com${url}`, init);

  it("bấm Lưu → 401 cho form báo tại chỗ, không chuyển trang; mở trang → nhớ trang để quay lại", async () => {
    const save = middleware(req("/bookings/1", { method: "POST", headers: { "next-action": "x" } }));
    expect([save.status, save.headers.get("content-type"), await save.text()]).toEqual([401, "text/plain", SESSION_EXPIRED]);
    const open = middleware(req("/requests/1/quotes/2?tab=price"));
    expect(new URL(open.headers.get("location")!).pathname).toBe("/login");
    expect(decodeURIComponent(open.cookies.get(RETURN_COOKIE)!.value)).toBe("/requests/1/quotes/2?tab=price");
    expect(middleware(req("/api/pulse")).status).toBe(401);
  });

  it("cookie còn mà phiên đã hết hạn: action báo hết phiên, trang nhớ chỗ đang mở", async () => {
    S.jar.set(SESSION_COOKIE, "het-han");
    S.headers.set(PATH_HEADER, "/bookings/1?tab=x");
    expect(await goesTo(requireUser())).toContain(`/api/oauth/login?next=${encodeURIComponent("/bookings/1?tab=x")}`);
    S.headers.set("next-action", "x");
    expect(await goesTo(requireUser())).toBe(SESSION_EXPIRED);
  });

  it("chỉ quay lại trang trong app", () => {
    for (const ok of ["/", "/bookings/1?tab=x", "/oauth/authorize?a=1"]) expect(returnPath(ok)).toBe(ok);
    for (const bad of [null, "", "//evil.example", "https://evil.example", "/\\evil.example", "/login?x=1", "/api/cron/daily", "/change-password", "bookings"]) expect(returnPath(bad)).toBeNull();
  });
});

describe("số trên chuông và menu", () => {
  it("/api/pulse: thấy thông báo vừa tới, gia hạn phiên sắp hết, 401 khi không có phiên", async () => {
    const d = await db(), sales = d.users.find((u) => u.role === "SALES" && u.active)!;
    const call = async (qs = "") => pulse(new NextRequest(`https://app.example.com/api/pulse${qs}`));
    expect((await call()).status).toBe(401);
    await createSession(sales.id, "demo");
    const before = await (await call()).json();
    await insertRow((await sql()).query, "notification", { userId: sales.id, kind: "LEAD_ASSIGNED", text: "Bạn được giao request mới", link: "/requests" });
    const after = await (await call()).json();
    expect(after.counts.unread).toBe(before.counts.unread + 1);
    expect(after.counts.latest).toMatchObject({ text: "Bạn được giao request mới", href: "/requests" });

    const left = async () => Number((await q<{ d: number }>("SELECT extract(epoch FROM expires_at - now()) / 86400 AS d FROM app.session WHERE user_id = $1", [sales.id]))[0].d);
    await q("UPDATE app.session SET expires_at = now() + interval '3 days' WHERE user_id = $1", [sales.id]);
    await call();
    expect(await left()).toBeGreaterThan(13);
    // Quá 90 ngày từ lúc đăng nhập thì thôi gia hạn
    await q("UPDATE app.session SET expires_at = now() + interval '3 days', created_at = now() - interval '89 days' WHERE user_id = $1", [sales.id]);
    await call();
    expect(await left()).toBeLessThan(3.01);
  });

  it("số Thu chi theo quyền; trang đang mở chỉ báo đổi khi có ghi chú / nhật ký của đúng chuyến đó", async () => {
    const d = await db(), acc = d.users.find((u) => u.role === "ACCOUNTANT")!, sales = d.users.find((u) => u.role === "SALES")!;
    expect((await shellCounts(acc)).badges["/cash"]).toBeGreaterThanOrEqual(0);
    expect((await shellCounts(sales)).badges["/cash"]).toBeUndefined();
    const [a, b] = d.bookings, key = `trip:${a.id}`, v = await watchVersion(key);
    await insertRow((await sql()).query, "internal_note", { bookingId: b.id, authorId: sales.id, body: "x" });
    expect(await watchVersion(key)).toBe(v);
    await insertRow((await sql()).query, "internal_note", { bookingId: a.id, authorId: sales.id, body: "x" });
    expect(await watchVersion(key)).not.toBe(v);
    expect(await watchVersion("trip:'; drop")).toBeUndefined();
  });
});

const files: string[] = [];
const walk = (dir: string) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(p)) files.push(p); } };
walk("src");

describe("nhãn", () => {
  it("ngày của tour chỉ dùng Ngày đến / Ngày về, không dùng Ngày đi (từng nghĩa ngược nhau giữa các màn)", () => {
    const bad = files.filter((f) => !f.includes("/lib/import/")).flatMap((f) => fs.readFileSync(f, "utf8").split("\n")
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /["`>]Ngày đi["`<]|· đi (\$\{|\{)/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
    expect(bad).toEqual([]);
  });

  it("hướng dẫn nhanh không dạy theo màn / tab đã gỡ", () => {
    expect(fs.readFileSync("src/app/(app)/help/page.tsx", "utf8")).not.toMatch(/Hôm nay|Operation notes|Activity log|giá tay/);
  });
});

describe("lỗi khi gọi action không làm văng trang", () => {

  it("nút bấm dùng useRun, form dùng guard (không useTransition / useActionState trần)", () => {
    const bare = files.filter((f) => !f.endsWith("use-run.ts") && !f.endsWith("quote-editor.tsx")).flatMap((f) => {
      const s = fs.readFileSync(f, "utf8");
      return [...(/\buseTransition\(/.test(s) ? [f] : []), ...[...s.matchAll(/useActionState(?:<[^(]*>)?\((?!guard\()/g)].map(() => f)];
    });
    expect(bare).toEqual([]);
  });
});
