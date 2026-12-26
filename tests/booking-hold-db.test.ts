import { beforeAll, describe, expect, it, vi } from "vitest";

/** Giữ chỗ (db/0187): giữ phòng / tàu trước khi khách cọc — chưa tính doanh số; tiền xác nhận hoặc bấm Chốt mới thành booking chốt */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { cancelBooking, restoreBooking } from "@/app/actions/booking-cancel";
import { confirmHold, extendHold } from "@/app/actions/booking-hold";
import * as B from "@/app/actions/bookings";
import { voidTxn } from "@/app/actions/finance";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import { closeRequests } from "@/app/actions/request-work";
import { shiftTour } from "@/app/actions/resources";
import { addFollowUp, convertToBooking, createDirectBooking, setRequestStatus } from "@/app/actions/requests";
import { allBookingViews, computeView, db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { isHolding, isReleased, isSale } from "@/lib/domain/booking-state";
import { kpiBonuses, kpiRevenue } from "@/lib/domain/commission";
import { mySalesFigures, overdueDues } from "@/lib/domain/dashboard";
import { addDays, todayISO } from "@/lib/domain/dates";
import { inTourReport } from "@/lib/domain/finance/reports";
import { opsTasks } from "@/lib/domain/ops-tasks";
import { monthFigures, requestFunnel } from "@/lib/domain/overview";
import type { User } from "@/lib/domain/types";
import { receivableList, searchBookings } from "@/lib/mcp/tools";
import { actAs } from "@/lib/session";
import { todayTasks } from "@/lib/today";
import { noInvoiceFee } from "./no-fee";

vi.setConfig({ testTimeout: 30_000 });
const T = todayISO(), M = T.slice(0, 7);
const q = async <S = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<S>(t, p);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const U = {} as Record<"manager" | "sales" | "sales2" | "ops" | "acc", User>;
let fund = "", n = 0;

const HOLD = addDays(T, 5);
const form = (o: Record<string, string> = {}) => ({
  code: `HOLD-${++n}`, customerName: "Khach Giu Cho", startDate: addDays(T, 40), endDate: addDays(T, 45), closedAt: T, adults: "2", children: "0", landTourVN: "50000000", landTourIntl: "0", airfare: "0", currency: "VND", holdUntil: HOLD, ...o,
});
async function request(status = "FOLLOW_UP", extra: Record<string, unknown> = {}) {
  const c: Record<string, unknown> = { customer_name: "Khach Giu Cho", sales_id: U.sales.id, received_at: T, status, code: `RQ-${++n}`, pax: 2, legacy_source: "2026", ...extra };
  const k = Object.keys(c);
  return (await q<{ id: string }>(`INSERT INTO app.request (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(c)))[0].id;
}
const made = async (run: () => Promise<unknown>) => {
  const e = await run().then((r) => { throw new Error(`không tạo được: ${JSON.stringify(r)}`); }, (x: Error) => x);
  const id = e.message.match(/REDIRECT \/bookings\/([0-9a-f-]{36})/)?.[1];
  if (!id) throw e;
  return id;
};
const hold = async (o: Record<string, string> = {}, r?: string) => { const id = r ?? await request(); return { r: id, b: await made(() => actAs(U.sales.id, () => convertToBooking(id, {}, fd(form(o))))) }; };
const req = async (id: string) => (await db()).requests.find((x) => x.id === id)!;
const bk = async (id: string) => (await getBooking(id))!;
const pay = (who: User, b: string, date = T) => actAs(who.id, () => B.addPayment(b, {}, fd({ date, currency: "VND", originalAmount: "15000000", kind: "DEPOSIT", accountId: fund, confirm: "on" })));
const figures = async () => {
  const d = await db(), views = await allBookingViews(T);
  return { ...mySalesFigures(views, d.requests, U.sales.id, M, T), kpi: kpiRevenue(d.bookings, U.sales.id, M), bonus: kpiBonuses(d.bookings, d.kpiTiers).get(`${U.sales.id}|${M}`) ?? 0, month: monthFigures(views, M, T), funnel: requestFunnel(d.requests, M) };
};

beforeAll(async () => {
  const d = await db();
  await noInvoiceFee();
  const pick = (role: string, team?: string) => d.users.filter((u) => u.active && u.role === role && (!team || (u.teams ?? []).includes(team as never)));
  Object.assign(U, { manager: pick("MANAGER")[0], sales: pick("SALES", "SALES")[0], sales2: pick("SALES", "SALES")[1], ops: pick("OPERATOR", "OPS")[0], acc: pick("ACCOUNTANT")[0] });
  fund = d.finAccounts.find((a) => a.active && a.currency === "VND" && !a.supplierId)!.id;
}, 120_000);

describe("tạo booking giữ chỗ", () => {
  it("từ request: request vẫn đang theo, hẹn đúng hạn giữ; không số doanh số nào đổi; cọc trên invoice theo hạn giữ", async () => {
    const before = await figures();
    const { r, b } = await hold();
    const x = await bk(b), rq = await req(r);
    expect(isHolding(x)).toBe(true);
    expect(isSale(x)).toBe(false);
    expect(rq).toMatchObject({ bookingId: b, status: "FOLLOW_UP", nextFollowUpAt: HOLD });
    const after = await figures();
    // Chỉ thêm 1 request nhận, đang mở
    expect(after).toMatchObject({ revenue: before.revenue, closed: before.closed, won: before.won, receivable: before.receivable, kpi: before.kpi, bonus: before.bonus, received: before.received + 1 });
    expect(after.month).toEqual(before.month);
    expect(after.funnel).toMatchObject({ won: before.funnel.won, cancelled: before.funnel.cancelled, open: before.funnel.open + 1 });
    const v = computeView(await db(), x);
    expect(v.commission.state).toBe("NONE");
    expect(v.finance).toMatchObject({ price: 50_000_000, receivable: 50_000_000, overdue: 0 });
    const [inv] = await q<{ installments: { part: string; dueDate: string }[] }>("SELECT installments FROM app.customer_invoice WHERE booking_id = $1", [b]);
    expect(inv.installments.find((i) => i.part === "DEPOSIT")!.dueDate).toBe(HOLD);
  });

  it("tạo tay (không qua request) cũng giữ chỗ được; ngày chốt gửi kèm bị bỏ qua", async () => {
    const b = await made(() => actAs(U.sales.id, () => createDirectBooking({}, fd({ ...form({ closedAt: addDays(T, -3) }), source: "Referral", phone: "+61 400 555 111" }))));
    const x = await bk(b);
    expect([x.holdUntil, x.closedAt]).toEqual([HOLD, T]);
    expect((await req(x.requestId!)).status).toBe("CONTACTED");
  });

  it("hạn giữ trước hôm nay / sau ngày đến: báo ở ô hạn giữ", async () => {
    const r = await request();
    for (const holdUntil of [addDays(T, -1), addDays(T, 41)])
      expect((await actAs(U.sales.id, () => convertToBooking(r, {}, fd(form({ holdUntil }))))).fieldErrors?.holdUntil).toBeTruthy();
    expect((await req(r)).bookingId).toBeUndefined();
  });

  it("request đã đóng / mới: có booking giữ chỗ thì mở lại, chưa phải Đã chốt", async () => {
    const lost = await request("LOST", { lost_code: "PRICE", lost_at: T });
    await hold({}, lost);
    expect(await req(lost)).toMatchObject({ status: "CONTACTED", nextFollowUpAt: HOLD });
    expect((await req(lost)).lostCode).toBeUndefined();
  });
});

describe("hết giữ chỗ", () => {
  it("bấm Chốt: ngày chốt hôm nay, request Đã chốt, tính doanh số; bấm lần nữa báo hết giữ chỗ", async () => {
    const { r, b } = await hold();
    await q("UPDATE app.booking SET closed_at = $2 WHERE id = $1", [b, addDays(T, -20)]);
    const before = await figures();
    expect((await actAs(U.sales2.id, () => confirmHold(b))).error).toMatch(/quyền/);
    expect((await actAs(U.ops.id, () => confirmHold(b))).error).toMatch(/quyền/);
    expect(await actAs(U.sales.id, () => confirmHold(b))).toEqual({ ok: true });
    const x = await bk(b);
    expect([x.holdUntil, x.closedAt]).toEqual([undefined, T]);
    expect(await req(r)).toMatchObject({ status: "WON" });
    const after = await figures();
    expect([after.revenue - before.revenue, after.closed - before.closed, after.won - before.won, after.kpi - before.kpi]).toEqual([50_000_000, 1, 1, 50_000_000]);
    expect((await actAs(U.sales.id, () => confirmHold(b))).error).toMatch(/không còn giữ chỗ/);
  });

  it("sales báo tiền: vẫn giữ chỗ; Kế toán xác nhận: tự chốt theo ngày tiền về", async () => {
    const { r, b } = await hold();
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS', ops_owner_id = $2 WHERE id = $1", [b, U.ops.id]);
    const paidOn = addDays(T, -1);
    expect(await pay(U.sales, b, paidOn)).toMatchObject({ ok: true });
    expect(isHolding(await bk(b))).toBe(true);
    const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
    await actAs(U.acc.id, () => confirmCustomerPayments([{ id, accountId: fund }]));
    const x = await bk(b);
    expect([x.holdUntil, x.closedAt, (await req(r)).status]).toEqual([undefined, paidOn, "WON"]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM app.notification WHERE booking_id = $1 AND user_id = $2 AND text LIKE 'Khách đã trả tiền%'", [b, U.ops.id]))[0].n).toBe(1);
  });

  it("Kế toán ghi tiền thẳng cũng chốt luôn", async () => {
    const { b } = await hold();
    expect(await pay(U.acc, b)).toMatchObject({ ok: true });
    expect(isSale(await bk(b))).toBe(true);
  });
});

describe("huỷ khoản tiền đã làm booking tự chốt", () => {
  it("ghi nhầm booking rồi huỷ: trở lại giữ chỗ, hết tính doanh số; ghi lại thì chốt lại", async () => {
    const before = await figures();
    const { r, b } = await hold({}, await request("FOLLOW_UP", { quote_sent_at: T }));
    await pay(U.acc, b);
    expect((await figures()).closed).toBe(before.closed + 1);
    const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
    expect(await actAs(U.acc.id, () => voidTxn({ id }, "Nhầm booking"))).toMatchObject({ ok: true });
    expect((await bk(b)).holdUntil).toBe(HOLD);
    expect(await req(r)).toMatchObject({ status: "FOLLOW_UP", nextFollowUpAt: HOLD });
    const after = await figures();
    expect([after.revenue, after.closed, after.won, after.kpi]).toEqual([before.revenue, before.closed, before.won, before.kpi]);
    await pay(U.acc, b);
    expect([isSale(await bk(b)), (await req(r)).status]).toEqual([true, "WON"]);
  });

  it("còn khoản khác đã xác nhận, hoặc sales đã bấm Chốt: giữ nguyên booking chốt", async () => {
    const two = await hold();
    await pay(U.acc, two.b);
    await pay(U.acc, two.b);
    const chot = await hold();
    await actAs(U.sales.id, () => confirmHold(chot.b));
    await pay(U.acc, chot.b);
    for (const { b, r } of [two, chot]) {
      const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
      expect(await actAs(U.acc.id, () => voidTxn({ id }, "Nhầm"))).toMatchObject({ ok: true });
      expect([isSale(await bk(b)), (await req(r)).status]).toEqual([true, "WON"]);
    }
  });
});

describe("bấm cùng lúc (song song thật khi chạy trên Postgres)", () => {
  it("Chốt, gia hạn và xác nhận tiền cùng lúc: chốt đúng một lần, request Đã chốt", async () => {
    for (let i = 0; i < 4; i++) {
      const { r, b } = await hold();
      await pay(U.sales, b);
      const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
      await Promise.all([
        actAs(U.sales.id, () => confirmHold(b)), actAs(U.manager.id, () => confirmHold(b)), actAs(U.sales.id, () => extendHold(b, {}, fd({ holdUntil: addDays(T, 9) }))),
        actAs(U.acc.id, () => confirmCustomerPayments([{ id, accountId: fund }])),
      ]);
      expect([(await bk(b)).holdUntil, (await req(r)).status]).toEqual([undefined, "WON"]);
      expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM app.audit_log WHERE entity_id = $1 AND action = 'hold_close'", [b]))[0].n).toBe(1);
    }
  });
  it("huỷ và xác nhận tiền cùng lúc: booking huỷ thì không tự thành chốt", async () => {
    const { b } = await hold();
    await pay(U.sales, b);
    const id = (await db()).finTxns.find((t) => t.bookingId === b)!.id;
    await Promise.all([actAs(U.sales.id, () => cancelBooking(b, {}, fd({ reason: "PLAN", fee: "0" }))), actAs(U.acc.id, () => confirmCustomerPayments([{ id, accountId: fund }]))]);
    const x = await bk(b);
    expect([x.status, isSale(x)]).toEqual(["CANCELLED", false]);
    // Khôi phục: tiền đã vào nên là booking chốt
    expect(await actAs(U.sales.id, () => restoreBooking(b))).toMatchObject({ ok: true });
    expect(isSale(await bk(b))).toBe(true);
  });
});

describe("gia hạn, nhả chỗ, khôi phục", () => {
  it("gia hạn: hẹn của request và hạn cọc invoice nháp dời theo; không lùi quá khứ, không quá ngày đến", async () => {
    const { r, b } = await hold();
    const to = addDays(T, 12);
    expect((await actAs(U.sales.id, () => extendHold(b, {}, fd({ holdUntil: addDays(T, -1) })))).fieldErrors?.holdUntil).toBeTruthy();
    expect((await actAs(U.sales.id, () => extendHold(b, {}, fd({ holdUntil: addDays(T, 60) })))).fieldErrors?.holdUntil).toBeTruthy();
    expect(await actAs(U.sales.id, () => extendHold(b, {}, fd({ holdUntil: to })))).toEqual({ ok: true });
    expect((await bk(b)).holdUntil).toBe(to);
    expect((await req(r)).nextFollowUpAt).toBe(to);
    const [inv] = await q<{ installments: { part: string; dueDate: string }[] }>("SELECT installments FROM app.customer_invoice WHERE booking_id = $1", [b]);
    expect(inv.installments.find((i) => i.part === "DEPOSIT")!.dueDate).toBe(to);
  });

  it("dời ngày đến sớm hơn hạn giữ (điều hành dời tour): hạn giữ, hẹn của request, hạn cọc lùi theo ngày đến", async () => {
    const { r, b } = await hold({ holdUntil: addDays(T, 20) });
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS', ops_owner_id = $2 WHERE id = $1", [b, U.ops.id]);
    const start = addDays(T, 10);
    expect(await actAs(U.ops.id, () => shiftTour(b, {}, fd({ newStart: start })))).toMatchObject({ ok: true });
    expect(await bk(b)).toMatchObject({ startDate: start, holdUntil: start });
    expect((await req(r)).nextFollowUpAt).toBe(start);
    const [inv] = await q<{ installments: { part: string; dueDate: string }[] }>("SELECT installments FROM app.customer_invoice WHERE booking_id = $1", [b]);
    expect(inv.installments.find((i) => i.part === "DEPOSIT")!.dueDate <= start).toBe(true);
  });

  it("đang giữ: không đóng request, không hoàn tất tour; vẫn ghi follow-up", async () => {
    const { r, b } = await hold();
    expect((await actAs(U.sales.id, () => setRequestStatus(r, {}, fd({ status: "LOST", lostCode: "PRICE" })))).error).toMatch(/giữ chỗ/);
    expect((await actAs(U.sales.id, () => setRequestStatus(r, {}, fd({ status: "WON" })))).error).toMatch(/giữ chỗ/);
    expect((await actAs(U.sales.id, () => addFollowUp(r, {}, fd({ date: T, feedback: "Thôi", outcome: "LOST", lostCode: "PRICE" })))).error).toMatch(/giữ chỗ/);
    expect((await actAs(U.sales.id, () => closeRequests([r], { lostCode: "PRICE" }))).error).toBeTruthy();
    expect(await actAs(U.sales.id, () => addFollowUp(r, {}, fd({ date: T, feedback: "Hẹn chuyển khoản", outcome: "CONTINUE", nextFollowUpAt: addDays(T, 2) })))).toEqual({ ok: true });
    await q("UPDATE app.booking SET ops_status = 'IN_PROGRESS', ops_owner_id = $2 WHERE id = $1", [b, U.ops.id]);
    await q("INSERT INTO app.ops_service (booking_id, category, description, unit_price, quantity, status) VALUES ($1, 'HOTEL', 'KS', 1000000, 1, 'BOOKED')", [b]);
    expect((await actAs(U.ops.id, () => B.completeOps(b))).error).toMatch(/giữ chỗ/);
  });

  it("huỷ lúc đang giữ = nhả chỗ: request theo tiếp hôm nay, đóng được; khôi phục thì giữ chỗ lại", async () => {
    const before = await figures();
    const { r, b } = await hold();
    expect(await actAs(U.sales.id, () => cancelBooking(b, {}, fd({ reason: "NO_PAYMENT", fee: "0" })))).toEqual({ ok: true });
    expect(isReleased(await bk(b))).toBe(true);
    expect(await req(r)).toMatchObject({ status: "FOLLOW_UP", nextFollowUpAt: T });
    // Chưa từng chốt nên không vào ô "chốt rồi huỷ"
    expect((await figures()).funnel).toMatchObject({ won: before.funnel.won, cancelled: before.funnel.cancelled, open: before.funnel.open + 1 });
    expect(await actAs(U.sales.id, () => setRequestStatus(r, {}, fd({ status: "LOST", lostCode: "PRICE" })))).toMatchObject({ ok: true });
    expect(await actAs(U.sales.id, () => restoreBooking(b))).toMatchObject({ ok: true });
    expect(isHolding(await bk(b))).toBe(true);
    expect(await req(r)).toMatchObject({ status: "CONTACTED", nextFollowUpAt: HOLD });
  });

  it("chuyển sales lúc đang giữ: request đi cùng", async () => {
    const { r, b } = await hold();
    const x = await bk(b);
    const f = { code: x.code, customerName: x.customerName, startDate: x.startDate, endDate: x.endDate, closedAt: x.closedAt, adults: "2", children: "0", landTourVN: String(x.landTourVN), landTourIntl: "0", airfare: "0", currency: "VND", salesId: U.sales2.id };
    expect(await actAs(U.manager.id, () => B.updateBooking(b, {}, fd(f)))).toMatchObject({ ok: true });
    expect((await req(r)).salesId).toBe(U.sales2.id);
  });
});

describe("quá hạn giữ", () => {
  it("việc cho sales và điều hành, không phải công nợ; khách đã báo trả thì thôi nhắc", async () => {
    const { r, b } = await hold();
    await q("UPDATE app.booking SET hold_until = $2, ops_status = 'IN_PROGRESS', ops_owner_id = $3 WHERE id = $1", [b, addDays(T, -2), U.ops.id]);
    await q("UPDATE app.request SET next_follow_up_at = $2 WHERE id = $1", [r, addDays(T, -2)]);
    await q("UPDATE app.customer_invoice SET installments = (SELECT jsonb_agg(CASE WHEN x->>'part' = 'DEPOSIT' THEN x || jsonb_build_object('dueDate', $2::text) ELSE x END) FROM jsonb_array_elements(installments) x) WHERE booking_id = $1", [b, addDays(T, -2)]);
    await q("INSERT INTO app.ops_service (booking_id, category, description, unit_price, quantity, status, supplier_name) VALUES ($1, 'HOTEL', 'KS', 1000000, 1, 'ON_HOLD', 'KS Giữ')", [b]);
    const tasks = async () => {
      const d = await db(), v = computeView(d, await bk(b));
      const sales = todayTasks({ user: U.sales, today: T, requests: [await req(r)], bookings: [v.booking], finance: new Map([[b, v.finance]]) }).map((t) => t.kind);
      const ops = opsTasks([{ booking: v.booking, services: d.services.filter((s) => s.bookingId === b), deadlines: [], awaiting: v.finance.awaiting > 0 }], T).map((t) => t.kind);
      return { sales, ops, overdue: overdueDues([v]).count, report: inTourReport(v.booking, v.finance, T) };
    };
    const t = await tasks();
    expect(t.sales.filter((k) => k !== "send_to_ops")).toEqual(["hold"]);
    expect(t.ops).toContain("RELEASE");
    expect([t.overdue, t.report]).toEqual([0, false]);
    await pay(U.sales, b);
    const w = await tasks();
    expect([w.sales.includes("hold"), w.ops.includes("RELEASE")]).toEqual([false, false]);
  });

  it("AI (MCP): ghi rõ đang giữ chỗ, không nằm trong công nợ", async () => {
    const { b } = await hold();
    const c = { user: U.manager, d: await db(), today: T, baseUrl: "http://x" } as Parameters<typeof searchBookings>[0];
    const x = await bk(b);
    expect(searchBookings(c, { query: x.bookingNo }).results[0]).toMatchObject({ holdUntil: HOLD, status: expect.stringMatching(/^Giữ chỗ/) });
    expect(receivableList(c, { limit: 100 }).results.some((y) => y.bookingNo === x.bookingNo)).toBe(false);
  });
});
