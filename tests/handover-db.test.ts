import { beforeAll, describe, expect, it, vi } from "vitest";

/** Bàn giao việc: chuyển sales chính của booking, nhắc việc còn dở khi khoá tài khoản */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
import { updateBooking } from "@/app/actions/bookings";
import { saveUser } from "@/app/actions/settings";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { openWork, openWorkText } from "@/lib/domain/open-work";
import type { Booking, Role, User } from "@/lib/domain/types";
import { isSalesTeam } from "@/lib/rbac";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 30_000 });
const q = async <R = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<R>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) f.set(k, String(v)); return f; };
const by = async (role: Role) => (await db()).users.find((u) => u.role === role && u.active)!;
const form = (b: Booking, o: Record<string, unknown> = {}) => fd({ code: b.code, customerName: b.customerName, startDate: b.startDate, endDate: b.endDate, closedAt: b.closedAt, adults: b.adults, children: b.children ?? 0, landTourVN: b.landTourVN ?? 0, landTourIntl: b.landTourIntl ?? 0, airfare: b.airfare ?? 0, currency: b.currency ?? "VND", fxRate: b.fxRate ?? 1, supportSalesId: b.supportSalesId ?? "", ...o });
const now = async (id: string) => (await db()).bookings.find((x) => x.id === id)!;
let b: Booking, from: User, to: User;

beforeAll(async () => {
  const d = await db();
  const sales = d.users.filter((u) => u.role === "SALES" && isSalesTeam(u));
  b = d.bookings.find((x) => x.status !== "CANCELLED" && x.opsStatus !== "COMPLETED" && x.requestId && !x.commissionSnapshot && sales.some((s) => s.id === x.salesId))!;
  from = sales.find((s) => s.id === b.salesId)!;
  to = sales.find((s) => s.id !== b.salesId)!;
}, 120_000);

describe("chuyển sales chính", () => {
  it("sales không tự chuyển được; không gửi ô này thì giữ nguyên", async () => {
    expect((await actAs(from.id, () => updateBooking(b.id, {}, form(b, { salesId: to.id })))).fieldErrors).toHaveProperty("salesId");
    expect(await actAs(from.id, () => updateBooking(b.id, {}, form(b)))).toMatchObject({ ok: true });
    expect((await now(b.id)).salesId).toBe(from.id);
  });

  it("quản lý bán hàng chuyển: cả hai được báo; người mới đang là sales hỗ trợ thì bỏ vai hỗ trợ", async () => {
    const m = await by("SALES_MANAGER");
    await q("UPDATE app.booking SET support_sales_id = $2 WHERE id = $1", [b.id, to.id]);
    expect(await actAs(m.id, () => updateBooking(b.id, {}, form(b, { salesId: to.id, supportSalesId: to.id })))).toMatchObject({ ok: true });
    const x = await now(b.id);
    expect([x.salesId, x.supportSalesId]).toEqual([to.id, undefined]);
    const links = await q<{ user_id: string; booking_id: string | null }>("SELECT user_id, booking_id FROM app.notification WHERE request_id = $1 AND text LIKE '%chuyển booking%'", [b.requestId]);
    expect(links.find((r) => r.user_id === from.id)?.booking_id).toBeNull(); // người cũ hết quyền mở booking
    expect(links.find((r) => r.user_id === to.id)?.booking_id).toBe(b.id);
    const told = (await q<{ user_id: string }>("SELECT user_id FROM app.notification WHERE request_id = $1 AND text LIKE '%chuyển booking%'", [b.requestId])).map((r) => r.user_id).sort();
    expect(told).toEqual([from.id, to.id].sort());
  });

  it("form mở từ trước khi chuyển: lưu ghi chú không đảo ngược; đổi sales thì báo tải lại", async () => {
    const m = await by("SALES_MANAGER");
    // Giá trị lúc mở form: sales chính còn là người cũ
    const was = JSON.stringify({ ...Object.fromEntries(form(b)), salesId: from.id, supportSalesId: undefined });
    expect(await actAs(m.id, () => updateBooking(b.id, {}, form(b, { supportSalesId: "", salesId: from.id, note: "ghi chú", was })))).toMatchObject({ ok: true });
    expect(await now(b.id)).toMatchObject({ salesId: to.id, note: "ghi chú" });
    expect((await actAs(m.id, () => updateBooking(b.id, {}, form(b, { supportSalesId: "", salesId: m.id, was })))).fieldErrors?.salesId).toMatch(/người khác đổi/);
  });

  it("tour đã hoàn tất hoặc người ngoài team Sales → không chuyển", async () => {
    const m = await by("SALES_MANAGER"), acc = await by("ACCOUNTANT"), x = await now(b.id);
    expect((await actAs(m.id, () => updateBooking(b.id, {}, form(x, { salesId: acc.id })))).fieldErrors).toHaveProperty("salesId");
    await q("UPDATE app.booking SET ops_status = 'COMPLETED' WHERE id = $1", [b.id]);
    expect((await actAs(m.id, () => updateBooking(b.id, {}, form(x, { salesId: from.id })))).fieldErrors).toHaveProperty("salesId");
    await q("UPDATE app.booking SET ops_status = $2, commission_snapshot = '{\"profit\":100}' WHERE id = $1", [b.id, b.opsStatus]); // booking import đã chốt hoa hồng
    expect((await actAs(m.id, () => updateBooking(b.id, {}, form(x, { salesId: from.id })))).fieldErrors).toHaveProperty("salesId");
    await q("UPDATE app.booking SET commission_snapshot = NULL WHERE id = $1", [b.id]);
  });
});

it("khoá người còn việc → nhắc số việc cần chuyển", async () => {
  const d = await db(), admin = await by("ADMIN");
  const text = openWorkText(openWork(to.id, d, b.startDate));
  expect(text).toMatch(/booking đang phụ trách bán/);
  const f = fd({ name: to.name, email: to.email, role: to.role, rateSolo: 8, ratePairMain: 5, ratePairSub: 3, kpiTarget: 1000000, google: "on", team_SALES: "on" });
  expect((await actAs(admin.id, () => saveUser(to.id, {}, f))).notice).toMatch(/chuyển cho người khác/);
});
