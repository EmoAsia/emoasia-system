"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { financeLockError, periodLockError } from "@/lib/data/finance-guard";
import { SETTLEMENT_DISABLED, settlementOn } from "@/lib/data/features";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import {
  ADJUSTMENT_KINDS, FIN_ACCOUNT_KINDS, GUIDE_LEDGER_KINDS, canSubmitSettlement, settlementChecks, settlementFigures, settlementSnapshot, vatFromGross,
} from "@/lib/domain/accounting";
import { todayISO } from "@/lib/domain/dates";
import { serviceAmount } from "@/lib/domain/finance";
import { IMPORT_COST_DESCRIPTION } from "@/lib/domain/suppliers";
import type { Booking, User } from "@/lib/domain/types";
import type { DB } from "@/lib/data/seed";
import { can, canEditOps, canManageFinance, canPrepareSettlement, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const touch = () => revalidatePath("/", "layout");
const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const uuidOpt = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);
const amount = z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

async function ctx(bookingId?: string): Promise<{ user: User; d: DB; b?: Booking; error?: string }> {
  const user = await requireUser();
  const d = await db();
  if (!(await settlementOn())) return { user, d, error: SETTLEMENT_DISABLED };
  if (bookingId === undefined) return { user, d };
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b)) return { user, d, error: "Không tìm thấy booking" };
  return { user, d, b };
}

function figuresFor(d: DB, b: Booking) {
  const services = d.services.filter((s) => s.bookingId === b.id);
  return {
    services,
    f: settlementFigures({
      booking: b,
      services,
      payments: d.payments.filter((p) => p.bookingId === b.id),
      supplierPayments: d.supplierPayments,
      adjustments: d.adjustments.filter((a) => a.bookingId === b.id),
      ledger: d.guideLedger.filter((g) => g.bookingId === b.id),
      budget: d.budgets.find((x) => x.bookingId === b.id),
    }),
  };
}

async function notify(userIds: string[], actor: User, b: Booking, text: string) {
  const q = (await sql()).query;
  for (const uid of [...new Set(userIds)].filter((x) => x !== actor.id)) {
    await insertRow(q, "notification", { userId: uid, actorId: actor.id, kind: "SETTLEMENT", bookingId: b.id, requestId: b.requestId, text });
  }
}

// Người nhận tin quyết toán: team Kế toán (phân nhóm) có quyền tài chính (role)
const financeUsers = (d: DB) => d.users.filter((u) => (u.teams ?? []).includes("ACCOUNTING") && can(u, "finance.manage")).map((u) => u.id);

// ---------------- Phát sinh: thu thêm / giảm giá / phí huỷ ----------------

export async function addAdjustment(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!(canPrepareSettlement(user) || canManageFinance(user))) return { error: "Bạn không có quyền" };
  const p = z.object({ kind: z.enum(ADJUSTMENT_KINDS), amount, date, reason: z.string().trim().min(2, "Nhập lý do") }).safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const lock = financeLockError(d, b, p.data.date);
  if (lock) return { error: lock };
  await insertRow((await sql()).query, "booking_adjustment", { bookingId: b.id, ...p.data, createdById: user.id });
  await audit(user.id, "booking", b.id, "adjustment.create", p.data);
  touch();
  return { ok: true };
}

export async function deleteAdjustment(bookingId: string, id: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!(canPrepareSettlement(user) || canManageFinance(user))) return { error: "Bạn không có quyền" };
  const a = d.adjustments.find((x) => x.id === id && x.bookingId === b.id);
  if (!a) return { error: "Không tìm thấy" };
  const lock = financeLockError(d, b, a.date);
  if (lock) return { error: lock };
  await (await sql()).query("DELETE FROM app.booking_adjustment WHERE id = $1", [id]);
  await audit(user.id, "booking", b.id, "adjustment.delete", { kind: a.kind, amount: a.amount, reason: a.reason });
  touch();
  return { ok: true };
}

// ---------------- Sổ guide ----------------

