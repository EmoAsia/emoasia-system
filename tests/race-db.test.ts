import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Nhiều người thao tác cùng lúc. Chạy được trên PGlite (1 kết nối — không song song thật) và trên Postgres thật:
 * `DATABASE_URL=postgres://… DEMO_SEED=1 npx vitest run tests/race-db.test.ts` (Postgres local bật ssl, đã chạy db/*.sql, KHÔNG phải production).
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as GS from "@/app/actions/guide-settle";
import { createLeadFromChat } from "@/app/actions/leads";
import * as IV from "@/app/actions/invoice";
import * as OD from "@/app/actions/ops-docs";
import * as OP from "@/app/actions/ops-pending";
import * as PC from "@/app/actions/payment-confirm";
import * as RF from "@/app/actions/refunds";
import * as PG from "@/app/actions/program";
import * as QT from "@/app/actions/quotes";
import * as RW from "@/app/actions/request-work";
import * as RQ from "@/app/actions/requests";
import * as TS from "@/app/actions/tour-settle";
import { insertRow } from "@/lib/data/rows";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const insert = async (t: Parameters<typeof insertRow>[1], v: Record<string, unknown>) => insertRow((await sql()).query, t, v);
/** redirect() = thành công; lỗi khác giữ nguyên để thấy deadlock / văng */
const run = (p: Promise<unknown>) => p.then((r) => r as { error?: string; ok?: boolean }, (e: { digest?: string }) => { if (e.digest?.startsWith("NEXT_REDIRECT")) return { ok: true } as { error?: string; ok?: boolean }; throw e; });
let U: Record<"admin" | "acc", User>, sup = "", guide = "", fund = "", n = 0;
const booking = (o: Record<string, unknown> = {}) => insert("booking", { code: `RACE-${++n}-TEST`, customerName: "Khach", salesId: U.admin.id, adults: 2, closedAt: "2026-12-01", startDate: "2027-03-01", endDate: "2027-03-05", opsStatus: "IN_PROGRESS", opsOwnerId: U.admin.id, landTourVN: 20_000_000, currency: "VND", fxRate: 1, ...o });
const service = (bookingId: string, o: Record<string, unknown> = {}) => insert("ops_service", { bookingId, category: "HOTEL", description: "KS", supplierId: sup, supplierName: "NCC", status: "BOOKED", unitPrice: 1_000_000, quantity: 1, date: "2027-03-01", checkOut: "2027-03-02", ...o });

beforeAll(async () => {
  const d = await db();
  U = { admin: d.users.find((u) => u.role === "ADMIN")!, acc: d.users.find((u) => u.role === "ACCOUNTANT")! };
  sup = await insert("supplier", { name: "ZZ Race NCC" });
  guide = d.resources.find((r) => r.kind === "GUIDE")!.id;
  fund = d.finAccounts.find((a) => a.active && a.currency === "VND")!.id;
}, 120_000);

describe("cùng lúc", () => {
  it("bấm đúp Đã huỷ với NCC: một dòng phí huỷ", async () => {
    const b = await booking(), s = await service(b, { pendingAction: "CANCEL" });
    const rs = await actAs(U.admin.id, () => Promise.all([1, 2, 3].map(() => run(OP.resolveCancel(b, s, 300_000)))));
    expect(rs.filter((r) => !r.error)).toHaveLength(1);
    expect(await q("SELECT 1 FROM app.ops_service WHERE booking_id = $1 AND category = 'CANCELLATION'", [b])).toHaveLength(1);
  });

  it("bấm đúp Huỷ ở nhãn tình trạng dòng đã trả tiền, cùng lúc Kế toán trả thêm / đổi NCC: một dòng phí, tiền không lạc", async () => {
    const other = await insert("supplier", { name: `ZZ Đổi ${++n}`, code: `ZD${n}` });
    for (let i = 0; i < 5; i++) {
      const b = await booking(), s = await service(b), g = await service(b, { category: "MEAL", supplierId: null, resourceId: guide });
      await actAs(U.admin.id, () => run(BK.paySupplier(b, s, {}, fd({ date: "2026-12-20", amount: 300_000, confirmUnverified: "on", accountId: fund }))));
      const cancel = () => run(BK.patchServices(b, [s], { status: "CANCELLED", cancelFee: 200_000 }));
      const rs = await actAs(U.admin.id, () => Promise.all([
        cancel(), cancel(), run(BK.paySupplier(b, s, {}, fd({ date: "2026-12-20", amount: 100_000, confirmUnverified: "on", accountId: fund }))), run(BK.patchServices(b, [s], { payee: other })),
        run(BK.patchServices(b, [g, s], { status: "REQUESTED" })), run(OD.paySupplierBatch({ date: "2026-12-20", items: [{ serviceId: g, amount: 1_000 }], accountId: fund })),
      ]));
      expect(JSON.stringify(rs)).not.toContain("deadlock");
      expect((await q("SELECT 1 FROM app.ops_service WHERE booking_id = $1 AND category = 'CANCELLATION'", [b])).length, JSON.stringify(rs)).toBeLessThanOrEqual(1);
      expect(await q("SELECT 1 FROM app.fin_txn t JOIN app.ops_service o ON o.id = t.ops_service_id WHERE o.booking_id = $1 AND o.supplier_id = $2", [b, other])).toHaveLength(0);
    }
  });

  it("hoàn tất tour đúng lúc người khác sửa giá / thêm chi: số chụp luôn bằng chi phí trên phiếu", async () => {
    const cat = (await db()).finCategories.find((c) => c.direction === "OUT" && c.active)!.id;
    for (let i = 0; i < 6; i++) {
      const b = await booking({ startDate: "2026-12-01", endDate: "2026-12-05" }), s = await service(b);
      const no = (await q<{ no: string }>("SELECT booking_no AS no FROM app.booking WHERE id = $1", [b]))[0].no;
      await actAs(U.admin.id, () => Promise.all([
        run(BK.patchServices(b, [s], { unitPrice: 1_500_000 })), run(BK.completeOps(b)), run(BK.patchServices(b, [s], { note: "x" })),
        run(FI.saveTxn({}, fd({ kind: "EXPENSE", date: "2026-12-20", amount: 200_000, bookingCode: no, categoryId: cat, accountId: fund }))),
      ]));
      const [r] = await q<{ snap: { cost: number } | null; cost: number }>(
        `SELECT close_snapshot AS snap, (SELECT sum(unit_price * quantity) FROM app.ops_service WHERE booking_id = b.id AND status <> 'CANCELLED')
           + coalesce((SELECT sum(amount) FROM app.fin_txn WHERE booking_id = b.id AND kind = 'EXPENSE' AND voided_at IS NULL), 0) AS cost FROM app.booking b WHERE id = $1`, [b]);
      if (r.snap) expect(r.snap.cost).toBe(Number(r.cost));
    }
  });

  it("quyết toán đúng lúc tiền khách về, tour được mở lại, người khác cũng quyết toán: không quyết toán tour chưa hoàn tất, lãi và hoa hồng cùng một lần chụp", async () => {
    for (let i = 0; i < 6; i++) {
      const b = await booking({ startDate: "2026-12-01", endDate: "2026-12-05", currency: "USD", fxRate: 25_000, landTourVN: 1000 });
      await service(b);
      expect((await actAs(U.admin.id, () => run(BK.completeOps(b)))).error).toBeUndefined();
      const pay = (amount: number) => run(BK.addPayment(b, {}, fd({ date: "2026-12-20", currency: "USD", originalAmount: amount, fxRate: 25_400, kind: "BALANCE", confirm: "on", accountId: fund })));
      const rs = await actAs(U.acc.id, () => Promise.all([
        run(TS.settleTours([b])), pay(400), run(TS.settleTours([b])),
        ...(i % 2 ? [actAs(U.admin.id, () => run(BK.reopenOps(b, {}, fd({ reason: "x" }))))] : [pay(300)]), run(TS.unsettleTour(b)),
      ]));
      expect(JSON.stringify(rs)).not.toContain("deadlock");
      const [r] = await q<{ ops: string; settled: boolean; close: { profit: number } | null; com: { profit: number } | null }>("SELECT ops_status AS ops, settled_at IS NOT NULL AS settled, close_snapshot AS close, commission_snapshot AS com FROM app.booking WHERE id = $1", [b]);
      if (r.settled) expect(r.ops).toBe("COMPLETED");
      expect(!!r.close).toBe(r.ops === "COMPLETED");
      expect(r.com?.profit).toBe(r.close?.profit);
    }
  });

  it("nhiều người huỷ dòng Guide cùng lúc: không cạn kết nối (pool 5)", async () => {
    const xs = await Promise.all(Array.from({ length: 12 }, async () => { const b = await booking(); return [b, await service(b, { category: "GUIDE", supplierId: null, resourceId: guide, pendingAction: "CANCEL" })] as const; }));
    const rs = await actAs(U.admin.id, () => Promise.all(xs.map(([b, s]) => run(OP.resolveCancel(b, s, 0)))));
    expect(rs.filter((r) => r.error)).toEqual([]);
  });

  it("tạo lead từ Pancake và tạo request chọn cùng hội thoại: một bên được, bên kia được báo, không khoá chéo", async () => {
    const channelId = await insert("integration_channel", { pageId: "p-race", name: "Trang thử" });
    for (let i = 0; i < 12; i++) {
      const chat = await insert("chat_conversation", { channelId, externalId: `race-${i}`, type: "INBOX", customerName: "Ms. Race" });
      const f = { code: `RACE-CHAT-${i}`, customerName: `Ms. Race ${i}`, phone: `+61 477 55 ${1000 + i}`, salesId: U.admin.id };
      const [a, c] = await actAs(U.admin.id, () => Promise.all([run(createLeadFromChat(chat, {}, fd(f))), run(RQ.createRequest({}, fd({ ...f, chatId: chat })))]));
      expect([a, c].filter((r) => !r.error), JSON.stringify([a, c])).toHaveLength(1);
      expect(await q("SELECT 1 FROM app.customer WHERE name = $1", [f.customerName])).toHaveLength(1);
    }
  });

  it("nhiều người tạo request cho cùng một khách mới: một hồ sơ khách", async () => {
    const rs = await actAs(U.admin.id, () => Promise.all(Array.from({ length: 8 }, () => run(RQ.createRequest({}, fd({ customerName: "Ms. Same", phone: "+61 477 66 7788", salesId: U.admin.id }))))));
    expect(rs.filter((r) => r.error)).toEqual([]);
    expect(await q("SELECT 1 FROM app.customer WHERE name = 'Ms. Same'")).toHaveLength(1);
  });

  it("trả gộp hai danh sách ngược thứ tự: không khoá chéo, không trả quá", async () => {
    for (let i = 0; i < 8; i++) {
      const b = await booking(), ss = await Promise.all([1, 2, 3, 4].map(() => service(b)));
      const pay = (ids: string[]) => run(OD.paySupplierBatch({ date: "2026-12-20", items: ids.map((serviceId) => ({ serviceId, amount: 1_000_000 })), accountId: fund, confirmUnverified: true }));
      const rs = await actAs(U.acc.id, () => Promise.all([pay(ss), pay([...ss].reverse())]));
      expect(rs.filter((r) => !r.error)).toHaveLength(1);
      expect(Number((await q<{ s: number }>("SELECT sum(amount) s FROM app.fin_txn WHERE booking_id = $1 AND voided_at IS NULL", [b]))[0].s)).toBe(4_000_000);
    }
  });

  it("Kế toán xác nhận trong lúc sales huỷ khoản tiền: không thành vừa huỷ vừa đã xác nhận", async () => {
    for (let i = 0; i < 6; i++) {
      const b = await booking();
      const id = await insert("fin_txn", { kind: "CUSTOMER_IN", date: "2026-12-20", amount: 5_000_000, currency: "VND", bookingId: b, needsConfirm: true, createdById: U.admin.id });
      const [c, x] = await Promise.all([actAs(U.acc.id, () => run(PC.confirmCustomerPayments([{ id, accountId: fund }]))), actAs(U.admin.id, () => run(FI.voidTxn({ id }, "nhầm")))]);
      const [t] = await q<{ v: boolean; w: boolean }>("SELECT voided_at IS NOT NULL v, needs_confirm w FROM app.fin_txn WHERE id = $1", [id]);
      expect(t.v || !t.w, JSON.stringify([c, x, t])).toBe(true);
      if (!c.error && (c as { count?: number }).count) expect(t.w).toBe(false);
    }
  });

  it("tiền ra cùng lúc: hoàn khách, NCC hoàn, trả bằng tiền trả trước đều không vượt số có", async () => {
    const bank = await insert("fin_account", { name: `ZZ race ${++n}`, kind: "BANK", currency: "VND", active: true });
    const left = async (sup: string) => Number((await q<{ n: number }>("SELECT sum(CASE WHEN to_account_id = a.id THEN amount ELSE -amount END) n FROM app.fin_txn t JOIN app.fin_account a ON a.id IN (t.account_id, t.to_account_id) WHERE a.supplier_id = $1 AND voided_at IS NULL", [sup]))[0].n);
    await actAs(U.acc.id, async () => {
      for (let i = 0; i < 5; i++) {
        const b = await booking(), ncc = await insert("supplier", { name: `ZZ Race ${++n}`, code: `ZR${n}` });
        await insert("fin_txn", { kind: "CUSTOMER_IN", date: "2026-12-20", amount: 5_000_000, bookingId: b, accountId: bank });
        const back = () => run(RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: 4_000_000, note: "Khách bỏ dịch vụ", accountId: bank })));
        const rs = await Promise.all([back(), back(), back()]);
        expect(rs.filter((r) => r.ok)).toHaveLength(1);

        const [x, y] = [await service(b, { supplierId: ncc }), await service(b, { supplierId: ncc })];
        // Hai người cùng nạp lần đầu: chỉ một quỹ trả trước được tạo
        const top = () => run(FI.movePrepaid(ncc, {}, fd({ direction: "IN", date: "2026-12-20", amount: 750_000, accountId: bank })));
        expect((await Promise.all([top(), top()])).filter((r) => r.ok)).toHaveLength(2);
        const [{ id: acc }] = await q<{ id: string }>("SELECT id FROM app.fin_account WHERE supplier_id = $1", [ncc]);
        const pay = (id: string) => run(OD.paySupplierBatch({ date: "2026-12-20", items: [{ serviceId: id, amount: 1_000_000 }], accountId: acc }));
        const ps = await Promise.all([pay(x), pay(y)]);
        expect(ps.filter((r) => r.ok)).toHaveLength(1);
        expect(await left(ncc)).toBe(500_000);
        const paid = ps[0].ok ? x : y;
        await q("UPDATE app.ops_service SET status = 'CANCELLED' WHERE id = $1", [paid]);
        const refund = () => run(RF.saveSupplierRefund(paid, {}, fd({ amount: 1_000_000, date: "2026-12-20", accountId: bank })));
        expect((await Promise.all([refund(), refund()])).filter((r) => r.ok)).toHaveLength(1);
      }
    });
  });

  it("vừa tạm ứng guide vừa trả thẳng dòng của guide: không khoá chéo, tiền không ra hai lần", async () => {
    for (let i = 0; i < 8; i++) {
      const b = await booking(), s = await service(b, { category: "MEAL", supplierId: null, resourceId: guide });
      const [adv] = await actAs(U.acc.id, () => Promise.all([
        run(GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 1_000_000, date: "2026-12-20", accountId: fund }))),
        run(OD.paySupplierBatch({ date: "2026-12-20", items: [{ serviceId: s, amount: 1_000_000 }], accountId: fund })),
      ]));
      const settled = await actAs(U.acc.id, () => Promise.all([1, 2].map(() => run(GS.settleGuide(b, guide, { date: "2026-12-20", held: 1_000_000, items: [{ serviceId: s, due: 1_000_000, actual: 1_000_000 }], extras: [] })))));
      const [t] = await q<{ n: number }>("SELECT coalesce(sum(amount), 0) n FROM app.fin_txn WHERE ops_service_id = $1 AND voided_at IS NULL", [s]);
      expect(Number(t.n), JSON.stringify([adv, settled])).toBe(1_000_000);
    }
  });

  it("tạo invoice nhiều lần cùng lúc: một bản cả giá tour, các bản sau không chép lại giá; tiền đã trả vẫn ở bản đầu", async () => {
    for (let i = 0; i < 4; i++) {
      const b = await booking({ currency: "USD", fxRate: 25_500, landTourVN: 1000 });
      await insert("fin_txn", { kind: "CUSTOMER_IN", date: "2026-12-20", amount: 7_650_000, currency: "USD", originalAmount: 300, fxRate: 25_500, bookingId: b, createdById: U.admin.id });
      const rs = await actAs(U.admin.id, () => Promise.all([1, 2, 3].map(() => run(IV.createInvoice(b)))));
      expect(rs.filter((r) => r.error)).toEqual([]);
      const inv = await q<{ id: string; total: number }>("SELECT id, (lines->0->>'pax')::numeric * (lines->0->>'unitPrice')::numeric AS total FROM app.customer_invoice WHERE booking_id = $1 ORDER BY invoice_no", [b]);
      expect(inv.map((x) => Number(x.total))).toEqual([1000, 0, 0]);
      expect((await q("SELECT invoice_id FROM app.fin_txn WHERE booking_id = $1", [b]))[0].invoice_id).toBe(inv[0].id);
    }
  });

  it("xác nhận hai lần cùng lúc, nhận thiếu do phí: ghi phí một lần", async () => {
    const b = await booking();
    const id = await insert("fin_txn", { kind: "CUSTOMER_IN", date: "2026-12-20", amount: 5_000_000, currency: "VND", bookingId: b, needsConfirm: true, createdById: U.admin.id });
    const go = () => run(PC.confirmCustomerPayments([{ id, accountId: fund, received: 4_950_000 }]));
    const rs = await actAs(U.acc.id, () => Promise.all([go(), go(), go()]));
    expect(rs.filter((r) => !r.error)).toHaveLength(1);
    expect(await q("SELECT 1 FROM app.fin_txn WHERE booking_id = $1 AND kind = 'EXPENSE'", [b])).toHaveLength(1);
  });

  it("nhiều người cùng tạo báo giá: mỗi người một RV, số liền nhau", async () => {
    const r = await insert("request", { customerName: "Ms. Revision", receivedAt: "2026-12-01", status: "CONTACTED", salesId: U.admin.id, pax: 2, days: 3 });
    const rs = await actAs(U.admin.id, () => Promise.all([1, 2, 3, 4].map(() => run(QT.createQuote({ requestId: r })))));
    expect(rs.filter((x) => x?.error)).toEqual([]);
    expect((await q<{ n: number }>("SELECT revision AS n FROM app.quote WHERE request_id = $1 ORDER BY 1", [r])).map((x) => Number(x.n))).toEqual([1, 2, 3, 4]);
  });

  it("chốt một request thành booking 5 lần cùng lúc: một booking", async () => {
    const r = await insert("request", { customerName: "Ms. Convert", receivedAt: "2026-12-01", status: "QUOTED", salesId: U.admin.id });
    const rs = await actAs(U.admin.id, () => Promise.all([1, 2, 3, 4, 5].map((i) => run(RQ.convertToBooking(r, {}, fd({ code: `RACE-CONV-${i}`, customerName: "Ms. Convert", startDate: "2027-05-01", endDate: "2027-05-03", closedAt: "2026-12-20", adults: 2, children: 0, landTourVN: 1000, landTourIntl: 0, airfare: 0 }))))));
    expect(rs.filter((x) => !x.error && !(x as { fieldErrors?: object }).fieldErrors)).toHaveLength(1);
    expect(await q("SELECT 1 FROM app.booking WHERE request_id = $1", [r])).toHaveLength(1);
  });

  it("khách bấm xác nhận và nhắn liên tục từ link: không khoá chéo, chỉ nhận 10 tin / ngày, follow-up về hôm nay", async () => {
    const r = await insert("request", { customerName: "Ms. Ask", receivedAt: "2026-12-01", status: "QUOTED", quoteSentAt: "2026-12-10", nextFollowUpAt: "2099-01-01", salesId: U.admin.id });
    const token = "p".repeat(24);
    const quoteId = await insert("quote", { requestId: r, revision: 1, status: "SENT", sentAt: new Date(), validUntil: "2099-01-01", shareToken: token, adults: 2, children: 0, startDate: "2027-05-01", pricePerPax: 5_000_000, pricePerPaxUsd: 200, usdRate: 25_000 });
    const rs = await Promise.all([PG.confirmProgram({ token, name: "Vera" }), ...Array.from({ length: 14 }, (_, i) => PG.askProgramChange({ token, message: `change ${i}` }))]);
    expect(rs[0]).toEqual({ ok: true });
    expect(rs.slice(1).filter((x) => x.ok)).toHaveLength(10);
    expect(await q("SELECT count(*)::int AS n FROM app.internal_note WHERE request_id = $1", [r])).toEqual([{ n: 10 }]);
    expect(await q("SELECT next_follow_up_at::text AS d, status FROM app.request WHERE id = $1", [r])).toEqual([{ d: todayISO(), status: "QUOTED" }]);
    expect(await q("SELECT status FROM app.quote WHERE id = $1", [quoteId])).toEqual([{ status: "ACCEPTED" }]);
  });
  it("khách bấm xác nhận đúng lúc sales tạo booking; hai người ghi follow-up hai lô ngược thứ tự: không khoá chéo", async () => {
    for (let i = 0; i < 6; i++) {
      const r = await insert("request", { customerName: "Ms. Confirm", receivedAt: "2026-12-01", status: "QUOTED", quoteSentAt: "2026-12-10", salesId: U.admin.id });
      const token = `${"abcdef"[i]}`.repeat(24);
      const quoteId = await insert("quote", { requestId: r, revision: 1, status: "SENT", sentAt: new Date(), validUntil: "2099-01-01", shareToken: token, adults: 2, children: 0, startDate: "2027-05-01", pricePerPax: 5_000_000, pricePerPaxUsd: 200, usdRate: 25_000 });
      const [c, x] = await Promise.all([PG.confirmProgram({ token, name: "Vera" }), actAs(U.admin.id, () => run(RQ.convertToBooking(r, {}, fd({ quoteId, code: `RACE-CF-${i}`, customerName: "Ms. Confirm", startDate: "2027-05-01", endDate: "2027-05-03", closedAt: todayISO(), adults: 2, children: 0, landTourVN: 1000, landTourIntl: 0, airfare: 0 }))))]);
      expect(c).toEqual({ ok: true });
      expect(x.error).toBeUndefined();
      expect(await q("SELECT status FROM app.request WHERE id = $1", [r])).toEqual([{ status: "WON" }]);
    }
    const ids = await Promise.all(Array.from({ length: 8 }, () => insert("request", { customerName: "Ms. Lô", receivedAt: "2026-12-01", status: "CONTACTED", salesId: U.admin.id })));
    const rs = await actAs(U.admin.id, () => Promise.all([RW.markFollowedUp(ids), RW.markFollowedUp([...ids].reverse())]));
    expect(rs.map((x) => x.n)).toEqual([8, 8]);
  });
});
