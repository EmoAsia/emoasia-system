"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn } from "@/lib/data/fin-txn";
import { ensurePrepaidFund, fundOptionsOf } from "@/lib/data/funds";
import { assertRefundable, assertSupplierRefund, txOrError } from "@/lib/data/pay-guard";
import { createRefundRequest } from "@/lib/data/payment-requests";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { notifyFinance, notifySales } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { canManageFinance, canOperateBooking, canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./finance";

const text = z.string().trim().max(500).optional().transform((v) => v || undefined);
const uuidOpt = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);
const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày").optional();
const num = (msg: string) => z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive(msg));
const fe = (e: z.ZodError) => Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message]));

const RefundSchema = z.object({
  currency: z.enum(["VND", "USD"]),
  originalAmount: num("Nhập số tiền"),
  fxRate: z.preprocess((v) => (v === "" || v == null ? undefined : stripThousands(v)), z.coerce.number({ invalid_type_error: "Nhập tỉ giá" }).positive("Tỉ giá phải lớn hơn 0").optional()),
  note: z.string().trim().min(2, "Nhập lý do hoàn tiền").max(500),
  payeeInfo: text,
  invoiceId: uuidOpt,
  date: dateOpt,
  accountId: uuidOpt,
  method: text,
});

/** Hoàn tiền khách = tiền ra: sales gửi đề nghị (Thu chi › Chờ lập lệnh), Kế toán / Quản lý ghi thẳng. Không vượt số khách đã trả */
export async function refundCustomer(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b) || !canRecordPayment(user, b)) return { error: "Bạn không có quyền ghi tiền của booking này" };
  const p = RefundSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const d = await db();
  if (v.invoiceId && !d.customerInvoices.some((x) => x.id === v.invoiceId && x.bookingId === b.id)) return { error: "Invoice không thuộc booking này" };
  const usd = v.currency === "USD";
  const fxRate = usd ? v.fxRate || (b.currency === "USD" ? b.fxRate : undefined) || d.settings.usdRate : undefined;
  const money = { amount: Math.round(v.originalAmount * (fxRate ?? 1)), currency: v.currency, originalAmount: usd ? v.originalAmount : undefined, fxRate, invoiceId: v.invoiceId };
  const direct = canManageFinance(user);
  if (!direct && !v.payeeInfo) return { fieldErrors: { payeeInfo: "Nhập nơi khách nhận tiền" } };
  const funds = fundOptionsOf(d);
  if (direct && funds?.length && !funds.some((f) => f.id === v.accountId)) return { fieldErrors: { accountId: "Chọn quỹ" } };
  const res = await txOrError(await sql(), async (q) => {
    if (!direct) return createRefundRequest(q, b, user, { ...money, payeeInfo: v.payeeInfo!, note: v.note });
    await assertRefundable(q, b.id, money);
    const id = await recordTxn(q, { kind: "CUSTOMER_REFUND", bookingId: b.id, date: v.date ?? todayISO(), ...money, method: v.method, counterparty: v.payeeInfo, note: v.note, accountId: v.accountId, createdById: user.id });
    await notifySales(q, b, user, `${user.name} đã hoàn tiền khách ${usd ? `${v.originalAmount.toLocaleString("en-US")} USD` : `${money.amount.toLocaleString("vi-VN")}đ`} (${b.bookingNo}): ${v.note}`);
    return id;
  });
  if ("error" in res) return { fieldErrors: { originalAmount: res.error } };
  await audit(user.id, direct ? "payment" : "payment_request", b.id, direct ? "refund" : "create", { kind: "REFUND", id: res.value, amount: v.originalAmount, currency: v.currency });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Lựa chọn "NCC giữ lại, trừ kỳ sau" ở ô Nhận vào */
const PREPAID = "prepaid";
const SupplierRefundSchema = z.object({
  amount: num("Nhập số tiền"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  accountId: z.string().uuid().optional().or(z.literal("")).or(z.literal(PREPAID)).transform((v) => v || undefined),
  method: text,
  note: text,
});

/**
 * NCC hoàn tiền cho 1 dịch vụ (huỷ, giảm giá, phí huỷ nhỏ hơn cọc): về quỹ công ty, hoặc NCC giữ lại thành tiền trả trước.
 * Điều hành ghi thì chờ Kế toán xác nhận như mọi khoản tiền về (D26).
 */
export async function saveSupplierRefund(serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const d = await db();
  const sv = d.services.find((x) => x.id === serviceId);
  const b = sv && d.bookings.find((x) => x.id === sv.bookingId);
  if (!sv || !b || !canSeeBooking(user, b)) return { error: "Không tìm thấy dịch vụ" };
  if (!(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Chỉ điều hành phụ trách hoặc Kế toán ghi được khoản NCC hoàn" };
  const p = SupplierRefundSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: fe(p.error) };
  const v = p.data;
  const keep = v.accountId === PREPAID;
  if (keep && !sv.supplierId) return { fieldErrors: { accountId: "Dịch vụ chưa gắn hồ sơ NCC" } };
  const funds = fundOptionsOf(d);
  if (!keep && funds?.length && !funds.some((f) => f.id === v.accountId)) return { fieldErrors: { accountId: "Chọn quỹ nhận tiền" } };
  const needsConfirm = !canManageFinance(user);
  const res = await txOrError(await sql(), async (q) => {
    await assertSupplierRefund(q, sv.id, v.amount);
    const accountId = keep ? await ensurePrepaidFund(q, sv.supplierId!) : v.accountId;
    const text = `NCC hoàn tiền ${sv.supplierName ?? ""}: ${sv.description} · ${Math.round(v.amount).toLocaleString("vi-VN")}đ${keep ? " (giữ lại trừ kỳ sau)" : ""}`;
    const id = await recordTxn(q, { kind: "SUPPLIER_REFUND", opsServiceId: sv.id, bookingId: b.id, date: v.date, amount: Math.round(v.amount), accountId, method: v.method, note: v.note, createdById: user.id, needsConfirm });
    await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: text, byId: user.id });
    if (needsConfirm) await notifyFinance(q, b, user, `${user.name} · ${text} (${b.bookingNo}) — chờ xác nhận tiền về`);
    return id;
  });
  if ("error" in res) return { fieldErrors: { amount: res.error } };
  await audit(user.id, "fin_txn", res.value, "create", { kind: "SUPPLIER_REFUND", amount: v.amount, date: v.date, bookingId: b.id, opsServiceId: sv.id, keep });
  revalidatePath("/", "layout");
  return { ok: true };
}