const GuideSchema = z.object({
  resourceId: z.string().uuid("Chọn guide"),
  kind: z.enum(GUIDE_LEDGER_KINDS),
  amount,
  date,
  accountId: uuidOpt,
  opsServiceId: uuidOpt,
  receiptUrl: opt,
  note: opt,
});

export async function addGuideEntry(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canPrepareSettlement(user)) return { error: "Bạn không có quyền" };
  const p = GuideSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const lock = financeLockError(d, b, v.date);
  if (lock) return { error: lock };
  if (!d.resources.some((r) => r.id === v.resourceId)) return { fieldErrors: { resourceId: "Chọn guide" } };
  if (v.kind !== "SPEND" && !v.accountId) return { fieldErrors: { accountId: "Chọn quỹ" } };
  if (v.receiptUrl && !/^https?:\/\//i.test(v.receiptUrl)) return { fieldErrors: { receiptUrl: "Link phải bắt đầu bằng http(s)://" } };
  const sv = v.opsServiceId ? d.services.find((s) => s.id === v.opsServiceId && s.bookingId === b.id) : undefined;
  if (v.kind === "SPEND" && v.opsServiceId && !sv) return { fieldErrors: { opsServiceId: "Dịch vụ không thuộc booking này" } };
  if (sv) {
    const paid = d.supplierPayments.filter((x) => x.opsServiceId === sv.id).reduce((t, x) => t + x.amount, 0);
    if (v.amount > serviceAmount(sv) - paid + 0.5) return { fieldErrors: { amount: `Dịch vụ chỉ còn phải trả ${Math.round(serviceAmount(sv) - paid).toLocaleString("vi-VN")}đ` } };
  }
  const guide = d.resources.find((r) => r.id === v.resourceId)!;
  const s = await sql();
  await s.tx(async (q) => {
    // Guide chi hộ cho 1 dịch vụ → ghi luôn là đã trả NCC (tiền từ tạm ứng)
    const spId = v.kind === "SPEND" && sv
      ? await insertRow(q, "supplier_payment", { opsServiceId: sv.id, date: v.date, amount: v.amount, method: `Guide ${guide.name} chi`, note: v.note, createdById: user.id })
      : undefined;
    await insertRow(q, "guide_ledger", {
      bookingId: b.id, resourceId: v.resourceId, kind: v.kind, amount: v.amount, date: v.date,
      accountId: v.kind === "SPEND" ? undefined : v.accountId, opsServiceId: sv?.id, supplierPaymentId: spId,
      receiptUrl: v.receiptUrl, note: v.note, createdById: user.id,
    });
  });
  await audit(user.id, "booking", b.id, "guide_ledger.create", { kind: v.kind, amount: v.amount, guide: guide.name });
  touch();
  return { ok: true };
}

export async function deleteGuideEntry(bookingId: string, id: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canPrepareSettlement(user)) return { error: "Bạn không có quyền" };
  const e = d.guideLedger.find((x) => x.id === id && x.bookingId === b.id);
  if (!e) return { error: "Không tìm thấy" };
  const lock = financeLockError(d, b, e.date);
  if (lock) return { error: lock };
  const s = await sql();
  await s.tx(async (q) => {
    await q("DELETE FROM app.guide_ledger WHERE id = $1", [id]);
    if (e.supplierPaymentId) await q("DELETE FROM app.supplier_payment WHERE id = $1", [e.supplierPaymentId]);
  });
  await audit(user.id, "booking", b.id, "guide_ledger.delete", { kind: e.kind, amount: e.amount });
  touch();
  return { ok: true };
}

// ---------------- Quyết toán: gửi / trả lại / duyệt / mở lại ----------------

