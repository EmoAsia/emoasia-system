"use server";

/**
 * Module Tài chính (docs/ACCOUNTING-BASIC.md): form "+ Thu / chi", sửa / huỷ giao dịch / lô trả gộp,
 * quỹ & số dư đầu kỳ, trả trước NCC, danh mục thu chi, số HĐ VAT đầu ra. Mọi khoản tiền ghi qua recordTxn() (lib/data/fin-txn.ts).
 * Hoàn tiền khách, NCC hoàn: actions/refunds.ts; tạm ứng + quyết toán guide: actions/guide-settle.ts.
 */
import { txnFormData } from "@/lib/data/txn-form";
import { keepNewer, pickOf } from "@/lib/form-merge";
import { findBookingByRef } from "@/lib/domain/code";
import { stripThousands } from "@/lib/domain/money-text";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { editTxns, fundFixed, recordTxn, sentBefore, voidTxns, type TxnPatch } from "@/lib/data/fin-txn";
import { ensurePrepaidFund, fundError } from "@/lib/data/funds";
import { assertPayable, assertRefundable, assertSupplierRefund, assertTourOpen, guideHeld, lockBookings, PayError, txOrError } from "@/lib/data/pay-guard";
import { claimForOnlyInvoice } from "@/lib/data/customer-pay";
import { rowsOf } from "@/lib/data/core-cache";
import { audit, computeView, db } from "@/lib/data/repo";
import { confirmed, customerPayWarning, fundWarning } from "@/lib/domain/pay-check";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { notifySales, sendNotice } from "@/lib/data/trip-notify";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import { serviceAmount } from "@/lib/domain/finance";
import { FIN_ACCOUNT_KINDS, PL_GROUPS, TXN_KINDS, type TxnKind } from "@/lib/domain/finance/types";
import { missingPayee } from "@/lib/domain/suppliers";
import { todayISO } from "@/lib/domain/dates";
import type { FinTxn } from "@/lib/domain/finance/types";
import type { Booking } from "@/lib/domain/types";
import { canManageFinance, canManageFunds, canVoidTxn } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().max(500).optional().transform((v) => (v ? v : undefined));
const uuidOpt = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);
/** Ngày tiền đã vào / ra: gõ nhầm năm là khoản đó mất khỏi báo cáo tháng */
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày").refine((v) => v <= todayISO(), "Ngày không sau hôm nay");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

/** Dữ liệu form "+ Thu / chi", null = không có quyền */
export async function loadTxnForm() {
  const user = await requireUser();
  return canManageFinance(user) ? txnFormData(await db(), user, todayISO()) : null;
}

const touch = () => revalidatePath("/", "layout");

