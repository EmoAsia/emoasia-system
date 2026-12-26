import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Sổ thu chi (12/2026): sổ quỹ có số dư luỹ kế, tìm kiếm, file Excel, sửa giao dịch, cảnh báo khi ghi */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, actingUserId: () => undefined }));
import * as FI from "@/app/actions/finance";
import { confirmCustomerPayments } from "@/app/actions/payment-confirm";
import { GET } from "@/app/api/finance/txns/route";
import { GET as report } from "@/app/api/finance/report/route";
import { tourRows } from "@/app/(app)/finance/_lib/tour-rows";
import { receivables } from "@/lib/domain/cashflow";
import { guideCover } from "@/lib/domain/finance/guide";
import { outstandingBySupplier } from "@/lib/domain/supplier-ledger";
import { fundBook, ledgerView, parseLedgerFilter } from "@/lib/data/finance-ledger";
import { allBookingViews, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { monthAdd, monthlyReport } from "@/lib/domain/finance/reports";
import { fundBalances } from "@/lib/domain/finance/txn";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const fd = (o: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const today = todayISO(), M = 1_000_000;
let acc: User, sales: User, vnd = "", usd = "", cat = "";
let n = 0;
const insert = async (table: string, v: Record<string, unknown>) => {
  const k = Object.keys(v);
  return (await q<{ id: string }>(`INSERT INTO app.${table} (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(v)))[0].id;
};
const txn = async (id: string) => (await db()).finTxns.find((t) => t.id === id)!;
const view = async (sp: Record<string, string>) => { const d = await db(), f = parseLedgerFilter(sp, today.slice(0, 7)); return { d, f, rows: ledgerView(d, f) }; };

beforeAll(async () => {
  await db();
  const mk = async (role: string) => { const id = await insert("app_user", { email: `zl${++n}@x`, name: `ZL${n}`, role, teams: [], rate_solo: 0, rate_pair_main: 0, rate_pair_sub: 0 }); return (await db()).users.find((u) => u.id === id)!; };
  acc = await mk("ACCOUNTANT"); sales = await mk("SALES");
  vnd = await insert("fin_account", { name: "ZL VND", kind: "BANK", currency: "VND", opening_balance: 50 * M, opening_date: addDays(today, -40), active: true, sort: 1 });
  usd = await insert("fin_account", { name: "ZL USD", kind: "BANK", currency: "USD", opening_balance: 0, active: true, sort: 2 });
  cat = (await db()).finCategories.find((c) => c.direction === "OUT" && c.active)!.id;
  S.user = acc;
}, 120_000);

describe("sổ quỹ", () => {
  it("mọi quỹ, mọi tháng: đầu kỳ + thu − chi = cuối kỳ = số dư thẻ quỹ", async () => {
    const d = await db(), cards = new Map(fundBalances(d.finAccounts, d.finTxns, d.settings.usdRate).map((b) => [b.account.id, b]));
    let checked = 0;
    for (const a of d.finAccounts) {
      const { f, rows } = await view({ m: "all", acc: a.id });
      const all = fundBook(d, f, rows)!;
      expect(all.opening + all.inflow - all.outflow).toBeCloseTo(all.closing, 2);
      expect(all.closing).toBeCloseTo(cards.get(a.id)!.balance, 2);
      expect([all.inflow, all.outflow].map(Math.round)).toEqual([cards.get(a.id)!.inflow, cards.get(a.id)!.outflow].map(Math.round));
      if (a.openingDate && a.openingDate.slice(0, 7) > monthAdd(today.slice(0, 7), -3)) continue;
      // Tháng này nối tháng trước
      const [prev, cur] = await Promise.all([-1, 0].map(async (i) => { const v = await view({ m: monthAdd(today.slice(0, 7), i), acc: a.id }); return fundBook(d, v.f, v.rows)!; }));
      expect(cur.opening).toBeCloseTo(prev.closing, 2);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("chuyển quỹ vào quỹ đang xem là Thu, ra là Chi; lọc thêm loại / từ khoá thì không có số dư", async () => {
    const d = await db(), t = d.finTxns.find((x) => x.kind === "TRANSFER" && !x.voidedAt)!;
    const { f, rows } = await view({ m: "all", acc: t.toAccountId! });
    const into = d.finAccounts.find((a) => a.id === t.toAccountId)!;
    if (!into.openingDate || t.date >= into.openingDate) expect(fundBook(d, f, rows)!.rows.find((r) => r.txns[0].id === t.id)!.delta).toBeGreaterThan(0);
    const v = await view({ m: "all", acc: t.toAccountId!, kind: "TRANSFER" });
    expect(fundBook(d, v.f, v.rows)).toBeUndefined();
  });
});

describe("báo cáo tháng", () => {
  it("từng loại thu / chi = tổng loại đó ở Sổ thu chi; tiền cuối tháng nối tháng sau", async () => {
    const d = await db(), months = [-2, -1, 0].map((i) => monthAdd(today.slice(0, 7), i));
    const reports = months.map((month) => monthlyReport({ month, tours: [], txns: d.finTxns, categories: d.finCategories, accounts: d.finAccounts, usdRate: d.settings.usdRate }));
    for (const [i, r] of reports.entries()) {
      for (const x of r.flows.filter((y) => y.kind !== "TRANSFER")) {
        const rows = ledgerView(d, parseLedgerFilter({ m: months[i], kind: x.kind }, months[i]));
        expect(rows.filter((y) => !y.voided && !y.awaiting).reduce((t, y) => t + y.amount, 0), `${months[i]} ${x.kind}`).toBeCloseTo(x.total, 0);
      }
      for (const c of [r.cash, r.cashUsd]) expect(c.opening + c.inflow - c.outflow).toBeCloseTo(c.closing, 2);
    }
    expect(reports.some((r) => r.cashUsd.inflow > 0)).toBe(true);
  });
});

describe("tìm kiếm", () => {
  it("số booking, số tiền có / không dấu chấm, chữ không dấu", async () => {
    const d = await db(), t = d.finTxns.find((x) => x.kind === "CUSTOMER_IN" && !x.voidedAt && x.amount >= 1000)!, b = d.bookings.find((x) => x.id === t.bookingId)!;
    for (const text of [b.bookingNo, String(t.amount), t.amount.toLocaleString("vi-VN")]) expect((await view({ m: "all", q: text })).rows.some((r) => r.txns.some((x) => x.id === t.id)), text).toBe(true);
    expect((await view({ m: "all", q: "tien mat" })).rows.length).toBe((await view({ m: "all", q: "Tiền mặt" })).rows.length);
    expect((await view({ m: "all", q: "tien mat" })).rows.length).toBeGreaterThan(0);
  });
});

describe("Excel", () => {
  const load = async (qs: string) => {
    const res = await GET({ nextUrl: new URL(`http://x/api/finance/txns?${qs}`) } as never);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0], head = (ws.getRow(1).values as string[]).slice(1), rows: Record<string, unknown>[] = [];
    ws.eachRow((r, i) => { if (i > 1) rows.push(Object.fromEntries(head.map((h, k) => [h, r.getCell(k + 1).value]))); });
    return rows;
  };
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  it("cộng cột Thu / Chi = tổng trên màn; ngày là ô ngày; khoản chờ và đã huỷ ở cột riêng", async () => {
    const rows = await load("m=all&voided=1"), lines = rows.slice(0, -1), total = rows.at(-1)!;
    const { rows: screen } = await view({ m: "all", voided: "1" });
    const want = (s: 1 | -1) => screen.filter((r) => !r.voided && !r.awaiting && Math.sign(r.signed) === s).reduce((t, r) => t + r.amount, 0);
    expect(lines.reduce((t, r) => t + num(r["Thu (VND)"]), 0)).toBeCloseTo(want(1), 0);
    expect(lines.reduce((t, r) => t + num(r["Chi (VND)"]), 0)).toBeCloseTo(want(-1), 0);
    expect((total["Thu (VND)"] as { result: number }).result).toBeCloseTo(want(1), 0);
    expect(lines.every((r) => r["Ngày"] instanceof Date)).toBe(true);
    const wait = lines.filter((r) => r["Trạng thái"]);
    expect(wait.length).toBeGreaterThan(0);
    expect(wait.every((r) => !r["Thu (VND)"] && !r["Chi (VND)"] && num(r["Không tính (VND)"]) > 0)).toBe(true);
  });
  it("Công nợ, Lãi tour: tổng trên file = tổng trên màn; không có quyền tài chính thì không tải được", async () => {
    const book = async (qs: string) => { const res = await report({ nextUrl: new URL(`http://x/api/finance/report?${qs}`) } as never); if (res.status !== 200) return res.status; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await res.arrayBuffer()); return wb; };
    const total = (wb: ExcelJS.Workbook, sheet: string, col: string) => { const ws = wb.getWorksheet(sheet)!, k = (ws.getRow(1).values as string[]).indexOf(col); return (ws.getRow(ws.rowCount).getCell(k).value as { result: number }).result; };
    const d = await db(), debts = await book("t=debts") as ExcelJS.Workbook;
    expect(total(debts, "Khách còn nợ", "Còn phải thu")).toBeCloseTo((await allBookingViews(today)).flatMap((v) => receivables(v.finance.dues, today)).reduce((t, x) => t + x.amount, 0), 0);
    expect(total(debts, "Còn nợ NCC", "Còn nợ")).toBeCloseTo(outstandingBySupplier(d.services, d.supplierPayments, d.bookings, undefined, guideCover(d)).reduce((t, g) => t + g.total, 0), 0);
    const m = today.slice(0, 7), rows = (await tourRows(acc, today, { m })).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(total(await book(`t=tours&m=${m}`) as ExcelJS.Workbook, "Lãi tour", "Lãi")).toBeCloseTo(rows.reduce((t, r) => t + r.profit, 0), 0);
    S.user = sales; expect(await book("t=debts")).toBe(403); S.user = acc;
  });
  it("lọc 1 quỹ: có số dư từng dòng, dòng cuối = số dư quỹ", async () => {
    const d = await db(), a = d.finAccounts.find((x) => x.currency === "USD" && d.finTxns.some((t) => t.accountId === x.id))!;
    const rows = await load(`m=all&acc=${a.id}`);
    expect(num(rows.at(-1)!["Số dư (USD)"])).toBeCloseTo(fundBalances([a], d.finTxns, d.settings.usdRate)[0].balance, 2);
  });
});

describe("sửa giao dịch", () => {
  const add = (o: Record<string, unknown> = {}) => insert("fin_txn", { kind: "EXPENSE", date: today, amount: 2 * M, currency: "VND", account_id: vnd, category_id: cat, created_by_id: sales.id, ...o });
  const edit = async (id: string, o: Record<string, unknown> = {}) => { const t = await txn(id); return FI.updateTxn(id, {}, fd({ date: t.date, accountId: t.accountId ?? "", categoryId: t.categoryId ?? "", ...o })); };

  it("quỹ, ngày, danh mục, hoá đơn, link chứng từ; ghi nhật ký cũ → mới; sales không sửa được", async () => {
    const id = await add();
    S.user = sales; expect((await edit(id, { note: "x" })).error).toBeTruthy(); S.user = acc;
    expect((await edit(id, { attachment: "javascript:alert(1)" })).fieldErrors?.attachment).toBeTruthy();
    expect((await edit(id, { date: addDays(today, 1) })).fieldErrors?.date).toBeTruthy();
    expect(await edit(id, { accountId: usd, hasInvoice: "on", note: "Tiền điện", attachment: "https://x.vn/hd" })).toEqual({ ok: true });
    // Sang quỹ USD: chốt tỷ giá lúc sửa
    expect(await txn(id)).toMatchObject({ accountId: usd, hasInvoice: true, note: "Tiền điện", attachment: "https://x.vn/hd", amount: 2 * M, fxRate: (await db()).settings.usdRate });
    const [log] = await q<{ detail: { from: Record<string, unknown>; to: Record<string, unknown> } }>("SELECT detail FROM app.audit_log WHERE entity_id = $1 AND action = 'update'", [id]);
    expect(log.detail).toMatchObject({ from: { accountId: vnd, note: null }, to: { accountId: usd, note: "Tiền điện" } });
    // Bỏ trống ô thì xoá giá trị cũ
    await edit(id); expect((await txn(id)).note).toBeUndefined();
  });

  it("không sửa khoản đã huỷ, khoản chờ xác nhận; quỹ chuyển đi / nhận về không đổi được", async () => {
    const off = await add({ voided_at: new Date() }), wait = await add({ needs_confirm: true });
    expect((await FI.updateTxn(off, {}, fd({ date: today }))).error).toBeTruthy();
    expect((await FI.updateTxn(wait, {}, fd({ date: today, categoryId: cat, accountId: vnd }))).error).toContain("chờ xác nhận");
    const move = await add({ kind: "TRANSFER", category_id: null, to_account_id: usd });
    expect(await edit(move, { accountId: usd, note: "Đổi USD" })).toEqual({ ok: true });
    expect(await txn(move)).toMatchObject({ accountId: vnd, toAccountId: usd, note: "Đổi USD" });
  });

  it("lô trả gộp sửa cả lô, đề nghị thanh toán đi theo; phí ngân hàng đi theo khoản tiền khách", async () => {
    const d = await db(), sv = d.services.filter((s) => s.status !== "CANCELLED").slice(0, 2), batch = (await q<{ id: string }>("SELECT gen_random_uuid() AS id"))[0].id;
    const req = await insert("payment_request", { kind: "FULL", amount: 3 * M, status: "PAID", paid_date: today, paid_account_id: vnd, requested_by_id: sales.id });
    const [a, b] = [await add({ kind: "SUPPLIER_PAY", category_id: null, ops_service_id: sv[0].id, booking_id: sv[0].bookingId, batch_id: batch, payment_request_id: req, amount: M }), await add({ kind: "SUPPLIER_PAY", category_id: null, ops_service_id: sv[1].id, booking_id: sv[1].bookingId, batch_id: batch, payment_request_id: req, amount: 2 * M })];
    const y = addDays(today, -1);
    expect(await edit(a, { date: y, ref: "UNC1" })).toEqual({ ok: true });
    for (const id of [a, b]) expect(await txn(id)).toMatchObject({ date: y, ref: "UNC1", accountId: vnd });
    expect((await q<{ d: string }>("SELECT to_char(paid_date, 'YYYY-MM-DD') AS d FROM app.payment_request WHERE id = $1", [req]))[0].d).toBe(y);

    const bk = d.bookings.find((x) => x.status !== "CANCELLED" && x.opsStatus !== "COMPLETED")!;
    const said = await add({ kind: "CUSTOMER_IN", category_id: null, booking_id: bk.id, amount: 1000 * 25_000, currency: "USD", original_amount: 1000, fx_rate: 25_000, account_id: null, needs_confirm: true });
    expect((await confirmCustomerPayments([{ id: said, accountId: usd, received: 980 }])).count).toBe(1);
    const fee = (await db()).finTxns.find((t) => t.batchId === said)!;
    expect(await edit(said, { accountId: vnd, date: y })).toEqual({ ok: true });
    expect(await txn(fee.id)).toMatchObject({ accountId: vnd, date: y });
    // Sửa riêng dòng phí: quỹ, ngày vẫn theo khoản khách
    expect(await edit(fee.id, { accountId: usd, date: today, note: "Phí Wise" })).toEqual({ ok: true });
    expect(await txn(fee.id)).toMatchObject({ accountId: vnd, date: y, note: "Phí Wise" });
  });

  it("đánh dấu có hoá đơn nhiều dòng", async () => {
    const [a, b] = [await add(), await add({ has_invoice: true })];
    expect(await FI.setTxnInvoices([a, b])).toEqual({ ok: true, count: 1 });
    expect((await txn(a)).hasInvoice).toBe(true);
  });
});

describe("nhập và cảnh báo", () => {
  it("số dư đầu kỳ đọc dấu chấm nghìn, số âm, số lẻ", async () => {
    S.user = (await db()).users.find((u) => u.role === "ADMIN")!;
    for (const [text, want] of [["500.000", 500_000], ["150.000.000", 150 * M], ["2.000,5", 2000.5], ["-1.500.000", -1.5 * M], ["", 0]] as const) {
      const name = `ZL đầu kỳ ${++n}`;
      expect(await FI.saveFund(null, {}, fd({ name, kind: "BANK", currency: "VND", openingBalance: text, openingDate: today }))).toEqual({ ok: true });
      expect((await db()).finAccounts.find((a) => a.name === name)!.openingBalance).toBe(want);
    }
    S.user = acc;
  });

  it("chi quá số dư, ngày cũ: báo trước, tick rồi mới ghi", async () => {
    const o = { kind: "EXPENSE", currency: "VND", accountId: vnd, categoryId: cat, amount: "999.000.000" };
    const r = await FI.saveTxn({}, fd({ ...o, date: today }));
    expect(r.fieldErrors?.confirm).toContain("ZL VND chỉ còn");
    expect((await FI.saveTxn({}, fd({ ...o, amount: "1.000", date: addDays(today, -70) }))).fieldErrors?.confirm).toContain("không vào số dư quỹ");
    expect(await FI.saveTxn({}, fd({ ...o, date: today, confirm: r.fieldErrors!.confirm }))).toEqual({ ok: true });
    // Quỹ chưa nhập số dư đầu kỳ thì không nhắc âm quỹ
    expect(await FI.saveTxn({}, fd({ ...o, accountId: usd, date: today }))).toEqual({ ok: true });
  });
});