export async function submitSettlement(bookingId: string, note?: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canPrepareSettlement(user)) return { error: "Bạn không có quyền" };
  if (b.settlementStatus === "APPROVED") return { error: "Booking đã quyết toán" };
  if (b.settlementStatus === "SUBMITTED") return { error: "Đã gửi, đang chờ duyệt" };
  const { services, f } = figuresFor(d, b);
  const checks = settlementChecks(b, f, services, todayISO(), IMPORT_COST_DESCRIPTION);
  if (!canSubmitSettlement(checks)) return { error: `Chưa đủ điều kiện: ${checks.filter((c) => !c.ok && c.blocking).map((c) => c.label).join("; ")}` };
  await updateRow((await sql()).query, "booking", b.id, {
    settlementStatus: "SUBMITTED", settlementSubmittedAt: new Date(), settlementSubmittedById: user.id, settlementNote: note?.trim() || null,
  });
  await audit(user.id, "booking", b.id, "settlement.submit", { revenue: f.revenue, cost: f.cost, profit: f.profit, warnings: checks.filter((c) => !c.ok).map((c) => c.key) });
  await notify(financeUsers(d), user, b, `${user.name} gửi quyết toán ${b.code} — lãi ${Math.round(f.profit).toLocaleString("vi-VN")}đ`);
  touch();
  return { ok: true };
}

export async function returnSettlement(bookingId: string, reason: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  const r = reason.trim();
  // Kế toán trả lại, hoặc người gửi tự rút lại
  const self = b.settlementSubmittedById === user.id && canPrepareSettlement(user);
  if (!(canManageFinance(user) || self)) return { error: "Bạn không có quyền" };
  if (b.settlementStatus !== "SUBMITTED") return { error: "Quyết toán không ở trạng thái chờ duyệt" };
  if (!r && !self) return { error: "Nhập lý do trả lại" };
  await updateRow((await sql()).query, "booking", b.id, { settlementStatus: "OPEN", settlementNote: r || null });
  await audit(user.id, "booking", b.id, "settlement.return", { reason: r });
  if (b.settlementSubmittedById && !self) await notify([b.settlementSubmittedById, ...(b.opsOwnerId ? [b.opsOwnerId] : [])], user, b, `${user.name} trả lại quyết toán ${b.code}: ${r}`);
  touch();
  return { ok: true };
}

export async function approveSettlement(bookingId: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canManageFinance(user)) return { error: "Chỉ kế toán / quản trị được duyệt quyết toán" };
  if (b.settlementStatus !== "SUBMITTED") return { error: "Quyết toán chưa được gửi duyệt" };
  const { services, f } = figuresFor(d, b);
  const checks = settlementChecks(b, f, services, todayISO(), IMPORT_COST_DESCRIPTION);
  if (!canSubmitSettlement(checks)) return { error: "Số liệu đã thay đổi, không còn đủ điều kiện — trả lại cho điều hành" };
  const lock = periodLockError(d, b.endDate);
  if (lock) return { error: `${lock} — mở khoá tháng ghi nhận trước khi duyệt` };
  const now = new Date();
  await updateRow((await sql()).query, "booking", b.id, {
    settlementStatus: "APPROVED", settledAt: now, settledById: user.id, settlementSnapshot: settlementSnapshot(f, now.toISOString()), settlementLegacy: false,
  });
  await audit(user.id, "booking", b.id, "settlement.approve", { revenue: f.revenue, cost: f.cost, fees: f.fees, profit: f.profit });
  if (b.settlementSubmittedById) await notify([b.settlementSubmittedById], user, b, `${user.name} đã duyệt quyết toán ${b.code}`);
  touch();
  return { ok: true };
}

export async function reopenSettlement(bookingId: string, reason: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canManageFinance(user)) return { error: "Chỉ kế toán / quản trị được mở lại quyết toán" };
  if (b.settlementStatus !== "APPROVED") return { error: "Booking chưa quyết toán" };
  if (!reason.trim()) return { error: "Nhập lý do mở lại" };
  const lock = periodLockError(d, b.endDate);
  if (lock) return { error: `${lock} — mở khoá tháng trước` };
  await updateRow((await sql()).query, "booking", b.id, { settlementStatus: "OPEN", settledAt: null, settledById: null, settlementNote: `Mở lại: ${reason.trim()}` });
  await audit(user.id, "booking", b.id, "settlement.reopen", { reason: reason.trim(), snapshot: b.settlementSnapshot ?? null, legacy: !!b.settlementLegacy });
  touch();
  return { ok: true };
}