const month = z.string().optional().transform((v) => v || undefined).refine((v) => !v || /^\d{4}-(0[1-9]|1[0-2])$/.test(v), "Tháng không hợp lệ");
const link = z.string().trim().max(1000).optional().transform((v) => v || undefined).refine((v) => !v || /^https?:\/\//.test(v), "Link phải bắt đầu bằng http(s)://");

/** Loại ghi được từ form Thu chi (tiền khách / trả NCC cũng ghi được ở booking / phiếu điều tour) */
const FORM_KINDS = TXN_KINDS;

const TxnSchema = z.object({
  kind: z.enum(FORM_KINDS),
  date,
  currency: z.enum(["VND", "USD"]).default("VND"),
  amount: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền")),
  fxRate: z.preprocess((v) => (v === "" ? undefined : stripThousands(v)), z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Tỷ giá phải > 0").optional()),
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
  recognizedMonth: month,
  hasInvoice: z.string().optional(),
  attachment: link,
  confirmUnverified: z.string().optional(),
  /** Đã xem cảnh báo trùng / số lạ, vẫn ghi */
  confirm: z.string().optional(),
  /** Mã của lần mở form (sentBefore): bấm Lưu lại sau khi mất mạng không ghi hai lần */
  opId: z.string().uuid().optional().catch(undefined),
});

/** Cần chọn quỹ (tiền thật vào / ra quỹ nào) */
const NEEDS_FUND: TxnKind[] = ["CUSTOMER_IN", "CUSTOMER_REFUND", "SUPPLIER_PAY", "SUPPLIER_REFUND", "EXPENSE", "INCOME", "TRANSFER", "GUIDE_ADVANCE", "GUIDE_RETURN"];

/** Form "+ Thu / chi" ở Tài chính › Thu chi */
export async function saveTxn(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền ghi thu chi" };
  const p = TxnSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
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
  // USD không nhập tỷ giá: tiền của booking USD theo tỷ giá booking (không thì khách trả đủ vẫn hiện còn nợ), còn lại theo Thông số
  const bk = bookingId ? d.bookings.find((x) => x.id === bookingId) : undefined;
  const isCustomer = v.kind === "CUSTOMER_IN" || v.kind === "CUSTOMER_REFUND";
  const fx = v.currency === "USD" ? v.fxRate || (isCustomer && bk?.currency === "USD" ? bk.fxRate : undefined) || d.settings.usdRate : 1;
  const amount = Math.round(v.amount * fx);
  let unverified: string[] = [];
  const sv = v.serviceId ? d.services.find((x) => x.id === v.serviceId) : undefined;
  if (v.serviceId && !sv) return { fieldErrors: { serviceId: "Không tìm thấy dịch vụ" } };
  const sent = sentBefore(d.finTxns, v.opId, { kind: v.kind, date: v.date, amount, bookingId: sv?.bookingId ?? bookingId });
  if (sent) return sent;
  const paidAs = { currency: v.currency, originalAmount: v.currency === "USD" ? v.amount : undefined, fxRate: v.currency === "USD" ? fx : undefined };
  const warn = [fundWarning({ kind: v.kind, date: v.date, amount, ...paidAs, accountId: v.accountId, toAccountId: v.kind === "TRANSFER" ? v.toAccountId : undefined }, d.finAccounts, d.finTxns, d.settings.usdRate, todayISO())];
  switch (v.kind) {
    case "CUSTOMER_IN":
    case "CUSTOMER_REFUND":
      if (!bk) return { fieldErrors: { bookingCode: "Nhập số booking" } };
      warn.unshift(customerPayWarning({ kind: v.kind, date: v.date, amount, ...paidAs }, rowsOf(d.finTxns, "bookingId", bk.id).filter((x) => !x.voidedAt), computeView(d, bk).finance));
      break;
    case "SUPPLIER_PAY": {
      if (!sv) return { fieldErrors: { serviceId: "Chọn dịch vụ cần trả" } };
      if (missingPayee(sv)) return { fieldErrors: { serviceId: "Gắn dịch vụ vào NCC / guide trong danh sách trước khi trả" } };
      const paid = d.supplierPayments.filter((x) => x.opsServiceId === sv.id).reduce((t, x) => t + x.amount, 0);
      if (amount > serviceAmount(sv) - paid + 0.5) return { fieldErrors: { amount: `Dịch vụ chỉ còn phải trả ${Math.round(serviceAmount(sv) - paid).toLocaleString("vi-VN")}đ` } };
      bookingId = sv.bookingId;
      // Trả bằng tiền trả trước thì không chuyển khoản nữa
      unverified = fund(v.accountId)?.supplierId ? [] : await unverifiedBankSuppliers([sv.supplierId]);
      if (unverified.length && v.confirmUnverified !== "on") return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
      break;
    }
    case "SUPPLIER_REFUND":
      if (!sv) return { fieldErrors: { serviceId: "Chọn dịch vụ NCC hoàn tiền" } };
      bookingId = sv.bookingId;
      break;
    case "EXPENSE":
    case "INCOME": {
      const c = d.finCategories.find((x) => x.id === v.categoryId && x.active);
      if (!c) return { fieldErrors: { categoryId: "Chọn danh mục" } };
      if (c.direction !== (v.kind === "EXPENSE" ? "OUT" : "IN")) return { fieldErrors: { categoryId: v.kind === "EXPENSE" ? "Chọn danh mục chi" : "Chọn danh mục thu" } };
      // Gắn booking = cộng vào lãi tour; tour đã hoàn tất thì số lãi đã khoá → phải mở lại tour trước
      if (bookingId && d.bookings.find((x) => x.id === bookingId)?.opsStatus === "COMPLETED") return { fieldErrors: { bookingCode: "Tour đã hoàn tất — mở lại tour để ghi vào lãi tour, hoặc để trống booking" } };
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
      // Tiền guide quyết toán theo từng tour; guide chi phải thành chi phí của một dịch vụ
      if (!bookingId) return { fieldErrors: { bookingCode: "Nhập số booking" } };
      if (v.kind === "GUIDE_SPEND" && !sv) return { fieldErrors: { serviceId: "Chọn dịch vụ guide đã trả" } };
      break;
  }
  const odd = warn.filter(Boolean).join(" ");
  if (odd && !confirmed(v.confirm, odd)) return { fieldErrors: { confirm: odd } };
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    if (bookingId && (v.kind === "EXPENSE" || v.kind === "INCOME")) await assertTourOpen(q, bookingId);
    if (sv && (v.kind === "SUPPLIER_PAY" || v.kind === "GUIDE_SPEND")) await assertPayable(q, [{ serviceId: sv.id, amount }], { byGuide: v.kind === "GUIDE_SPEND", withRequested: true });
    if (sv && v.kind === "SUPPLIER_REFUND") await assertSupplierRefund(q, sv.id, amount);
    if (v.kind === "CUSTOMER_REFUND") await assertRefundable(q, bookingId!, { amount, currency: v.currency, originalAmount: v.currency === "USD" ? v.amount : undefined });
    if (v.kind === "GUIDE_RETURN") {
      await lockBookings(q, [bookingId!]);
      const held = await guideHeld(q, bookingId!, v.resourceId!);
      if (amount > held + 0.5) throw new PayError(`Guide chỉ còn giữ ${Math.max(0, Math.round(held)).toLocaleString("vi-VN")}đ của tour này`);
    }
    const txnId = await recordTxn(q, {
      id: v.opId, kind: v.kind, date: v.date, amount, ...paidAs, attachment: v.attachment,
      accountId: v.accountId, toAccountId: v.kind === "TRANSFER" ? v.toAccountId : undefined,
      categoryId: v.kind === "EXPENSE" || v.kind === "INCOME" ? v.categoryId : undefined,
      bookingId, opsServiceId: v.kind === "SUPPLIER_PAY" || v.kind === "SUPPLIER_REFUND" || v.kind === "GUIDE_SPEND" ? sv?.id : undefined,
      resourceId: v.kind.startsWith("GUIDE_") ? v.resourceId : undefined,
      payKind: v.kind === "CUSTOMER_IN" ? v.payKind ?? "BALANCE" : undefined,
      method: v.method, ref: v.ref, counterparty: v.counterparty, note: v.note, createdById: user.id,
      ...(v.kind === "EXPENSE" || v.kind === "INCOME" ? { recognizedMonth: v.recognizedMonth, hasInvoice: v.hasInvoice === "on" } : {}),
    });
    if (isCustomer && bookingId) await claimForOnlyInvoice(q, bookingId);
    if ((v.kind === "SUPPLIER_PAY" || v.kind === "SUPPLIER_REFUND") && sv) {
      await insertRow(q, "ops_log", { bookingId: sv.bookingId, date: todayISO(), content: `${TXN_KIND_LABEL[v.kind]} ${sv.supplierName ?? ""}: ${sv.description} · ${amount.toLocaleString("vi-VN")}đ (Tài chính)`, byId: user.id });
    }
    return txnId;
  });
  if ("error" in res) return { fieldErrors: { amount: res.error } };
  const id = res.value;
  await audit(user.id, "fin_txn", id, "create", { kind: v.kind, amount, date: v.date, bookingId, ...(unverified.length ? { unverifiedBank: unverified } : {}) });
  if (unverified.length && sv) {
    const b = d.bookings.find((x) => x.id === sv.bookingId);
    if (b) await notifyUnverifiedPay(s.query, b, user.id, [d.suppliers.find((x) => x.id === sv.supplierId)?.name ?? ""], amount);
  }
  touch();
  return { ok: true };
}

/** Ghi quỹ cho nhiều giao dịch chưa có quỹ (ghi từ trước khi bắt buộc, import). Đã có quỹ thì sửa từng khoản: `updateTxn` */
export async function setTxnFund(ids: string[], accountId: string): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền ghi thu chi" };
  const d = await db();
  const bad = fundError(d, accountId);
  if (bad) return { error: bad };
  const usd = d.finAccounts.find((a) => a.id === accountId)!.currency === "USD";
  // Tiền VND vào quỹ USD: chốt tỷ giá lúc ghi như recordTxn
  const done = await (await sql()).query<{ id: string }>(
    `UPDATE app.fin_txn SET account_id = $2, fx_rate = CASE WHEN $3 AND currency = 'VND' THEN COALESCE(fx_rate, $4) ELSE fx_rate END, updated_at = now()
      WHERE id = ANY($1::uuid[]) AND account_id IS NULL AND voided_at IS NULL AND NOT needs_confirm AND kind NOT IN ('GUIDE_SPEND', 'TRANSFER')
        AND NOT (kind = 'CUSTOMER_IN' AND resource_id IS NOT NULL) RETURNING id`,
    [ids, accountId, usd, d.settings.usdRate],
  );
  if (!done.length) return { error: "Giao dịch đã có quỹ hoặc vừa bị huỷ — tải lại trang" };
  await audit(user.id, "fin_txn", done[0].id, "set_fund", { ids: done.map((x) => x.id), accountId });
  touch();
  return { ok: true, count: done.length };
}

