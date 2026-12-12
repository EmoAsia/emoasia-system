"use server";

/**
 * Module Tài chính (docs/ACCOUNTING-BASIC.md): form "+ Thu / chi", huỷ giao dịch / lô trả gộp,
 * quỹ & số dư đầu kỳ, danh mục thu chi, số HĐ VAT đầu ra. Mọi khoản tiền ghi qua recordTxn() (lib/data/fin-txn.ts).
 */
import { findBookingByRef } from "@/lib/domain/code";
import { stripThousands } from "@/lib/domain/money-text";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn, voidTxns } from "@/lib/data/fin-txn";
import { audit, db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { sendNotice } from "@/lib/data/trip-notify";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import type { FinTxn } from "@/lib/domain/finance/types";
import { serviceAmount } from "@/lib/domain/finance";
import { FIN_ACCOUNT_KINDS, PL_GROUPS, TXN_KINDS, type TxnKind } from "@/lib/domain/finance/types";
import { isImportCostLine } from "@/lib/domain/suppliers";
import { todayISO } from "@/lib/domain/dates";
import { canConfirmTxn, canManageFinance, canManageFunds, canOperateBooking, canVoidTxn, txnNeedsConfirm } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().max(500).optional().transform((v) => (v ? v : undefined));
const uuidOpt = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

const touch = () => revalidatePath("/", "layout");

/** Loại ghi được từ form Thu chi (tiền khách / trả NCC cũng ghi được ở booking / phiếu điều tour) */
const FORM_KINDS = TXN_KINDS;

const TxnSchema = z.object({
  kind: z.enum(FORM_KINDS),
  date,
  currency: z.enum(["VND", "USD"]).default("VND"),
  amount: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền")),
  fxRate: z.preprocess((v) => (v === "" ? undefined : stripThousands(v)), z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Tỉ giá phải > 0").optional()),
  accountId: uuidOpt,
  toAccountId: uuidOpt,
  categoryId: uuidOpt,
  bookingCode: opt,
  serviceId: uuidOpt,
  resourceId: uuidOpt,
  payKind: z.enum(["DEPOSIT", "BALANCE"]).optional().or(z.literal("")).transform((v) => v || undefined),
  method: opt,
  ref: opt,
  counterparty: opt,
  note: opt,
  recognizedMonth: z.string().optional().transform((v) => v || undefined).refine((v) => !v || /^\d{4}-(0[1-9]|1[0-2])$/.test(v), "Tháng không hợp lệ"),
  hasInvoice: z.string().optional(),
  confirmUnverified: z.string().optional(),
});

/** Cần chọn quỹ (tiền thật vào / ra quỹ nào) */
const NEEDS_FUND: TxnKind[] = ["EXPENSE", "INCOME", "TRANSFER", "GUIDE_ADVANCE", "GUIDE_RETURN"];

/** Form "+ Thu / chi" ở Tài chính › Thu chi */
export async function saveTxn(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền ghi thu chi" };
  const p = TxnSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
  const fx = v.currency === "USD" ? v.fxRate || d.settings.usdRate : 1;
  const amount = Math.round(v.amount * fx);
  const fund = (id?: string) => (id ? d.finAccounts.find((a) => a.id === id && a.active) : undefined);
  if (v.accountId && !fund(v.accountId)) return { fieldErrors: { accountId: "Quỹ không hợp lệ" } };
  if (NEEDS_FUND.includes(v.kind) && !v.accountId) return { fieldErrors: { accountId: "Chọn quỹ" } };
  let bookingId: string | undefined;
  if (v.bookingCode) {
    const b = findBookingByRef(d.bookings, v.bookingCode);
    if (b === "AMBIGUOUS") return { fieldErrors: { bookingCode: "Code trùng nhiều booking — nhập số booking (EA26-0142)" } };
    if (!b) return { fieldErrors: { bookingCode: "Không tìm thấy booking với số / code này" } };
    bookingId = b.id;
  }
  let unverified: string[] = [];
  const sv = v.serviceId ? d.services.find((x) => x.id === v.serviceId) : undefined;
  if (v.serviceId && !sv) return { fieldErrors: { serviceId: "Không tìm thấy dịch vụ" } };
  switch (v.kind) {
    case "CUSTOMER_IN":
    case "CUSTOMER_REFUND":
      if (!bookingId) return { fieldErrors: { bookingCode: "Nhập số booking" } };
      break;
    case "SUPPLIER_PAY": {
      if (!sv) return { fieldErrors: { serviceId: "Chọn dịch vụ cần trả" } };
      if (!sv.supplierId && sv.category !== "CANCELLATION" && !isImportCostLine(sv)) return { fieldErrors: { serviceId: "Gắn dịch vụ vào hồ sơ NCC trước khi trả" } };
      const paid = d.supplierPayments.filter((x) => x.opsServiceId === sv.id).reduce((t, x) => t + x.amount, 0);
      if (amount > serviceAmount(sv) - paid + 0.5) return { fieldErrors: { amount: `Dịch vụ chỉ còn phải trả ${Math.round(serviceAmount(sv) - paid).toLocaleString("vi-VN")}đ` } };
      bookingId = sv.bookingId;
      unverified = await unverifiedBankSuppliers([sv.supplierId]);
      if (unverified.length && v.confirmUnverified !== "on") return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
      break;
    }
    case "EXPENSE":
    case "INCOME": {
      const c = d.finCategories.find((x) => x.id === v.categoryId && x.active);
      if (!c) return { fieldErrors: { categoryId: "Chọn danh mục" } };
      if (c.direction !== (v.kind === "EXPENSE" ? "OUT" : "IN")) return { fieldErrors: { categoryId: v.kind === "EXPENSE" ? "Chọn danh mục chi" : "Chọn danh mục thu" } };
      // Gắn booking = cộng vào lãi tour; tour đã chốt thì số lãi đã khoá → phải mở lại tour trước
      if (bookingId && d.bookings.find((x) => x.id === bookingId)?.opsStatus === "COMPLETED") return { fieldErrors: { bookingCode: "Tour đã chốt — mở lại tour để ghi vào lãi tour, hoặc để trống booking" } };
      break;
    }
    case "TRANSFER":
      if (!fund(v.toAccountId)) return { fieldErrors: { toAccountId: "Chọn quỹ nhận" } };
      if (v.toAccountId === v.accountId) return { fieldErrors: { toAccountId: "Quỹ nhận phải khác quỹ chuyển" } };
      break;
    case "GUIDE_ADVANCE":
    case "GUIDE_SPEND":
    case "GUIDE_RETURN":
      if (!d.resources.some((r) => r.id === v.resourceId && r.kind === "GUIDE")) return { fieldErrors: { resourceId: "Chọn guide" } };
      if (sv) bookingId = sv.bookingId;
      break;
  }
  const s = await sql();
  const id = await s.tx(async (q) => {
    const txnId = await recordTxn(q, {
      kind: v.kind, date: v.date, amount, currency: v.currency, originalAmount: v.currency === "USD" ? v.amount : undefined, fxRate: v.currency === "USD" ? fx : undefined,
      accountId: v.accountId, toAccountId: v.kind === "TRANSFER" ? v.toAccountId : undefined,
      categoryId: v.kind === "EXPENSE" || v.kind === "INCOME" ? v.categoryId : undefined,
      bookingId, opsServiceId: v.kind === "SUPPLIER_PAY" || v.kind === "GUIDE_SPEND" ? sv?.id : undefined,
      resourceId: v.kind.startsWith("GUIDE_") ? v.resourceId : undefined,
      payKind: v.kind === "CUSTOMER_IN" ? v.payKind ?? "BALANCE" : undefined,
      method: v.method, ref: v.ref, counterparty: v.counterparty, note: v.note, createdById: user.id, needsConfirm: txnNeedsConfirm(user),
      ...(v.kind === "EXPENSE" || v.kind === "INCOME" ? { recognizedMonth: v.recognizedMonth, hasInvoice: v.hasInvoice === "on" } : {}),
    });
    if (v.kind === "SUPPLIER_PAY" && sv) {
      await insertRow(q, "ops_log", { bookingId: sv.bookingId, date: todayISO(), content: `Trả NCC ${sv.supplierName ?? ""}: ${sv.description} · ${amount.toLocaleString("vi-VN")}đ (Tài chính)`, byId: user.id });
    }
    if (v.kind === "CUSTOMER_IN" && bookingId && v.payKind === "DEPOSIT") {
      const b = d.bookings.find((x) => x.id === bookingId);
      if (b?.status === "PENDING") await updateRow(q, "booking", b.id, { status: "RECEIVED" });
    }
    return txnId;
  });
  await audit(user.id, "fin_txn", id, "create", { kind: v.kind, amount, date: v.date, bookingId, ...(unverified.length ? { unverifiedBank: unverified } : {}) });
  if (unverified.length && sv) {
    const b = d.bookings.find((x) => x.id === sv.bookingId);
    if (b) await notifyUnverifiedPay(s.query, b, user.id, [d.suppliers.find((x) => x.id === sv.supplierId)?.name ?? ""], amount);
  }
  touch();
  return { ok: true };
}

/** Huỷ một giao dịch hoặc cả lô trả gộp (không xoá cứng; ghi lý do + nhật ký) */
export async function voidTxn(target: { id?: string; batchId?: string }, reason: string): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  const why = reason.trim();
  if (!why) return { error: "Nhập lý do huỷ" };
  const d = await db();
  const ts = d.finTxns.filter((t) => !t.voidedAt && (target.batchId ? t.batchId === target.batchId : t.id === target.id));
  if (!ts.length) return { error: "Không tìm thấy giao dịch" };
  if (!ts.every((t) => canVoidTxn(user, t))) return { error: "Chỉ người ghi hoặc Quản lý được huỷ giao dịch này" };
  const s = await sql();
  const n = await s.tx(async (q) => {
    const count = await voidTxns(q, ts.map((t) => t.id), user.id, why.slice(0, 500));
    for (const bookingId of new Set(ts.map((t) => t.bookingId).filter((x): x is string => !!x))) {
      const sum = ts.filter((t) => t.bookingId === bookingId).reduce((a, t) => a + t.amount, 0);
      await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: `Huỷ giao dịch ${sum.toLocaleString("vi-VN")}đ: ${why}`, byId: user.id });
    }
    return count;
  });
  await audit(user.id, "fin_txn", target.id, target.batchId ? "void_batch" : "void", { batchId: target.batchId, ids: ts.map((t) => t.id), total: ts.reduce((a, t) => a + t.amount, 0), reason: why });
  touch();
  return { ok: true, count: n };
}

const FundSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên quỹ").max(100),
  kind: z.enum(FIN_ACCOUNT_KINDS),
  currency: z.enum(["VND", "USD"]),
  holder: opt,
  openingBalance: z.coerce.number({ invalid_type_error: "Nhập số" }).default(0),
  openingDate: z.string().optional().transform((v) => v || undefined).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ"),
  note: opt,
  active: z.string().optional(),
});

/** Quỹ & số dư đầu kỳ (Quản lý) */
export async function saveFund(fundId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFunds(user)) return { error: "Chỉ Quản lý được sửa quỹ" };
  const p = FundSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
  if (d.finAccounts.some((a) => a.id !== fundId && a.name.toLowerCase() === v.name.toLowerCase())) return { fieldErrors: { name: "Đã có quỹ trùng tên" } };
  // Người giữ chọn từ danh sách cấu hình; tên cũ đang gán (đã bỏ khỏi danh sách) vẫn giữ được
  const keptHolder = fundId ? d.finAccounts.find((a) => a.id === fundId)?.holder : undefined;
  if (v.holder && !(d.settings.fundHolders ?? []).includes(v.holder) && v.holder !== keptHolder) return { fieldErrors: { holder: "Chọn người giữ trong danh sách (Thông số kinh doanh › Danh mục chọn)" } };
  if (v.openingBalance !== 0 && !v.openingDate) return { fieldErrors: { openingDate: "Chọn ngày bắt đầu của số dư đầu kỳ" } };
  const row = { name: v.name, kind: v.kind, currency: v.currency, holder: v.holder ?? null, openingBalance: v.openingBalance, openingDate: v.openingDate ?? null, note: v.note ?? null };
  const q = (await sql()).query;
  if (fundId) {
    const old = d.finAccounts.find((a) => a.id === fundId);
    if (!old) return { error: "Không tìm thấy quỹ" };
    if (old.currency !== v.currency && d.finTxns.some((t) => t.accountId === fundId || t.toAccountId === fundId)) return { fieldErrors: { currency: "Quỹ đã có giao dịch — không đổi tiền tệ được" } };
    await updateRow(q, "fin_account", fundId, { ...row, active: v.active === "on" });
    await audit(user.id, "fin_account", fundId, "update", { from: old, to: row });
  } else {
    const id = await insertRow(q, "fin_account", { ...row, active: true, sort: d.finAccounts.length * 10 });
    await audit(user.id, "fin_account", typeof id === "string" ? id : undefined, "create", row);
  }
  touch();
  return { ok: true };
}