/** Duyệt nhanh nhiều booking đang chờ (trang Quyết toán) */
export async function approveSettlements(ids: string[]): Promise<{ ok: number; errors: string[] }> {
  const errors: string[] = [];
  let ok = 0;
  for (const id of ids.slice(0, 100)) {
    const r = await approveSettlement(id);
    if (r.error) errors.push(`${(await getBooking(id))?.code ?? id}: ${r.error}`);
    else ok++;
  }
  return { ok, errors };
}

// ---------------- Quỹ ----------------

const AccountSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên quỹ").max(80),
  kind: z.enum(FIN_ACCOUNT_KINDS),
  currency: z.enum(["VND", "USD"]),
  ledgerCode: opt,
  sort: z.coerce.number().int().default(0),
  note: opt,
  active: z.string().optional().transform((v) => v === "on"),
});

export async function saveAccount(id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const p = AccountSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  if (d.finAccounts.some((a) => a.id !== id && a.name.toLowerCase() === p.data.name.toLowerCase())) return { fieldErrors: { name: "Tên quỹ đã có" } };
  const q = (await sql()).query;
  if (id) {
    if (!d.finAccounts.some((a) => a.id === id)) return { error: "Không tìm thấy quỹ" };
    await updateRow(q, "fin_account", id, { ...p.data, ledgerCode: p.data.ledgerCode ?? null, note: p.data.note ?? null });
  } else {
    await insertRow(q, "fin_account", { ...p.data, active: true });
  }
  await audit(user.id, "fin_account", id ?? undefined, id ? "update" : "create", p.data);
  touch();
  return { ok: true };
}

const EntrySchema = z.object({
  accountId: z.string().uuid("Chọn quỹ"),
  kind: z.enum(["OPENING", "TRANSFER", "OTHER_IN", "OTHER_OUT", "BANK_FEE"]),
  amount,
  date,
  toAccountId: uuidOpt,
  note: opt,
});

/** Bút toán quỹ: số dư đầu kỳ, chuyển quỹ (2 dòng), thu/chi khác, phí ngân hàng */
export async function addFinEntry(_: FormState, form: FormData): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const p = EntrySchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const lock = periodLockError(d, v.date);
  if (lock) return { error: lock };
  if (!d.finAccounts.some((a) => a.id === v.accountId)) return { fieldErrors: { accountId: "Chọn quỹ" } };
  if (v.kind === "TRANSFER" && (!v.toAccountId || v.toAccountId === v.accountId || !d.finAccounts.some((a) => a.id === v.toAccountId))) {
    return { fieldErrors: { toAccountId: "Chọn quỹ nhận khác quỹ chuyển" } };
  }
  if (v.kind !== "OTHER_IN" && v.kind !== "OPENING" && v.kind !== "TRANSFER" && !v.note) return { fieldErrors: { note: "Nhập nội dung" } };
  const signed = v.kind === "OPENING" || v.kind === "OTHER_IN" ? v.amount : -v.amount;
  const s = await sql();
  await s.tx(async (q) => {
    if (v.kind === "TRANSFER") {
      const transferId = randomUUID();
      const from = d.finAccounts.find((a) => a.id === v.accountId)!.name;
      const to = d.finAccounts.find((a) => a.id === v.toAccountId)!.name;
      await insertRow(q, "fin_entry", { accountId: v.accountId, date: v.date, kind: "TRANSFER", amount: -v.amount, transferId, note: v.note ?? `Chuyển sang ${to}`, createdById: user.id });
      await insertRow(q, "fin_entry", { accountId: v.toAccountId, date: v.date, kind: "TRANSFER", amount: v.amount, transferId, note: v.note ?? `Nhận từ ${from}`, createdById: user.id });
    } else {
      await insertRow(q, "fin_entry", { accountId: v.accountId, date: v.date, kind: v.kind, amount: signed, note: v.note ?? (v.kind === "OPENING" ? "Số dư đầu kỳ" : undefined), createdById: user.id });
    }
  });
  await audit(user.id, "fin_entry", undefined, "create", v);
  touch();
  return { ok: true };
}

