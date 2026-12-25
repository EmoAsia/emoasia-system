import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { runDailyJobs } from "@/lib/data/daily";
import { allBookingViews, CORE_TABLES, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);

describe("dữ liệu vận hành giữ trong bộ nhớ", () => {
  it("bảng nào nạp vào bộ nhớ cũng có trigger báo thay đổi (thiếu là màn hình hiện dữ liệu cũ)", async () => {
    const rows = await q<{ t: string }>("SELECT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc p ON p.oid = g.tgfoid WHERE p.proname = 'log_data_change'");
    expect(rows.map((r) => r.t).sort()).toEqual(Object.keys(CORE_TABLES).sort());
  });

  it("không ai ghi thì dùng lại nguyên bản; ghi 1 bảng thì chỉ bảng đó đọc lại, thấy ngay số mới", async () => {
    const a = await db(), va = await allBookingViews();
    expect(await db()).toBe(a);
    expect(await allBookingViews()).toBe(va);
    const b = a.bookings[0];
    await q("UPDATE app.booking SET land_tour_vn = land_tour_vn + 1 WHERE id = $1", [b.id]);
    const c = await db();
    expect(c).not.toBe(a);
    expect(c.bookings.find((x) => x.id === b.id)!.landTourVN).toBe(b.landTourVN + 1);
    expect(c.services).toBe(a.services);
    expect((await allBookingViews()).find((v) => v.booking.id === b.id)!.finance.price).not.toBe(va.find((v) => v.booking.id === b.id)!.finance.price);
  });

  it("ghi trong giao dịch: huỷ thì không đổi, xong thì thấy; 1 giao dịch chỉ báo 1 lần mỗi bảng", async () => {
    const a = await db(), s = await sql();
    await expect(s.tx(async (t) => { await t("UPDATE app.customer SET name = name || ' x'"); throw new Error("huỷ"); })).rejects.toThrow("huỷ");
    expect((await db()).customers).toBe(a.customers);
    const n = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM app.data_change WHERE tbl = 'customer'"))[0].n, before = await n();
    await s.tx(async (t) => { for (let i = 0; i < 3; i++) await t("UPDATE app.customer SET name = name || ' y'"); });
    expect(await n()).toBe(before + 1);
    expect((await db()).customers.every((c) => c.name.endsWith(" y y y"))).toBe(true);
  });

  it("cron dọn nhật ký cũ rồi vẫn nhận ra thay đổi sau đó", async () => {
    await q("UPDATE app.data_change SET at = now() - interval '3 days'");
    await runDailyJobs();
    const a = await db();
    await q("UPDATE app.customer SET name = 'Sau khi dọn' WHERE id = $1", [a.customers[0].id]);
    expect((await db()).customers.some((c) => c.name === "Sau khi dọn")).toBe(true);
  });
});