const CategorySchema = z.object({
  name: z.string().trim().min(1, "Nhập tên").max(100),
  direction: z.enum(["IN", "OUT"]),
  plGroup: z.enum(PL_GROUPS),
  ledgerCode: opt,
  active: z.string().optional(),
});

/** Danh mục thu chi (Quản lý) */
export async function saveCategory(catId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFunds(user)) return { error: "Chỉ Quản lý được sửa danh mục" };
  const p = CategorySchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  if ((v.plGroup === "SELLING" || v.plGroup === "ADMIN") && v.direction !== "OUT") return { fieldErrors: { plGroup: "Chi phí bán hàng / quản lý chỉ dùng cho khoản chi" } };
  const d = await db();
  if (d.finCategories.some((c) => c.id !== catId && c.name.toLowerCase() === v.name.toLowerCase())) return { fieldErrors: { name: "Đã có danh mục trùng tên" } };
  const row = { name: v.name, direction: v.direction, plGroup: v.plGroup, ledgerCode: v.ledgerCode ?? null };
  const q = (await sql()).query;
  if (catId) {
    const old = d.finCategories.find((c) => c.id === catId);
    if (!old) return { error: "Không tìm thấy danh mục" };
    if (old.direction !== v.direction && d.finTxns.some((t) => t.categoryId === catId)) return { fieldErrors: { direction: "Danh mục đã có giao dịch — không đổi thu / chi được" } };
    await updateRow(q, "fin_category", catId, { ...row, active: v.active === "on" });
    await audit(user.id, "fin_category", catId, "update", { from: old, to: row });
  } else {
    await insertRow(q, "fin_category", { ...row, active: true, sort: (d.finCategories.at(-1)?.sort ?? 0) + 10 });
    await audit(user.id, "fin_category", undefined, "create", row);
  }
  touch();
  return { ok: true };
}

