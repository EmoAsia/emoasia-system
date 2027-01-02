import { beforeAll, describe, expect, it, vi } from "vitest";

/** Email công ty đổi người giữ: tài khoản cũ giữ lịch sử, người mới có tài khoản riêng */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
import { handOverEmail } from "@/app/actions/account-handover";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { retiredCode, retiredEmail } from "@/lib/domain/account-handover";
import { periodsToRates, ratePeriods } from "@/lib/domain/commission";
import type { User } from "@/lib/domain/types";
import { isSalesTeam } from "@/lib/rbac";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <R = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<R>(t, p);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
let admin: User, old: User, other: User;
const run = (by: string, u: User, o: Record<string, string> = {}) =>
  actAs(by, () => handOverEmail(u.id, {}, fd({ email: u.email, oldCode: `${u.salesCode}_Cu`, newName: "Người Mới", ...o })));

beforeAll(async () => {
  const d = await db();
  admin = d.users.find((u) => u.role === "ADMIN" && u.active)!;
  const sales = d.users.filter((u) => u.role === "SALES" && isSalesTeam(u) && u.salesCode);
  const n = (u: User) => d.requests.filter((r) => r.salesId === u.id && !r.bookingId && !["WON", "LOST"].includes(r.status)).length;
  [old, other] = [...sales].sort((a, b) => n(b) - n(a));
  expect(n(old)).toBeGreaterThan(0);
}, 120_000);

it("mã và email cho người cũ", () => {
  expect(retiredCode("sales_4", "Trần Thị Bích Đào")).toBe("sales_4_BichDao");
  expect(retiredCode(undefined, "Ai Đó")).toBe("");
  expect(retiredEmail("sales_4_BichDao", "x@y.z", new Set(["sales_4_bichdao@emoasiatravel.invalid"]))).toBe("sales_4_bichdao.2@emoasiatravel.invalid");
});

describe("đổi người giữ email", () => {
  it("chặn: không phải Quản trị, mã trùng, tài khoản Quản trị / của mình, người nhận ngoài team Sales", async () => {
    expect((await run(other.id, old)).error).toMatch(/Quản trị/);
    expect((await run(admin.id, old, { oldCode: other.salesCode! })).fieldErrors).toHaveProperty("oldCode");
    expect((await run(admin.id, admin)).error).toBeTruthy();
    const acc = (await db()).users.find((u) => u.role === "ACCOUNTANT")!;
    expect((await run(admin.id, old, { requestsTo: acc.id })).fieldErrors).toHaveProperty("requestsTo");
    expect((await db()).users.find((u) => u.id === old.id)?.email).toBe(old.email);
  });

  it("tách hai tài khoản, booking và request đã đóng ở lại, request mở + Pancake sang người mới", async () => {
    await q("INSERT INTO app.session (token_hash, user_id, method, expires_at) VALUES ('ho-test', $1, 'google', now() + interval '1 day')", [old.id]);
    await q("INSERT INTO app.pancake_staff (id, name, user_id) VALUES ('ho-staff', 'Ghế sales', $1)", [old.id]);
    const count = async (id: string) => (await q<{ open: number; closed: number; bkg: number }>(
      `SELECT (SELECT count(*)::int FROM app.request WHERE sales_id = $1 AND booking_id IS NULL AND status NOT IN ('WON','LOST')) AS open,
              (SELECT count(*)::int FROM app.request WHERE sales_id = $1 AND NOT (booking_id IS NULL AND status NOT IN ('WON','LOST'))) AS closed,
              (SELECT count(*)::int FROM app.booking WHERE sales_id = $1) AS bkg`, [id]))[0];
    const before = await count(old.id), rate = ratePeriods(old).at(-1)!;
    // người cũ nghỉ, đã đặt Đến ngày: người mới vẫn theo mức cũ, không bị 0%
    await q("UPDATE app.app_user SET rate_solo = 0, rate_pair_main = 0, rate_pair_sub = 0, rate_history = $2::jsonb WHERE id = $1", [old.id, JSON.stringify(periodsToRates([{ ...rate, from: undefined, to: "2026-07-31" }]).rateHistory)]);
    expect(await run(admin.id, old, { requestsTo: "new", moveStaff: "on" })).toMatchObject({ ok: true });
    const users = (await db()).users;
    const o = users.find((u) => u.id === old.id)!, n = users.find((u) => u.email === old.email)!;
    expect(o).toMatchObject({ name: old.name, active: false, salesCode: `${old.salesCode}_Cu` });
    expect(n).toMatchObject({ name: "Người Mới", active: true, salesCode: old.salesCode, role: old.role, teams: old.teams, rateSolo: rate.solo });
    expect([ratePeriods(n), ratePeriods(o).at(-1)?.to]).toEqual([[{ solo: rate.solo, main: rate.main, support: rate.support }], "2026-07-31"]);
    expect(n.id).not.toBe(old.id);
    expect([n.hasPassword ?? false, n.whatsapp]).toEqual([false, undefined]);
    expect(await count(old.id)).toEqual({ ...before, open: 0 });
    expect(await count(n.id)).toEqual({ open: before.open, closed: 0, bkg: 0 });
    expect((await q<{ user_id: string }>("SELECT user_id FROM app.pancake_staff WHERE id = 'ho-staff'"))[0].user_id).toBe(n.id);
    expect(await q("SELECT 1 FROM app.session WHERE user_id = $1", [old.id])).toHaveLength(0);
  });

  it("gửi lại form cũ → không tạo thêm tài khoản", async () => {
    const n = (await db()).users.length;
    expect((await run(admin.id, old)).error).toMatch(/tải lại/);
    expect((await db()).users).toHaveLength(n);
  });

  it("giao request cho sales khác: một thông báo cho cả loạt", async () => {
    const seat = (await db()).users.find((u) => u.email === old.email)!;
    expect(await run(admin.id, seat, { oldCode: `${old.salesCode}_Hai`, newName: "Người Ba", requestsTo: other.id })).toMatchObject({ ok: true });
    expect(await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND text LIKE '%của Người Mới'", [other.id])).toHaveLength(1);
    expect((await db()).requests.filter((r) => r.salesId === seat.id)).toHaveLength(0);
  });
});