export async function deleteFinEntry(id: string): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const e = d.finEntries.find((x) => x.id === id);
  if (!e) return { error: "Không tìm thấy" };
  const lock = periodLockError(d, e.date);
  if (lock) return { error: lock };
  const q = (await sql()).query;
  if (e.transferId) await q("DELETE FROM app.fin_entry WHERE transfer_id = $1", [e.transferId]);
  else await q("DELETE FROM app.fin_entry WHERE id = $1", [id]);
  await audit(user.id, "fin_entry", undefined, "delete", { kind: e.kind, amount: e.amount, date: e.date });
  touch();
  return { ok: true };
}

/** Số dư theo sao kê / kiểm quỹ để đối chiếu */
export async function saveStatement(_: FormState, form: FormData): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const p = z.object({ accountId: z.string().uuid("Chọn quỹ"), date, balance: z.coerce.number({ invalid_type_error: "Nhập số" }), note: opt }).safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  if (!d.finAccounts.some((a) => a.id === p.data.accountId)) return { fieldErrors: { accountId: "Chọn quỹ" } };
  await (await sql()).query(
    `INSERT INTO app.fin_statement (account_id, date, balance, note, created_by_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (account_id, date) DO UPDATE SET balance = EXCLUDED.balance, note = EXCLUDED.note`,
    [p.data.accountId, p.data.date, p.data.balance, p.data.note ?? null, user.id],
  );
  touch();
  return { ok: true };
}

// ---------------- Khoá sổ ----------------

const month = z.string().regex(/^\d{4}-\d{2}$/);

export async function lockPeriod(m: string, note?: string): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  if (!month.safeParse(m).success) return { error: "Tháng không hợp lệ" };
  if (m >= todayISO().slice(0, 7)) return { error: "Chỉ khoá được tháng đã qua" };
  if (d.finPeriods.some((p) => p.month === m)) return { error: "Tháng đã khoá" };
  await insertRow((await sql()).query, "fin_period", { month: m, lockedById: user.id, note: note?.trim() || undefined });
  await audit(user.id, "fin_period", undefined, "lock", { month: m, note });
  touch();
  return { ok: true };
}

export async function unlockPeriod(m: string, reason: string): Promise<FormState> {
  const { user, error } = await ctx();
  if (error) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  if (!reason.trim()) return { error: "Nhập lý do mở khoá" };
  await (await sql()).query("DELETE FROM app.fin_period WHERE month = $1", [m]);
  await audit(user.id, "fin_period", undefined, "unlock", { month: m, reason: reason.trim() });
  touch();
  return { ok: true };
}

// ---------------- Hoá đơn (F3) ----------------

const BuyerSchema = z.object({
  vatRequired: z.enum(["", "yes", "no"]).transform((v) => (v === "yes" ? true : v === "no" ? false : null)),
  invoiceBuyerName: opt,
  invoiceTaxCode: opt,
  invoiceAddress: opt,
  invoiceEmail: z.string().trim().email("Email không hợp lệ").optional().or(z.literal("")).transform((v) => v || undefined),
});

/** Khách lấy VAT? + thông tin xuất hoá đơn. Sales của booking, điều hành, kế toán đều sửa được. */
export async function saveInvoiceInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!(canManageFinance(user) || canEditOps(user) || b.salesId === user.id)) return { error: "Bạn không có quyền" };
  const p = BuyerSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  await updateRow((await sql()).query, "booking", b.id, {
    vatRequired: v.vatRequired, invoiceBuyerName: v.invoiceBuyerName ?? null, invoiceTaxCode: v.invoiceTaxCode ?? null,
    invoiceAddress: v.invoiceAddress ?? null, invoiceEmail: v.invoiceEmail ?? null,
  });
  await audit(user.id, "booking", b.id, "invoice_info", v);
  touch();
  return { ok: true };
}