/** Số HĐ VAT đầu ra của booking (chỉ ghi số — quyết định 8.6) */
export async function setVatInvoiceNo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const no = String(form.get("vatInvoiceNo") ?? "").trim().slice(0, 50);
  const b = (await db()).bookings.find((x) => x.id === bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  await updateRow((await sql()).query, "booking", b.id, { vatInvoiceNo: no || null });
  await audit(user.id, "booking", b.id, "vat_invoice_no", { from: b.vatInvoiceNo ?? null, to: no || null });
  touch();
  return { ok: true };
}

// ---------------- Kế toán kiểm soát: xác nhận / đánh dấu sai khoản do người ngoài Kế toán ghi ----------------

type TxnTarget = { id?: string; batchId?: string; /** Nhiều khoản (duyệt cả tour) */ ids?: string[] };
const pickTxns = (txns: FinTxn[], t: TxnTarget) =>
  txns.filter((x) => !x.voidedAt && (t.ids ? t.ids.includes(x.id) : t.batchId ? x.batchId === t.batchId : x.id === t.id));

/** Kế toán xác nhận đã đối chiếu (sao kê / chứng từ) một khoản, một lô hoặc nhiều khoản (xác nhận cả tour) — xoá cờ báo sai nếu có */
export async function confirmTxns(target: TxnTarget): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  if (!canConfirmTxn(user)) return { error: "Chỉ Kế toán / Quản lý xác nhận được" };
  const ts = pickTxns((await db()).finTxns, target).filter((x) => x.needsConfirm);
  if (!ts.length) return { error: "Không có khoản nào chờ xác nhận" };
  const q = (await sql()).query;
  await q(
    `UPDATE app.fin_txn SET needs_confirm = false, confirmed_at = now(), confirmed_by_id = $2, flag_note = NULL, flagged_at = NULL, flagged_by_id = NULL WHERE id = ANY($1::uuid[])`,
    [ts.map((x) => x.id), user.id],
  );
  await audit(user.id, "fin_txn", target.id ?? target.batchId ?? ts[0].bookingId, "confirm", { ids: ts.map((x) => x.id), total: ts.reduce((a, x) => a + x.amount, 0) });
  touch();
  return { ok: true, count: ts.length };
}