const PAYROLL_TXN = "Khoản trả lương: bấm Bỏ đã trả ở Nhân sự › Bảng lương rồi ghi lại";

const EditSchema = z.object({ date, accountId: uuidOpt, categoryId: uuidOpt, method: opt, ref: opt, counterparty: opt, note: opt, recognizedMonth: month, hasInvoice: z.string().optional(), attachment: link, confirm: z.string().optional() });

/**
 * Sửa giao dịch đã ghi: ngày, quỹ, danh mục, chứng từ, ghi chú. Số tiền / booking / dịch vụ ghi sai thì huỷ rồi ghi lại (đã tính vào công nợ, lãi tour).
 * Lô trả gộp: một lần chuyển khoản nên sửa cả lô.
 */
export async function updateTxn(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền ghi thu chi" };
  const p = EditSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
  const t = d.finTxns.find((x) => x.id === id && !x.voidedAt);
  if (!t) return { error: "Giao dịch vừa bị huỷ — tải lại trang" };
  // Đổi ngày / danh mục ở đây thì lệch bảng lương, chi phí lương tính hai lần
  if (t.payrollId) return { error: PAYROLL_TXN };
  if (t.needsConfirm) return { error: "Khoản này đang chờ xác nhận tiền về: sửa số tiền, ngày, quỹ lúc xác nhận ở Thu chi" };
  const company = t.kind === "EXPENSE" || t.kind === "INCOME";
  const clash = keepNewer(form, EditSchema, v, pickOf(t, ["date", "method", "ref", "note", "attachment", "accountId", ...(company ? ["categoryId", "counterparty", "recognizedMonth"] as const : [])]));
  if (clash) return clash;
  const ts = t.batchId && t.kind === "SUPPLIER_PAY" ? d.finTxns.filter((x) => x.batchId === t.batchId && x.kind === t.kind && !x.voidedAt && !x.needsConfirm) : [t];
  // Phí ngân hàng ghi kèm tiền khách: ngày, quỹ theo khoản tiền khách
  const follows = company && !!t.batchId && d.finTxns.some((x) => x.id === t.batchId);
  const patch: TxnPatch = { method: v.method, ref: v.ref, note: v.note, attachment: v.attachment };
  if (!follows) patch.date = v.date;
  if (!follows && !fundFixed(t, d.finAccounts)) {
    const bad = v.accountId === t.accountId ? undefined : fundError(d, v.accountId);
    if (bad) return { fieldErrors: { accountId: bad } };
    if (v.accountId) patch.accountId = v.accountId;
  }
  if (company) {
    const c = d.finCategories.find((x) => x.id === v.categoryId && (x.active || x.id === t.categoryId));
    if (!c || c.direction !== (t.kind === "EXPENSE" ? "OUT" : "IN")) return { fieldErrors: { categoryId: t.kind === "EXPENSE" ? "Chọn danh mục chi" : "Chọn danh mục thu" } };
    Object.assign(patch, { categoryId: c.id, counterparty: v.counterparty, recognizedMonth: v.recognizedMonth, hasInvoice: v.hasInvoice === "on" });
  }
  const from: Record<string, unknown> = {}, to: TxnPatch = {};
  for (const k of Object.keys(patch) as (keyof TxnPatch)[]) if ((patch[k] ?? null) !== (t[k] ?? null) && !(k === "hasInvoice" && !patch[k] && !t[k])) { from[k] = t[k] ?? null; Object.assign(to, { [k]: patch[k] }); }
  if (!Object.keys(to).length) return { ok: true };
  if ("date" in to || "accountId" in to) {
    const sum = (k: "amount" | "originalAmount") => ts.reduce((n, x) => n + (x[k] ?? 0), 0);
    const odd = fundWarning({ ...t, ...to, amount: sum("amount"), originalAmount: sum("originalAmount") || undefined }, d.finAccounts, d.finTxns, d.settings.usdRate, todayISO(), ts.map((x) => x.id));
    if (odd && !confirmed(v.confirm, odd)) return { fieldErrors: { confirm: odd } };
  }
  const res = await txOrError(await sql(), (q) => editTxns(q, ts.map((x) => x.id), to));
  if ("error" in res) return { error: res.error };
  await audit(user.id, "fin_txn", t.id, "update", { from, to: Object.fromEntries(Object.keys(to).map((k) => [k, to[k as keyof TxnPatch] ?? null])), ...(ts.length > 1 ? { ids: ts.map((x) => x.id) } : {}) });
  touch();
  return { ok: true };
}