export async function addSalesInvoice(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canManageFinance(user)) return { error: "Chỉ kế toán ghi hoá đơn đầu ra" };
  const p = z
    .object({ invoiceNo: z.string().trim().min(1, "Nhập số hoá đơn").max(50), invoiceDate: date, amount, vatRate: z.coerce.number().min(0).max(20), vatAmount: z.string().optional(), note: opt })
    .safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const lock = periodLockError(d, v.invoiceDate);
  if (lock) return { error: lock };
  if (d.salesInvoices.some((x) => x.invoiceNo === v.invoiceNo && x.invoiceDate.slice(0, 4) === v.invoiceDate.slice(0, 4))) return { fieldErrors: { invoiceNo: "Số hoá đơn đã dùng trong năm" } };
  const vatAmount = v.vatAmount && v.vatAmount.trim() !== "" ? Number(v.vatAmount) : vatFromGross(v.amount, v.vatRate);
  if (!Number.isFinite(vatAmount) || vatAmount < 0) return { fieldErrors: { vatAmount: "Nhập số" } };
  await insertRow((await sql()).query, "sales_invoice", { bookingId: b.id, invoiceNo: v.invoiceNo, invoiceDate: v.invoiceDate, amount: v.amount, vatRate: v.vatRate, vatAmount, note: v.note, createdById: user.id });
  if (b.vatRequired !== true) await updateRow((await sql()).query, "booking", b.id, { vatRequired: true });
  await audit(user.id, "booking", b.id, "sales_invoice.create", { ...v, vatAmount });
  touch();
  return { ok: true };
}

export async function deleteSalesInvoice(bookingId: string, id: string): Promise<FormState> {
  const { user, d, b, error } = await ctx(bookingId);
  if (error || !b) return { error };
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const inv = d.salesInvoices.find((x) => x.id === id && x.bookingId === b.id);
  if (!inv) return { error: "Không tìm thấy" };
  const lock = periodLockError(d, inv.invoiceDate);
  if (lock) return { error: lock };
  await (await sql()).query("DELETE FROM app.sales_invoice WHERE id = $1", [id]);
  await audit(user.id, "booking", b.id, "sales_invoice.delete", { invoiceNo: inv.invoiceNo });
  touch();
  return { ok: true };
}

/** Hoá đơn đầu vào: số HĐ, ngày nhận, giá trị, tiền thuế */
export async function saveSupplierInvoice(serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, d, error } = await ctx();
  if (error) return { error };
  if (!(canManageFinance(user) || canEditOps(user))) return { error: "Bạn không có quyền" };
  const sv = d.services.find((s) => s.id === serviceId);
  const svb = sv && d.bookings.find((x) => x.id === sv.bookingId);
  if (!sv || (!canManageFinance(user) && !(svb && canSeeBooking(user, svb)))) return { error: "Không tìm thấy dịch vụ" };
  const num = z.string().optional().transform((v) => (v && v.trim() !== "" ? Number(v.replace(/[.,\s]/g, "")) : null)).refine((v) => v === null || (Number.isFinite(v) && v >= 0), "Nhập số");
  const p = z
    .object({ invoiceNo: opt, invoiceReceivedAt: z.string().optional().transform((v) => v || null).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ"), invoiceAmount: num, invoiceVatAmount: num })
    .safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const lock = periodLockError(d, p.data.invoiceReceivedAt ?? undefined);
  if (lock) return { error: lock };
  await updateRow((await sql()).query, "ops_service", sv.id, {
    invoiceNo: p.data.invoiceNo ?? null, invoiceReceivedAt: p.data.invoiceReceivedAt, invoiceAmount: p.data.invoiceAmount, invoiceVatAmount: p.data.invoiceVatAmount,
    ...(p.data.invoiceNo && sv.vat !== "VAT" ? { vat: "VAT" } : {}),
  });
  await audit(user.id, "ops_service", sv.bookingId, "supplier_invoice", p.data);
  touch();
  return { ok: true };
}
