import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  API_TOKEN_MAX_DAYS, bearerToken, claimApiToken, countActiveTokens, createApiToken, issueApiToken, listApiTokens, revokeApiToken, tokenActive, tokenPending,
  verifyApiToken,
} from "@/lib/auth/api-token";

/** Token cá nhân cho MCP (chạy trên Postgres nhúng với toàn bộ migration) */
let pg: PGlite;
let u1: string;
let u2: string;
const q = async <T,>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  u1 = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('a@x', 'A', 'SALES') RETURNING id"))[0].id;
  u2 = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('b@x', 'B', 'SALES') RETURNING id"))[0].id;
}, 60_000);

describe("header Authorization", () => {
  it("chỉ nhận Bearer emo_… đủ dài", () => {
    const t = "emo_" + "a".repeat(43);
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    expect(bearerToken(`bearer ${t} `)).toBe(t);
    expect(bearerToken(`Basic ${t}`)).toBeNull();
    expect(bearerToken("Bearer emo_short")).toBeNull();
    expect(bearerToken("Bearer xyz_" + "a".repeat(43))).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe("tạo / kiểm tra / thu hồi", () => {
  it("chỉ lưu hash; token gốc dùng được, token sai thì không", async () => {
    const { token, row } = await createApiToken(q, u1, "  Claude Desktop  ");
    expect(token.startsWith("emo_")).toBe(true);
    expect(row.name).toBe("Claude Desktop");
    expect(row.prefix).toBe(token.slice(0, 10));
    expect(await q("SELECT 1 FROM app.api_token WHERE token_hash = $1", [token])).toHaveLength(0);
    expect(await verifyApiToken(q, token)).toEqual({ tokenId: row.id, userId: u1, scope: "read" });
    expect(await verifyApiToken(q, token + "x")).toBeNull();
    const [used] = await listApiTokens(q, u1);
    expect(used.lastUsedAt).not.toBeNull();
  });

  it("hết hạn / tài khoản ngưng hoạt động → không dùng được", async () => {
    const { token, row } = await createApiToken(q, u2, "old");
    await q("UPDATE app.api_token SET expires_at = now() - interval '1 minute' WHERE id = $1", [row.id]);
    expect(await verifyApiToken(q, token)).toBeNull();
    const fresh = await createApiToken(q, u2, "new");
    await q("UPDATE app.app_user SET active = false WHERE id = $1", [u2]);
    expect(await verifyApiToken(q, fresh.token)).toBeNull();
    await q("UPDATE app.app_user SET active = true WHERE id = $1", [u2]);
    expect(await verifyApiToken(q, fresh.token)).not.toBeNull();
  });

  it("hạn dùng bị giới hạn tối đa 1 năm", async () => {
    const { row } = await createApiToken(q, u1, "long", 10_000);
    const days = (new Date(row.expiresAt).getTime() - Date.now()) / 86400_000;
    expect(Math.round(days)).toBe(API_TOKEN_MAX_DAYS);
  });

  it("thu hồi: người khác không thu hồi được token của mình; thu hồi rồi thì hết dùng", async () => {
    const { token, row } = await createApiToken(q, u1, "revoke-me");
    expect(await revokeApiToken(q, row.id, u2, u2)).toBeNull();
    const before = await countActiveTokens(q, u1);
    const r = await revokeApiToken(q, row.id, u1, u1);
    expect(r?.revokedAt).not.toBeNull();
    expect(tokenActive(r!)).toBe(false);
    expect(await verifyApiToken(q, token)).toBeNull();
    expect(await countActiveTokens(q, u1)).toBe(before - 1);
    expect(await revokeApiToken(q, row.id, u1)).toBeNull();
  });
});

describe("Quản trị cấp → người dùng nhận", () => {
  it("cấp: chờ nhận, chưa có token, chưa dùng được; chỉ người được cấp nhận được, 1 lần", async () => {
    const admin = (await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('ad@x', 'Ad', 'ADMIN') RETURNING id"))[0].id;
    const row = await issueApiToken(q, u2, "Claude Code", 30, admin);
    expect(row).toMatchObject({ userId: u2, prefix: null, claimedAt: null, validDays: 30, createdById: admin });
    expect(tokenPending(row)).toBe(true);
    const [raw] = await q<{ token_hash: string | null }>("SELECT token_hash FROM app.api_token WHERE id = $1", [row.id]);
    expect(raw.token_hash).toBeNull();

    expect(await claimApiToken(q, row.id, u1)).toBeNull();
    const got = await claimApiToken(q, row.id, u2);
    expect(got?.token.startsWith("emo_")).toBe(true);
    expect(got?.row.claimedAt).toBeTruthy();
    expect(tokenPending(got!.row)).toBe(false);
    // hạn tính từ lúc nhận
    const days = (new Date(got!.row.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect((await verifyApiToken(q, got!.token))?.userId).toBe(u2);
    expect(await claimApiToken(q, row.id, u2)).toBeNull();
  });
  it("token chờ nhận bị thu hồi / quá hạn nhận thì không nhận được", async () => {
    const a = await issueApiToken(q, u2, "x", 10, u1);
    await revokeApiToken(q, a.id, u1);
    expect(await claimApiToken(q, a.id, u2)).toBeNull();
    const b = await issueApiToken(q, u2, "y", 10, u1);
    await q("UPDATE app.api_token SET expires_at = now() - interval '1 minute' WHERE id = $1", [b.id]);
    expect(await claimApiToken(q, b.id, u2)).toBeNull();
  });
});
