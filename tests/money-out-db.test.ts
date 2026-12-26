import { beforeAll, describe, expect, it, vi } from "vitest";

/** Tiền ra (12/2026): NCC hoàn, trả trước NCC, quyết toán guide, hoàn tiền khách, huỷ khoản đã chi */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import * as BK from "@/app/actions/bookings";
import * as FI from "@/app/actions/finance";
import * as GS from "@/app/actions/guide-settle";
import * as OD from "@/app/actions/ops-docs";
import * as OP from "@/app/actions/ops-pending";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import * as PR from "@/app/actions/payment-requests";
import * as RF from "@/app/actions/refunds";
import { prepaidFunds } from "@/lib/data/funds";
import { computeView, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { guideAdvances, guideCover, guideSettle } from "@/lib/domain/finance/guide";
import { monthlyReport, tourProfit } from "@/lib/domain/finance/reports";
import { fundBalances } from "@/lib/domain/finance/txn";
import { outstandingBySupplier, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import { IMPORT_COST_DESCRIPTION } from "@/lib/domain/suppliers";
import type { User } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const D = "2026-12-20", M = 1_000_000;
let U: Record<"acc" | "sales" | "ops", User>;
let sup = "", sup2 = "", bank = "", guide = "";
let n = 0;

async function insert(table: string, v: Record<string, unknown>) {
  const k = Object.keys(v);
  return (await q<{ id: string }>(`INSERT INTO app.${table} (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(v)))[0].id;
}
const booking = (o: Record<string, unknown> = {}) => insert("booking", {
  code: `ZO-${++n}-TEST`, customer_name: "Khach", sales_id: U.sales.id, adults: 2, closed_at: "2026-12-01", start_date: "2026-12-10", end_date: "2026-12-15",
  ops_status: "IN_PROGRESS", ops_owner_id: U.ops.id, land_tour_vn: 20 * M, currency: "VND", fx_rate: 1, ...o,
});
const service = (b: string, price: number, o: Record<string, unknown> = {}) =>
  insert("ops_service", { booking_id: b, category: "HOTEL", description: `DV ${++n}`, supplier_id: sup, supplier_name: "ZO NCC", status: "BOOKED", unit_price: price, quantity: 1, ...o });
const guideLine = (b: string, price: number, category: string, o: Record<string, unknown> = {}) => service(b, price, { category, supplier_id: null, resource_id: guide, supplier_name: "ZO Guide", ...o });
const view = async (id: string) => { const d = await db(); return computeView(d, d.bookings.find((x) => x.id === id)!); };
const balance = async (id: string) => { const d = await db(); return fundBalances(d.finAccounts.filter((a) => a.id === id), d.finTxns, 25_500)[0].balance; };
const held = async (b: string) => guideAdvances((await db()).finTxns).find((g) => g.bookingId === b && g.resourceId === guide)?.outstanding ?? 0;
const pay = (b: string, sv: string, amount: number, o = {}) => BK.paySupplier(b, sv, {}, fd({ date: D, amount, confirmUnverified: "on", accountId: bank, ...o }));
const lastReq = async (b: string) => (await q<{ id: string; kind: string; status: string; amount: number }>("SELECT p.id, p.kind, p.status, p.amount FROM app.payment_request p JOIN app.payment_request_line l ON l.request_id = p.id WHERE l.booking_id = $1 ORDER BY p.requested_at DESC LIMIT 1", [b]))[0];
const paidOut = (id: string) => PR.markPaid([id], { date: D, accountId: bank, confirmUnverified: true });
const as = <T,>(u: User, f: () => Promise<T>) => { S.user = u; return f(); };

beforeAll(async () => {
  await db();
  const mk = async (role: string, teams: string[]) => {
    const id = await insert("app_user", { email: `zo${++n}@x`, name: `ZO${n}`, role, teams, rate_solo: 0.05, rate_pair_main: 0.03, rate_pair_sub: 0.02 });
    return (await db()).users.find((u) => u.id === id)!;
  };
  U = { acc: await mk("ACCOUNTANT", []), sales: await mk("SALES", ["SALES"]), ops: await mk("OPERATOR", ["OPS"]) };
  sup = await insert("supplier", { name: "ZO NCC", code: "ZO1" });
  sup2 = await insert("supplier", { name: "ZO NCC hai", code: "ZO2" });
  bank = await insert("fin_account", { name: "ZO bank", kind: "BANK", currency: "VND", opening_balance: 500 * M, active: true });
  guide = await insert("resource", { kind: "GUIDE", name: "ZO Guide" });
}, 120_000);

describe("NCC hoàn tiền", () => {
  it("huỷ dịch vụ đã trả, không mất phí → NCC phải hoàn; ghi hoàn thì hết, lãi tour không đổi", async () => {
    const b = await booking(), sv = await service(b, 5 * M, { pending_action: "CANCEL" });
    await as(U.acc, () => pay(b, sv, 5 * M));
    expect(await as(U.ops, () => OP.resolveCancel(b, sv, 0))).toEqual({ refund: 5 * M });
    let d = await db();
    expect(supplierOverpaid(d.services, d.supplierPayments, d.bookings).filter((x) => x.booking.id === b).map((x) => x.over)).toEqual([5 * M]);
    const before = await balance(bank);
    S.user = U.acc;
    expect((await RF.saveSupplierRefund(sv, {}, fd({ amount: 6 * M, date: D, accountId: bank }))).fieldErrors?.amount).toContain("không hoàn quá");
    expect(await RF.saveSupplierRefund(sv, {}, fd({ amount: 5 * M, date: D, accountId: bank }))).toEqual({ ok: true });
    d = await db();
    expect(supplierOverpaid(d.services, d.supplierPayments, d.bookings).filter((x) => x.booking.id === b)).toEqual([]);
    expect(await balance(bank)).toBe(before + 5 * M);
    const f = (await view(b)).finance;
    expect([f.profit, f.supplierPaid, f.supplierDue, f.supplierOver]).toEqual([20 * M, 0, 0, 0]);
    // Khoản trả đã được hoàn: không huỷ riêng khoản trả được
    const payId = d.finTxns.find((t) => t.opsServiceId === sv && t.kind === "SUPPLIER_PAY")!.id;
    expect((await FI.voidTxn({ id: payId }, "nhầm")).error).toContain("huỷ khoản NCC hoàn trước");
  });

  it("phí huỷ nhỏ hơn cọc: phần dư NCC phải hoàn; điều hành ghi thì chờ Kế toán xác nhận", async () => {
    const b = await booking(), sv = await service(b, 10 * M, { pending_action: "CANCEL" });
    await as(U.acc, () => pay(b, sv, 5 * M));
    expect((await as(U.ops, () => OP.resolveCancel(b, sv, 2 * M))).refund).toBe(3 * M);
    const fee = (await db()).services.find((x) => x.bookingId === b && x.category === "CANCELLATION")!;
    expect(await RF.saveSupplierRefund(fee.id, {}, fd({ amount: 3 * M, date: D, accountId: bank }))).toEqual({ ok: true });
    expect((await RF.saveSupplierRefund(fee.id, {}, fd({ amount: 3 * M, date: D, accountId: bank }))).fieldErrors?.amount).toBeTruthy(); // bấm lại
    expect((await view(b)).finance.supplierOver).toBe(3 * M);
    const t = (await db()).finTxns.find((x) => x.bookingId === b && x.kind === "SUPPLIER_REFUND")!;
    await as(U.acc, () => confirmCustomerPayments([{ id: t.id }]));
    const f = (await view(b)).finance;
    expect([f.cost, f.supplierPaid, f.supplierOver, f.supplierDue]).toEqual([2 * M, 2 * M, 0, 0]);
    expect((await as(U.ops, () => FI.voidTxn({ id: t.id }, "nhầm"))).error).toContain("Kế toán"); // đã xác nhận: người ghi không tự huỷ
  });
});

describe("sửa dịch vụ đã trả tiền / đang đề nghị", () => {
  it("huỷ ở nhãn tình trạng: phí huỷ là chi phí, tiền đã trả chuyển sang dòng phí, phần dư NCC phải hoàn; tick nhiều dòng thì bỏ qua dòng có tiền", async () => {
    const b = await booking(), x = await service(b, 10 * M), y = await service(b, 2 * M);
    await as(U.acc, () => pay(b, x, 3 * M));
    S.user = U.ops;
    expect(await BK.patchServices(b, [x, y], { status: "CANCELLED" })).toMatchObject({ count: 1, skipped: [expect.stringMatching(/DV.*đã trả tiền/)] });
    expect(await BK.patchServices(b, [x], { status: "CANCELLED", cancelFee: M })).toMatchObject({ count: 1, refund: 2 * M });
    const f = (await view(b)).finance;
    expect([f.cost, f.supplierPaid, f.supplierDue, f.supplierOver]).toEqual([M, 3 * M, 0, 2 * M]);
    expect((await db()).services.filter((s) => s.bookingId === b && s.category === "CANCELLATION").map((s) => s.unitPrice)).toEqual([M]);
    // Bấm lần nữa không ra thêm dòng phí
    await BK.patchServices(b, [x], { status: "CANCELLED", cancelFee: M });
    expect((await db()).services.filter((s) => s.bookingId === b && s.category === "CANCELLATION")).toHaveLength(1);
  });

  it("đổi NCC: đã trả tiền thì chặn, đang đề nghị thì rút trước; chưa có tiền thì đổi được", async () => {
    const b = await booking(), x = await service(b, 10 * M), y = await service(b, 2 * M);
    await as(U.acc, () => pay(b, x, 3 * M));
    S.user = U.ops;
    expect((await BK.patchServices(b, [x], { payee: sup2 })).error).toContain("đã trả 3.000.000đ");
    expect(await BK.patchServices(b, [x], { note: "gọi lại" })).toMatchObject({ count: 1 });
    const { id } = await PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: y, amount: 2 * M }] });
    expect((await BK.patchServices(b, [y], { payee: sup2 })).error).toContain("rút đề nghị");
    expect((await BK.patchServices(b, [y], { unitPrice: M })).error).toContain("rút đề nghị");
    expect(await BK.patchServices(b, [y], { unitPrice: 3 * M })).toMatchObject({ count: 1 });
    expect(await PR.withdrawRequest(id!)).toEqual({});
    expect(await BK.patchServices(b, [y], { payee: sup2, })).toMatchObject({ count: 1 });
    expect((await db()).services.find((s) => s.id === y)!.supplierId).toBe(sup2);
  });

  it("nhận bàn giao tour: điều hành mới rút được đề nghị của người trước, người ngoài thì không", async () => {
    const b = await booking(), x = await service(b, M);
    const { id } = await as(U.acc, () => PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: x, amount: M }] }));
    expect((await as(U.sales, () => PR.withdrawRequest(id!))).error).toContain("điều hành phụ trách");
    expect(await as(U.ops, () => PR.withdrawRequest(id!))).toEqual({});
  });
});

describe("trả trước NCC", () => {
  it("nạp, trả từ tiền trả trước, NCC giữ lại tiền hoàn — không lẫn vào tiền công ty", async () => {
    S.user = U.acc;
    const cash0 = await balance(bank);
    expect(await FI.movePrepaid(sup, {}, fd({ direction: "IN", date: D, amount: "10.000.000", accountId: bank }))).toEqual({ ok: true });
    const pre = async () => prepaidFunds(await db()).get(sup)!;
    expect([(await pre()).balance, await balance(bank)]).toEqual([10 * M, cash0 - 10 * M]);
    // Báo cáo tháng: nạp trả trước là tiền ra khỏi quỹ công ty, không phải chi phí
    let d = await db();
    const m = monthlyReport({ month: "2026-12", tours: [], txns: d.finTxns.filter((t) => t.toAccountId === d.finAccounts.find((a) => a.supplierId === sup)!.id), categories: [], accounts: d.finAccounts.filter((a) => a.id === bank || a.supplierId === sup), usdRate: 25_500 });
    expect([m.cash.outflow, m.cash.opening - m.cash.closing, m.expenseTotal]).toEqual([10 * M, 10 * M, 0]);

    const b = await booking(), sv = await service(b, 8 * M), other = await service(b, 3 * M, { supplier_id: sup2 }), more = await service(b, 5 * M);
    const acc = (await pre()).id;
    // Trả bằng tiền trả trước không hỏi TK ngân hàng
    expect(await OD.paySupplierBatch({ date: D, items: [{ serviceId: sv, amount: 8 * M }], accountId: acc })).toMatchObject({ ok: true });
    expect((await pre()).balance).toBe(2 * M);
    expect((await pay(b, other, 3 * M, { accountId: acc })).fieldErrors?.accountId).toContain("đúng nhà cung cấp");
    expect((await pay(b, more, 5 * M, { accountId: acc })).fieldErrors?.amount).toContain("chỉ còn 2.000.000đ");
    expect((await FI.saveTxn({}, fd({ kind: "EXPENSE", date: D, amount: M, accountId: acc, categoryId: (await db()).finCategories.find((c) => c.direction === "OUT")!.id }))).fieldErrors).toBeTruthy();
    const topUp = (await db()).finTxns.find((t) => t.toAccountId === acc)!;
    expect((await FI.voidTxn({ id: topUp.id }, "nhầm")).error).toContain("đã dùng");

    // Huỷ dịch vụ, NCC giữ tiền cho kỳ sau
    await q("UPDATE app.ops_service SET status = 'CANCELLED' WHERE id = $1", [sv]);
    expect(await RF.saveSupplierRefund(sv, {}, fd({ amount: 8 * M, date: D, accountId: "prepaid" }))).toEqual({ ok: true });
    expect((await pre()).balance).toBe(10 * M);
    expect(await balance(bank)).toBe(cash0 - 10 * M);
    expect(await FI.movePrepaid(sup, {}, fd({ direction: "OUT", date: D, amount: 11 * M, accountId: bank }))).toMatchObject({ fieldErrors: { amount: expect.stringContaining("chỉ còn") } });
    expect(await FI.movePrepaid(sup, {}, fd({ direction: "OUT", date: D, amount: 10 * M, accountId: bank }))).toEqual({ ok: true });
    d = await db();
    expect([(await pre()).balance, await balance(bank)]).toEqual([0, cash0]);
  });
});

describe("quyết toán guide", () => {
  const settle = (b: string, o: Partial<Parameters<typeof GS.settleGuide>[2]>) => GS.settleGuide(b, guide, { date: D, held: 0, items: [], extras: [], ...o });

  it("tạm ứng gợi ý vé + ăn; đã tạm ứng thì Trả NCC không giục, trả thẳng bị chặn", async () => {
    const b = await booking(), ve = await guideLine(b, M, "TICKET"), an = await guideLine(b, 2 * M, "MEAL"), cong = await guideLine(b, 3 * M, "GUIDE");
    expect(guideSettle(guide, b, await db()).suggest).toBe(3 * M);
    expect(await as(U.ops, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 3 * M })))).toEqual({ ok: true });
    const req = await lastReq(b);
    expect([req.kind, req.status]).toEqual(["ADVANCE", "PENDING"]);
    // Tạm ứng còn chờ kế toán: không đề nghị trả vé lần nữa; công guide thì vẫn được
    expect((await PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: ve, amount: M }, { serviceId: cong, amount: 3 * M }] })).error).toContain("Quyết toán guide");
    expect((await PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: cong, amount: M }] })).id).toBeTruthy();
    await PR.withdrawRequest((await lastReq(b)).id);
    await as(U.acc, () => paidOut(req.id));
    const d = await db();
    const due = outstandingBySupplier(d.services.filter((s) => s.bookingId === b), d.supplierPayments, d.bookings, undefined, guideCover(d)).flatMap((g) => g.items.map((i) => [i.service.id, i.due]));
    expect(due).toEqual([[cong, 3 * M]]);
    expect((await view(b)).finance.supplierDue).toBe(3 * M);
    expect((await pay(b, an, 2 * M)).fieldErrors).toBeUndefined(); // còn công guide 3tr đủ cho 3tr guide đang giữ
    expect((await pay(b, cong, 3 * M)).fieldErrors?.amount).toContain("đang giữ 3.000.000đ");
  });

  it("thực chi khác dự kiến, thêm phát sinh, thừa thì hoàn ứng; bấm hai lần chỉ ghi một lần", async () => {
    const b = await booking(), ve = await guideLine(b, M, "TICKET", { quantity: 3, unit_price: 500_000 }), an = await guideLine(b, 2 * M, "MEAL", { status: "PENDING" });
    S.user = U.acc;
    await GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 6 * M, date: D, accountId: bank }));
    const cash = await balance(bank);
    const input = { held: 6 * M, items: [{ serviceId: ve, due: 1_500_000, actual: 1_400_000 }, { serviceId: an, due: 2 * M, actual: 2_300_000 }], extras: [{ category: "OTHER" as const, description: "Thuốc", amount: 200_000 }] };
    expect((await settle(b, { ...input, giveBack: { amount: 5 * M, accountId: bank } })).error).toContain("chỉ còn giữ 2.100.000đ");
    expect(await held(b)).toBe(6 * M); // lỗi thì không ghi dở dang
    const rs = await Promise.all([1, 2].map(() => settle(b, { ...input, giveBack: { amount: 2_100_000, accountId: bank } })));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.find((r) => r.error)?.error).toContain("tải lại trang");
    const f = (await view(b)).finance;
    expect([Math.round(f.cost), Math.round(f.supplierDue), f.supplierPaid]).toEqual([3_900_000, 0, 3_900_000]);
    expect([await held(b), await balance(bank)]).toEqual([0, cash + 2_100_000]);
    const rows = (await db()).services.filter((s) => s.bookingId === b);
    expect(rows.find((s) => s.id === ve)!.quantity).toBe(3); // số lượng giữ nguyên, đổi đơn giá
    expect(rows.map((s) => s.status)).toEqual(["BOOKED", "BOOKED", "BOOKED"]);
  });

  it("thiếu tiền: điều hành gửi đề nghị chi bù (một lần), Kế toán chi thì hết nợ guide", async () => {
    const b = await booking(), cong = await guideLine(b, 3 * M, "GUIDE");
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: M, accountId: bank })));
    S.user = U.ops;
    expect(await settle(b, { held: M, items: [{ serviceId: cong, due: 3 * M, actual: 3 * M }], topUp: { amount: 2 * M, payeeInfo: "Tiền mặt" } })).toEqual({ ok: true });
    expect(await held(b)).toBe(-2 * M);
    expect((await settle(b, { held: -2 * M, topUp: { amount: 2 * M } })).error).toContain("đã có đề nghị");
    const req = await lastReq(b);
    expect([req.kind, Number(req.amount)]).toEqual(["SETTLE", 2 * M]);
    expect(await as(U.acc, () => paidOut(req.id))).toMatchObject({ count: 1 });
    expect(await held(b)).toBe(0);
  });

  it("điều hành ghi hoàn ứng → chờ Kế toán xác nhận, không cộng quỹ ngay; không hoàn quá số còn giữ", async () => {
    const b = await booking();
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 2 * M, accountId: bank })));
    const cash = await balance(bank);
    S.user = U.ops;
    expect((await settle(b, { held: 2 * M, giveBack: { amount: 9 * M, accountId: bank } })).error).toContain("chỉ còn giữ");
    expect(await settle(b, { held: 2 * M, giveBack: { amount: 2 * M, accountId: bank } })).toEqual({ ok: true });
    expect((await settle(b, { held: 2 * M, giveBack: { amount: 2 * M, accountId: bank } })).error).toContain("chỉ còn giữ 0đ");
    expect([await held(b), await balance(bank)]).toEqual([2 * M, cash]);
    const t = (await db()).finTxns.find((x) => x.bookingId === b && x.kind === "GUIDE_RETURN")!;
    await as(U.acc, () => confirmCustomerPayments([{ id: t.id }]));
    expect([await held(b), await balance(bank)]).toEqual([0, cash + 2 * M]);
    const no = (await db()).bookings.find((x) => x.id === b)!.bookingNo;
    expect((await FI.saveTxn({}, fd({ kind: "GUIDE_RETURN", date: D, amount: M, accountId: bank, resourceId: guide, bookingCode: no }))).fieldErrors?.amount).toContain("chỉ còn giữ 0đ");
  });

  it("tour đã hoàn tất: chi phí khoá, thực chi phải đúng số trên phiếu", async () => {
    const b = await booking({ ops_status: "COMPLETED" }), an = await guideLine(b, 2 * M, "MEAL");
    await as(U.acc, () => GS.advanceGuide(b, {}, fd({ resourceId: guide, amount: 2 * M, accountId: bank })));
    expect((await settle(b, { held: 2 * M, items: [{ serviceId: an, due: 2 * M, actual: 1_500_000 }] })).error).toContain("mở lại tour");
    expect((await settle(b, { held: 2 * M, extras: [{ category: "OTHER", description: "Nước", amount: 50_000 }] })).error).toContain("mở lại tour");
    expect(await settle(b, { held: 2 * M, items: [{ serviceId: an, due: 2 * M, actual: 2 * M }] })).toEqual({ ok: true });
    expect(await held(b)).toBe(0);
  });

  it("guide thu hộ tiền khách: tính vào đã thu, tiền nằm ở guide tới khi quyết toán", async () => {
    const b = await booking(), cash = await balance(bank);
    await as(U.sales, () => BK.addPayment(b, {}, fd({ date: D, currency: "VND", originalAmount: 4 * M, kind: "BALANCE", accountId: `guide:${guide}` })));
    const t = (await db()).finTxns.find((x) => x.bookingId === b)!;
    expect([t.needsConfirm, t.accountId, t.resourceId]).toEqual([true, undefined, guide]);
    await as(U.acc, () => confirmCustomerPayments([{ id: t.id, accountId: bank }]));
    expect([(await view(b)).finance.paid, await held(b), await balance(bank)]).toEqual([4 * M, 4 * M, cash]);
    S.user = U.acc;
    expect(await settle(b, { held: 4 * M, giveBack: { amount: 4 * M, accountId: bank } })).toEqual({ ok: true });
    expect([await held(b), await balance(bank)]).toEqual([0, cash + 4 * M]);
  });
});

describe("hoàn tiền khách", () => {
  it("sales gửi đề nghị (không tính vào đã thu), không vượt số khách trả, Đã chi mới trừ", async () => {
    const b = await booking();
    await as(U.acc, () => BK.addPayment(b, {}, fd({ date: D, currency: "VND", originalAmount: 5 * M, kind: "DEPOSIT", accountId: bank })));
    S.user = U.sales;
    const ask = (amount: number) => RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: amount, note: "Bỏ 1 dịch vụ", payeeInfo: "Wise" }));
    expect((await ask(6 * M)).fieldErrors?.originalAmount).toContain("5.000.000đ");
    expect(await ask(3 * M)).toEqual({ ok: true });
    expect((await ask(3 * M)).fieldErrors?.originalAmount).toContain("2.000.000đ"); // trừ phần đang đề nghị
    expect((await view(b)).finance.paid).toBe(5 * M);
    const text = (await q<{ text: string }>("SELECT text FROM app.notification WHERE booking_id = $1 ORDER BY created_at DESC, id LIMIT 1", [b]))[0].text;
    expect(text).toContain("đề nghị hoàn tiền khách");
    const req = await lastReq(b);
    expect([req.kind, req.status]).toEqual(["REFUND", "PENDING"]);
    S.user = U.acc;
    expect(await paidOut(req.id)).toMatchObject({ count: 1 });
    expect((await view(b)).finance.paid).toBe(2 * M);
    // Kế toán ghi thẳng cũng bị chặn quá số
    expect((await RF.refundCustomer(b, {}, fd({ currency: "VND", originalAmount: 50 * M, note: "sai", accountId: bank }))).fieldErrors?.originalAmount).toContain("không hoàn quá");
    const no = (await db()).bookings.find((x) => x.id === b)!.bookingNo;
    expect((await FI.saveTxn({}, fd({ kind: "CUSTOMER_REFUND", date: D, amount: 50 * M, bookingCode: no, accountId: bank }))).fieldErrors?.amount).toContain("không hoàn quá");
    // Khoản thu đã hoàn một phần: không huỷ được khoản thu trước khoản hoàn
    const dep = (await db()).finTxns.find((t) => t.bookingId === b && t.kind === "CUSTOMER_IN")!;
    expect((await FI.voidTxn({ id: dep.id }, "nhầm")).error).toContain("huỷ khoản hoàn trước");
  });

  it("khách trả USD: hoàn đủ số USD dù tỷ giá lúc hoàn cao hơn", async () => {
    const b = await booking({ currency: "USD", fx_rate: 25_000, land_tour_vn: 1000 });
    S.user = U.acc;
    await BK.addPayment(b, {}, fd({ date: D, currency: "USD", originalAmount: 500, fxRate: 25_000, kind: "DEPOSIT", accountId: bank }));
    expect((await RF.refundCustomer(b, {}, fd({ currency: "USD", originalAmount: 501, fxRate: 26_000, note: "huỷ", accountId: bank }))).fieldErrors?.originalAmount).toContain("500 USD");
    expect(await RF.refundCustomer(b, {}, fd({ currency: "USD", originalAmount: 500, fxRate: 26_000, note: "huỷ", accountId: bank }))).toEqual({ ok: true });
  });
});

describe("huỷ khoản tiền", () => {
  it("huỷ khoản đã chi → đề nghị quay về Chờ ngân hàng duyệt, báo người đề nghị", async () => {
    const b = await booking(), sv = await service(b, M);
    await as(U.ops, () => PR.createPaymentRequest({ kind: "FULL", items: [{ serviceId: sv, amount: M }] }));
    const req = await lastReq(b);
    S.user = U.acc;
    expect((await PR.markOrdered([req.id])).error).toContain("chưa xác minh: ZO NCC");
    expect(await PR.markOrdered([req.id], { confirmUnverified: true })).toEqual({ count: 1 });
    expect(await PR.markPaid([req.id], { date: D, accountId: bank })).toEqual({ count: 1 }); // đã hỏi lúc lập lệnh, không hỏi lại
    expect(await FI.voidTxn({ batchId: req.id }, "chi nhầm quỹ")).toMatchObject({ ok: true });
    expect((await lastReq(b)).status).toBe("ORDERED");
    expect(await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND booking_id = $2 AND text LIKE '%quay về Chờ ngân hàng duyệt%'", [U.ops.id, b])).toHaveLength(1);
    expect(await paidOut(req.id)).toEqual({ count: 1 }); // chi lại được
  });

  it("Kế toán huỷ được tiền khách sales ghi đã xác nhận, sales được báo", async () => {
    const b = await booking();
    await as(U.sales, () => BK.addPayment(b, {}, fd({ date: D, currency: "VND", originalAmount: 3 * M, kind: "DEPOSIT" })));
    const t = (await db()).finTxns.find((x) => x.bookingId === b)!;
    await as(U.acc, () => confirmCustomerPayments([{ id: t.id, accountId: bank }]));
    expect((await as(U.sales, () => FI.voidTxn({ id: t.id }, "nhầm"))).error).toContain("nhờ Kế toán");
    expect(await as(U.acc, () => FI.voidTxn({ id: t.id }, "ghi trùng"))).toMatchObject({ ok: true });
    expect(await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND booking_id = $2 AND text LIKE '%Huỷ tiền khách%ghi trùng%'", [U.sales.id, b])).toHaveLength(1);
    expect(tourProfit((await db()).bookings.find((x) => x.id === b)!, (await view(b)).finance).paid).toBe(0);
  });
});

describe("dòng không phải nợ NCC, hoá đơn NCC", () => {
  it("chi phí chuẩn của booking import, NCC từ chối: vẫn vào chi phí tour, không vào nợ NCC, không trả thẳng được", async () => {
    const b = await booking(), std = await service(b, 8 * M, { category: "OTHER", description: IMPORT_COST_DESCRIPTION, supplier_id: null, supplier_name: null });
    await service(b, 3 * M, { status: "DECLINED" }); await service(b, 2 * M);
    const f = (await view(b)).finance, d = await db();
    expect([f.cost, f.supplierDue]).toEqual([13 * M, 2 * M]);
    expect(outstandingBySupplier(d.services, d.supplierPayments, d.bookings.filter((x) => x.id === b)).reduce((t, g) => t + g.total, 0)).toBe(f.supplierDue);
    S.user = U.acc;
    expect((await OD.paySupplierBatch({ date: D, items: [{ serviceId: std, amount: 8 * M }], accountId: bank })).error).toContain("NCC / guide");
  });

  it("một hoá đơn cho nhiều dịch vụ cùng NCC, Kế toán ghi được; khác NCC thì không", async () => {
    const [a, b] = [await booking(), await booking()], xs = [await service(a, M), await service(b, M)], other = await service(a, M, { supplier_id: sup2, supplier_name: "ZO NCC hai" });
    S.user = U.sales; expect((await OD.setInvoices(xs, "HD1", D)).error).toBeTruthy();
    S.user = U.acc;
    expect((await OD.setInvoices([...xs, other], "HD1", D)).error).toContain("1 nhà cung cấp");
    expect(await OD.setInvoices(xs, "HD1", D)).toEqual({ count: 2 });
    expect((await db()).services.filter((s) => xs.includes(s.id)).map((s) => [s.invoiceNo, s.invoiceReceivedAt])).toEqual([["HD1", D], ["HD1", D]]);
    expect((await OD.setInvoices(xs, "HD2", D)).error).toContain("vừa được ghi");
  });
});