/** Đánh dấu đã có hoá đơn / chứng từ cho nhiều khoản Chi / Thu khác */
export async function setTxnInvoices(ids: string[]): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền ghi thu chi" };
  const done = await (await sql()).query<{ id: string }>(
    "UPDATE app.fin_txn SET has_invoice = true, updated_at = now() WHERE id = ANY($1::uuid[]) AND kind IN ('EXPENSE', 'INCOME') AND voided_at IS NULL AND has_invoice IS NOT TRUE RETURNING id", [z.array(z.string().uuid()).max(500).parse(ids)]);
  if (!done.length) return { error: "Các khoản này đã có hoá đơn hoặc vừa bị huỷ — tải lại trang" };
  await audit(user.id, "fin_txn", done[0].id, "has_invoice", { ids: done.map((x) => x.id) });
  touch();
  return { ok: true, count: done.length };
}

/** Đề nghị "Đã chi" mà mọi khoản chi bị huỷ → quay về Chờ ngân hàng duyệt (chi lại đúng quỹ / ngày, hoặc từ chối); báo người đề nghị */
async function reopenRequests(q: Query, ts: FinTxn[], bookings: Map<string, Booking>, actorId: string, why: string) {
  const ids = [...new Set(ts.map((t) => t.paymentRequestId).filter((x): x is string => !!x))];
  if (!ids.length) return;
  const back = await q<{ id: string; supplier_name: string | null; amount: number; requested_by_id: string | null }>(
    `UPDATE app.payment_request p SET status = 'ORDERED', paid_by_id = NULL, paid_at = NULL, paid_date = NULL, paid_account_id = NULL
      WHERE p.id = ANY($1::uuid[]) AND p.status = 'PAID' AND NOT EXISTS (SELECT 1 FROM app.fin_txn t WHERE t.payment_request_id = p.id AND t.voided_at IS NULL)
      RETURNING p.id, p.supplier_name, p.amount, p.requested_by_id`, [ids]);
  for (const r of back) {
    const b = bookings.get(ts.find((t) => t.paymentRequestId === r.id && t.bookingId)?.bookingId ?? "");
    if (b && r.requested_by_id) await sendNotice(q, b, actorId, [r.requested_by_id], `Khoản chi ${r.supplier_name ?? ""} ${Math.round(Number(r.amount)).toLocaleString("vi-VN")}đ đã huỷ, đề nghị quay về Chờ ngân hàng duyệt: ${why}`, "BOOKING_CHANGED");
  }
}