/** Kế toán đánh dấu sai (kèm lý do): khoản giữ nguyên, báo người ghi tự huỷ / ghi lại */
export async function flagTxns(target: TxnTarget, note: string): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!canConfirmTxn(user)) return { error: "Chỉ Kế toán / Quản lý đánh dấu được" };
  const why = note.trim().slice(0, 500);
  if (!why) return { error: "Nhập lý do" };
  const d = await db();
  const ts = pickTxns(d.finTxns, target).filter((x) => x.needsConfirm);
  if (!ts.length) return { error: "Không có khoản nào chờ xác nhận" };
  const s = await sql();
  await s.tx(async (q) => {
    await q(`UPDATE app.fin_txn SET flag_note = $2, flagged_at = now(), flagged_by_id = $3 WHERE id = ANY($1::uuid[])`, [ts.map((x) => x.id), why, user.id]);
    const total = ts.reduce((a, x) => a + x.amount, 0);
    const text = `Kế toán báo sai khoản ${TXN_KIND_LABEL[ts[0].kind].toLowerCase()} ${Math.round(total).toLocaleString("vi-VN")}đ ngày ${ts[0].date.split("-").reverse().join("/")}: ${why} — huỷ và ghi lại cho đúng`;
    for (const by of new Set(ts.map((x) => x.createdById).filter((x): x is string => !!x && x !== user.id))) {
      const b = d.bookings.find((x) => x.id === ts.find((t) => t.createdById === by)?.bookingId);
      if (b) await sendNotice(q, b, user.id, [by], text, "BOOKING_CHANGED");
      else await insertRow(q, "notification", { userId: by, actorId: user.id, kind: "BOOKING_CHANGED", text });
    }
  });
  await audit(user.id, "fin_txn", target.id ?? target.batchId, "flag", { ids: ts.map((x) => x.id), note: why });
  touch();
  return { ok: true };
}

// ---------------- Tạm ứng guide ghi từ phiếu điều tour (điều hành phụ trách hoặc Kế toán) ----------------

const GuideTxnSchema = z.object({
  kind: z.enum(["GUIDE_ADVANCE", "GUIDE_RETURN", "GUIDE_SPEND"]),
  date,
  resourceId: z.string().uuid("Chọn guide"),
  accountId: uuidOpt,
  amount: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền")),
  method: opt,
  note: opt,
});

export async function saveGuideTxn(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const d = await db();
  const b = d.bookings.find((x) => x.id === bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Chỉ điều hành phụ trách hoặc Kế toán ghi được tạm ứng guide" };
  const p = GuideTxnSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  if (!d.resources.some((r) => r.id === v.resourceId && r.kind === "GUIDE")) return { fieldErrors: { resourceId: "Chọn guide" } };
  if (v.kind !== "GUIDE_SPEND" && !v.accountId) return { fieldErrors: { accountId: "Chọn quỹ" } };
  if (v.accountId && !d.finAccounts.some((a) => a.id === v.accountId && a.active)) return { fieldErrors: { accountId: "Quỹ không hợp lệ" } };
  const s = await sql();
  const id = await s.tx(async (q) => {
    const txnId = await recordTxn(q, {
      kind: v.kind, date: v.date, amount: Math.round(v.amount), resourceId: v.resourceId, bookingId: b.id,
      accountId: v.kind === "GUIDE_SPEND" ? undefined : v.accountId, method: v.method, note: v.note,
      createdById: user.id, needsConfirm: txnNeedsConfirm(user),
    });
    const guide = d.resources.find((r) => r.id === v.resourceId)?.name ?? "guide";
    await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `${TXN_KIND_LABEL[v.kind]} ${guide}: ${Math.round(v.amount).toLocaleString("vi-VN")}đ`, byId: user.id });
    return txnId;
  });
  await audit(user.id, "fin_txn", id, "create", { kind: v.kind, amount: v.amount, bookingId: b.id, resourceId: v.resourceId });
  touch();
  return { ok: true };
}
