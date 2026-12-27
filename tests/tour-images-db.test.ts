import { createServer } from "node:http";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Kho ảnh tour (docs/IMAGES.md): quyền, thu nhỏ, chép từ link, dán hình lẫn chữ */
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
const me = vi.hoisted(() => ({ user: undefined as unknown }));
vi.mock("@/lib/session", async (load) => ({ ...(await load<object>()), currentUser: async () => me.user }));
import { POST } from "@/app/api/tour-images/route";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { pastedImages } from "@/lib/domain/pasted-images";
import type { User } from "@/lib/domain/types";
import { storageUrl } from "@/lib/tour-images";

vi.setConfig({ testTimeout: 30_000 });
let users: User[] = [];
const as = (role: string) => { me.user = users.find((u) => u.role === role && u.active !== false); };
const pic = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
const send = (x: Record<string, Buffer | string>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(x)) if (typeof v === "string") body.set(k, v); else body.set(k, new File([new Uint8Array(v)], "a.png", { type: "image/png" }));
  return POST(new Request("http://t/api/tour-images", { method: "POST", body }) as never);
};
/** Supabase Storage giả */
const got: { path: string; key?: string; type?: string; data: Buffer }[] = [];
let status = 200;

beforeAll(async () => {
  users = (await db()).users;
  const srv = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (x) => parts.push(x)).on("end", () => {
      got.push({ path: req.url!, key: req.headers.apikey as string, type: req.headers["content-type"], data: Buffer.concat(parts) });
      res.writeHead(status).end("{}");
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  process.env.SUPABASE_URL = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
  return () => { srv.close(); delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SECRET_KEY; };
}, 120_000);
afterEach(() => { status = 200; got.length = 0; process.env.SUPABASE_SECRET_KEY = "sb_secret_test"; });

describe("tải ảnh lên", () => {
  it("chưa đăng nhập / điều hành / marketing không thêm được", async () => {
    me.user = undefined;
    expect((await send({ file: await pic(300, 300) })).status).toBe(401);
    for (const r of ["OPERATOR", "MARKETING"]) { as(r); expect(me.user).toBeTruthy(); expect((await send({ file: await pic(300, 300) })).status).toBe(403); }
    expect(got).toHaveLength(0);
  });

  it("sales: thu còn 1600px, thành JPG nền trắng, ghi nhật ký; cùng ảnh thì cùng link", async () => {
    as("SALES");
    const r = await send({ file: await pic(3200, 1600) });
    const { url } = await r.json();
    expect(r.status).toBe(200);
    expect(url).toMatch(/\/storage\/v1\/object\/public\/tour-images\/[0-9a-f]{40}\.jpg$/);
    expect(got[0]).toMatchObject({ key: "sb_secret_test", type: "image/jpeg" });
    expect(url).toBe(`${process.env.SUPABASE_URL}${got[0].path.replace("/object/", "/object/public/")}`);
    const m = await sharp(got[0].data).metadata();
    expect([m.format, m.width, m.height]).toEqual(["jpeg", 1600, 800]);
    expect((await sharp(got[0].data).stats()).channels[0].min).toBe(255);
    expect((await (await send({ file: await pic(3200, 1600) })).json()).url).toBe(url);
    const log = await (await sql()).query("SELECT 1 FROM app.audit_log WHERE entity = 'tour_image' AND detail->>'url' = $1", [url]);
    expect(log).toHaveLength(2);
  });

  it("file hỏng, ảnh quá nhỏ, kho lỗi, chưa có khoá: báo rõ, không trả link", async () => {
    as("SALES");
    expect((await (await send({ file: Buffer.from("không phải ảnh") })).json()).error).toMatch(/Không mở được/);
    expect((await (await send({ file: await pic(20, 20) })).json()).error).toMatch(/quá nhỏ/);
    status = 403;
    expect((await (await send({ file: await pic(300, 300) })).json()).error).toMatch(/Chưa lưu được/);
    delete process.env.SUPABASE_SECRET_KEY;
    expect((await (await send({ file: await pic(300, 300) })).json()).error).toMatch(/chưa cài đặt/);
  });

  it("link: không vào mạng nội bộ, không nhận http", async () => {
    as("SALES");
    expect((await send({ url: "https://127.0.0.1/a.jpg" })).status).toBe(422);
    expect((await send({ url: "http://a.test/a.jpg" })).status).toBe(400);
    expect(got).toHaveLength(0);
  });
});

describe("địa chỉ Supabase", () => {
  const ref = "abcdefghijklmnopqrst";
  it.each([
    [{ DATABASE_URL: `postgres://emo_app.${ref}:p%40x@aws-0-ap.pooler.supabase.com:6543/postgres` }, `https://${ref}.supabase.co`],
    [{ DATABASE_URL: `postgres://postgres:x@db.${ref}.supabase.co:5432/postgres` }, `https://${ref}.supabase.co`],
    [{ SUPABASE_URL: "https://img.example.com/", DATABASE_URL: "x" }, "https://img.example.com"],
    [{ DATABASE_URL: "postgres://postgres:x@localhost/postgres" }, undefined],
    [{}, undefined],
  ])("%#", (env, out) => expect(storageUrl(env)).toBe(out));
});

describe("dán đoạn có hình", () => {
  it("Google Docs: lấy link; bỏ trùng và icon nhỏ", () => {
    expect(pastedImages(`<p>Day 1</p><img src="https://lh7-rt.googleusercontent.com/a?x=1&amp;y=2" width="602" height="401"><img src="https://lh7-rt.googleusercontent.com/a?x=1&amp;y=2"><img width="1" height="1" src="https://t.test/p.gif">`))
      .toEqual({ links: ["https://lh7-rt.googleusercontent.com/a?x=1&y=2"], lost: 0 });
  });
  it("Word: hình file:/// không đọc được → đếm để báo, không đếm hai lần", () => {
    expect(pastedImages(`<!--[if gte vml 1]><v:shape><v:imagedata src="file:///C:/a.png"/></v:shape><img src="file:///C:/a.png"><![endif]--><![if !vml]><img width=602 height=401 src="file:///C:/Users/a/image001.png"><![endif]>`)).toEqual({ links: [], lost: 1 });
  });
  it("chữ thường", () => expect(pastedImages("")).toEqual({ links: [], lost: 0 }));
});