/** Huỷ một giao dịch hoặc cả lô trả gộp (không xoá cứng; ghi lý do + nhật ký, báo người đã ghi) */
export async function voidTxn(target: { id?: string; batchId?: string }, reason: string): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  const why = reason.trim().slice(0, 500);
  if (!why) return { error: "Nhập lý do huỷ" };
  const d = await db();
  // Khoản khách kèm phí ngân hàng công ty chịu (ghi lúc xác nhận tiền về, cùng batchId = id khoản khách): huỷ thì huỷ cả hai
  const ts = d.finTxns.filter((t) => !t.voidedAt && (target.batchId ? t.batchId === target.batchId : t.id === target.id || t.batchId === target.id));
  if (!ts.length) return { error: "Không tìm thấy giao dịch" };
  if (ts.some((t) => t.payrollId)) return { error: PAYROLL_TXN };
  // Khoản khách kèm phí: quyền xét theo khoản khách. Tiền khách đã xác nhận thì sales không tự huỷ nữa (D26)
  if (!ts.every((t) => canVoidTxn(user, t, d.bookings.find((b) => b.id === t.bookingId)) || (!target.batchId && t.id !== target.id))) return { error: ts.every((t) => t.createdById === user.id) ? "Khoản này đã xác nhận tiền về — nhờ Kế toán huỷ" : "Chỉ người ghi, Kế toán hoặc Quản lý được huỷ giao dịch này" };
  // Chi / thu gắn booking nằm trong lãi tour đã chốt (cùng luật với lúc ghi). Phí ngân hàng đi kèm khoản khách đang huỷ thì huỷ theo, lúc Quyết toán tính lại
  const extras = ts.filter((t) => (t.kind === "EXPENSE" || t.kind === "INCOME") && t.bookingId && !ts.some((x) => x.kind === "CUSTOMER_IN" && x.id === t.batchId));
  const closed = extras.find((t) => d.bookings.find((b) => b.id === t.bookingId)?.opsStatus === "COMPLETED");
  if (closed) return { error: `Tour ${d.bookings.find((b) => b.id === closed.bookingId)?.bookingNo} đã hoàn tất — mở lại tour trước khi huỷ khoản này` };
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    for (const id of new Set(extras.map((t) => t.bookingId!))) await assertTourOpen(q, id);
    const count = await voidTxns(q, ts.map((t) => t.id), user.id, why);
    if (!count) throw new PayError("Giao dịch vừa được người khác huỷ — tải lại trang");
    for (const bookingId of new Set(ts.map((t) => t.bookingId).filter((x): x is string => !!x))) {
      const mine = ts.filter((t) => t.bookingId === bookingId), b = bookings.get(bookingId);
      // Phí ngân hàng đi kèm khoản khách không phải khoản người dùng bấm huỷ
      const main = mine.filter((t) => target.batchId || t.id === target.id);
      const text = `Huỷ ${TXN_KIND_LABEL[main[0].kind].toLowerCase()} ${main.reduce((a, t) => a + t.amount, 0).toLocaleString("vi-VN")}đ: ${why}`;
      await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: text, byId: user.id });
      if (!b) continue;
      if (mine.some((t) => t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND")) await notifySales(q, b, user, `${user.name} · ${text} (${b.bookingNo})`);
      else await sendNotice(q, b, user.id, mine.map((t) => t.createdById ?? ""), `${user.name} · ${text} (${b.bookingNo})`, "BOOKING_CHANGED");
    }
    await reopenRequests(q, ts, bookings, user.id, why);
    return count;
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "fin_txn", target.id, target.batchId ? "void_batch" : "void", { batchId: target.batchId, ids: ts.map((t) => t.id), total: ts.reduce((a, t) => a + t.amount, 0), reason: why });
  touch();
  return { ok: true, count: res.value };
}

