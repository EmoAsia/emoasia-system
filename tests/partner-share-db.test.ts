import { beforeAll, describe, expect, it, vi } from "vitest";

/** Đại lý ăn chia (db/0212): giá booking = chi phí + % công ty × lãi, dòng đại lý trả, công nợ hai đầu — chạy trên PGlite */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, forbidWhileImpersonating: async () => undefined, actingUserId: () => undefined }));
import { patchServices, updateBooking } from "@/app/actions/bookings";
import { updateCustomer } from "@/app/actions/customers";
import { createDirectBooking } from "@/app/actions/requests";
import { assertPayable } from "@/lib/data/pay-guard";
import { isGuideLine } from "@/lib/domain/finance/guide";
import { computeView, db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const today = todayISO(), start = addDays(today, 30);
const book = async (id: string) => (await db()).bookings.find((b) => b.id === id)!;
const fin = async (id: string) => computeView(await db(), await book(id), today).finance;
const FORM = { customerName: "Mr. Chia", source: "Email", adults: 2, children: 0, landTourVN: 0, landTourIntl: 0, airfare: 0, currency: "VND", closedAt: today, startDate: start, endDate: addDays(start, 3), channel: "B2B" };
let n = 0, agency = "";
const make = async (o: Record<string, unknown>) => {
  const r = await createDirectBooking({}, fd({ ...FORM, code: `CHIA-${++n}`, partnerId: agency, ...o })).catch((e) => String(e.digest));
  if (typeof r !== "string") throw new Error(JSON.stringify(r));
  return /([0-9a-f-]{36})/.exec(r)![1];
};
const service = async (bookingId: string, unitPrice: number, o: Record<string, unknown> = {}) =>
  insertRow((await sql()).query, "ops_service", { bookingId, category: "HOTEL", description: "Khách sạn", supplierId: (await db()).suppliers[0].id, supplierName: "KS", unitPrice, quantity: 1, status: "BOOKED", ...o });

beforeAll(async () => {
  const d = await db();
  S.user = d.users.find((u) => u.role === "ADMIN") as User;
  agency = d.customers.find((c) => c.sharePct === 40)!.id;
}, 120_000);

describe("đại lý ăn chia", () => {
  it("số nhập khớp ba tour đã chốt tay", async () => {
    for (const [cost, sell, price] of [[8_825_000, 10_575_000, 9_525_000], [18_950_009, 23_760_000, 20_874_005], [6_145_000, 7_180_000, 6_559_000]]) {
      const id = await make({ partnerSell: sell });
      await service(id, cost);
      expect(await book(id)).toMatchObject({ sharePct: 40, partnerSell: sell, landTourVN: price });
    }
  });
  it("giá chạy theo chi phí, dừng khi hoàn tất; không lập sẵn invoice, không báo margin thấp", async () => {
    const id = await make({ partnerSell: 10_000_000 });
    expect((await book(id)).landTourVN).toBe(4_000_000);
    expect((await db()).customerInvoices.some((x) => x.bookingId === id)).toBe(false);
    const s = await service(id, 9_500_000);
    expect((await book(id)).landTourVN).toBe(9_700_000);
    expect((await fin(id)).marginFlag).toBeNull();
    await q("UPDATE app.ops_service SET status = 'CANCELLED' WHERE id = $1", [s]);
    expect((await book(id)).landTourVN).toBe(4_000_000);
    await q("UPDATE app.booking SET ops_status = 'COMPLETED' WHERE id = $1", [id]);
    await service(id, 5_000_000);
    expect((await book(id)).landTourVN).toBe(4_000_000);
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS' WHERE id = $1", [id]);
    expect((await book(id)).landTourVN).toBe(7_000_000);
  });
  it("booking USD quy theo tỷ giá booking", async () => {
    const id = await make({ partnerSell: 1000, currency: "USD", fxRate: 25_000 });
    await service(id, 15_000_000);
    expect((await book(id)).landTourVN).toBe(760);
  });
  it("đại lý trả NCC: vẫn là chi phí, hết nợ NCC, trừ vào số đại lý phải chuyển, không trả lần hai", async () => {
    const id = await make({ partnerSell: 10_000_000 });
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS' WHERE id = $1", [id]);
    const [a, b] = [await service(id, 3_000_000), await service(id, 2_000_000)];
    expect(await fin(id)).toMatchObject({ price: 7_000_000, supplierDue: 5_000_000, receivable: 7_000_000 });
    expect(await patchServices(id, [a, b], { partnerPaid: true })).toMatchObject({ count: 2 });
    expect(await fin(id)).toMatchObject({ price: 7_000_000, cost: 5_000_000, profit: 2_000_000, supplierDue: 0, receivable: 2_000_000, partnerPaid: 5_000_000, credited: 0 });
    await expect((await sql()).tx((t) => assertPayable(t, [{ serviceId: a, amount: 1 }]))).rejects.toThrow(/đại lý trả/);
    expect(await patchServices(id, [b], { partnerPaid: false })).toMatchObject({ count: 1 });
    expect(await fin(id)).toMatchObject({ supplierDue: 2_000_000, receivable: 4_000_000 });
  });
  it("dòng của guide mà đại lý trả: guide không còn giữ tiền cho dòng đó", async () => {
    const id = await make({ partnerSell: 10_000_000 });
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS' WHERE id = $1", [id]);
    const guide = (await db()).resources.find((r) => r.kind === "GUIDE")!.id;
    const g = await service(id, 1_000_000, { category: "GUIDE", supplierId: null, resourceId: guide });
    expect(await patchServices(id, [g], { partnerPaid: true })).toMatchObject({ count: 1 });
    const s = (await db()).services.find((x) => x.id === g)!;
    expect(isGuideLine(s)).toBe(false);
  });
  it("sửa booking: form không có ô giá bán thì giữ; để trống = nhập thẳng số đã chia; bỏ đại lý thì hết chia", async () => {
    const id = await make({ partnerSell: 10_000_000 });
    const { code } = await book(id), form = { ...FORM, code, landTourVN: 4_000_000 };
    expect(await updateBooking(id, {}, fd({ ...form, partnerId: agency }))).toMatchObject({ ok: true });
    expect((await book(id)).partnerSell).toBe(10_000_000);
    expect(await updateBooking(id, {}, fd({ ...form, partnerId: agency, partnerSell: "", landTourVN: 5_000_000 }))).toMatchObject({ ok: true });
    expect(await book(id)).toMatchObject({ landTourVN: 5_000_000, sharePct: 40 });
    expect((await book(id)).partnerSell).toBeUndefined();
    expect(await updateBooking(id, {}, fd({ ...form, channel: "B2C" }))).toMatchObject({ ok: true });
    expect((await book(id)).sharePct).toBeUndefined();
  });
  it("đổi % ở hồ sơ chỉ áp cho booking gắn sau; % ngoài 1–100 bị chặn", async () => {
    const old = await make({ partnerSell: 1_000_000 }), name = (await db()).customers.find((c) => c.id === agency)!.name;
    expect((await updateCustomer(agency, {}, fd({ name, agency: "1", sharePct: "140" }))).fieldErrors).toHaveProperty("sharePct");
    expect(await updateCustomer(agency, {}, fd({ name, agency: "1", sharePct: "50" }))).toMatchObject({ ok: true });
    const now = await make({ partnerSell: 1_000_000 });
    expect([(await book(old)).landTourVN, (await book(now)).landTourVN]).toEqual([400_000, 500_000]);
    expect(await updateCustomer(agency, {}, fd({ name, agency: "1", note: "x" }))).toMatchObject({ ok: true });
    expect((await db()).customers.find((c) => c.id === agency)!.sharePct).toBe(50);
  });
});