const PrepaidSchema = z.object({
  direction: z.enum(["IN", "OUT"]),
  date,
  amount: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền")),
  accountId: z.string().uuid("Chọn quỹ"),
  method: opt,
  note: opt,
});

/** Trả trước NCC: nạp từ quỹ công ty (IN) hoặc NCC chuyển trả lại (OUT) — chuyển quỹ, không phải chi phí */
export async function movePrepaid(supplierId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Chỉ Kế toán / Quản lý ghi trả trước NCC" };
  const p = PrepaidSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
  const s = d.suppliers.find((x) => x.id === supplierId);
  if (!s) return { error: "Không tìm thấy NCC" };
  if (!d.finAccounts.some((a) => a.id === v.accountId && a.active && !a.supplierId)) return { fieldErrors: { accountId: "Chọn quỹ" } };
  const res = await txOrError(await sql(), async (q) => {
    const prepaid = await ensurePrepaidFund(q, s.id);
    const [from, to] = v.direction === "IN" ? [v.accountId, prepaid] : [prepaid, v.accountId];
    return recordTxn(q, { kind: "TRANSFER", date: v.date, amount: Math.round(v.amount), accountId: from, toAccountId: to, counterparty: s.name, method: v.method, note: v.note, createdById: user.id });
  });
  if ("error" in res) return { fieldErrors: { amount: res.error } };
  await audit(user.id, "supplier", s.id, v.direction === "IN" ? "prepaid_in" : "prepaid_out", { amount: v.amount, date: v.date });
  touch();
  return { ok: true };
}

const FundSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên quỹ").max(100),
  kind: z.enum(FIN_ACCOUNT_KINDS),
  currency: z.enum(["VND", "USD"]),
  holder: opt,
  openingBalance: z.preprocess((v) => (v === "" ? 0 : stripThousands(v)), z.coerce.number({ invalid_type_error: "Nhập số" })).default(0),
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
  if (fundId && d.finAccounts.some((a) => a.id === fundId && a.supplierId)) return { error: "Quỹ trả trước quản lý ở hồ sơ NCC › Công nợ" };
  if (d.finAccounts.some((a) => a.id !== fundId && a.name.toLowerCase() === v.name.toLowerCase())) return { fieldErrors: { name: "Đã có quỹ trùng tên" } };
  // Người giữ chọn từ danh sách cấu hình; tên cũ đang gán (đã bỏ khỏi danh sách) vẫn giữ được
  const keptHolder = fundId ? d.finAccounts.find((a) => a.id === fundId)?.holder : undefined;
  if (v.holder && !(d.settings.fundHolders ?? []).includes(v.holder) && v.holder !== keptHolder) return { fieldErrors: { holder: "Chọn người giữ trong danh sách (Thông số kinh doanh › Danh mục chọn)" } };
  if (v.openingBalance !== 0 && !v.openingDate) return { fieldErrors: { openingDate: "Chọn ngày bắt đầu của số dư đầu kỳ" } };
  const row = { name: v.name, kind: v.kind, currency: v.currency, holder: v.holder ?? null, openingBalance: v.openingBalance, openingDate: v.openingDate ?? null, note: v.note ?? null, methods: d.settings.paymentMethods.filter((m) => form.getAll("methods").includes(m)) };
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
