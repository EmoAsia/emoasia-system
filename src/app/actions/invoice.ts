"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { claimForOnlyInvoice } from "@/lib/data/customer-pay";
import { fromRow, updateRow } from "@/lib/data/rows";
import { recordInvoiceSent } from "@/lib/data/invoice-doc";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { sql, type Query } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { DOC_MODES, FEE_PARTS, INVOICE_CURRENCIES, INVOICE_GROUPS, defaultInstallments, invoiceRate, invoiceTotals, keepPaidInstallments, linesFromBooking, resolvedAdjustments, uninvoiced, type CustomerInvoice, type DocMode } from "@/lib/domain/invoice";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import type { Booking, Payment, User } from "@/lib/domain/types";
import { waitingPayments } from "@/lib/domain/finance/txn";
import { insertDefaultInvoice, invoiceDefaults } from "@/lib/invoice-create";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");

async function load(bookingId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b)) return { user, error: "Không tìm thấy booking" as const };
  if (!canRecordPayment(user, b)) return { user, b, error: "Bạn không có quyền làm invoice cho booking này" as const };
  return { user, b };
}

async function loadInvoice(id: string): Promise<{ error?: string; user?: User; b?: Booking; inv?: CustomerInvoice }> {
  await requireUser();
  const inv = (await db()).customerInvoices.find((x) => x.id === id);
  if (!inv) return { error: "Không tìm thấy invoice" };
  const r = await load(inv.bookingId);
  return { ...r, inv };
}

/** Khoá dòng invoice trong transaction. `seen` = updatedAt của bản đang mở: người khác đã lưu sau đó thì dừng, không ghi đè */
async function lockInvoice(q: Query, id: string, seen: string | undefined) {
  const [row] = await q<{ status: string; versions: unknown[]; view_count: number; u: string }>(
    `SELECT status, versions, view_count, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.customer_invoice WHERE id = $1 FOR UPDATE`, [id],
  );
  if (!row) throw new PayError("Invoice đã bị xoá — tải lại trang");
  if (row.status === "VOID") throw new PayError("Invoice đã huỷ — khôi phục trước khi sửa");
  if (row.u !== seen) throw new PayError("Invoice vừa được người khác sửa — tải lại trang để xem bản mới");
  return row;
}

/**
 * Tạo invoice nháp. Booking chưa có invoice: cả giá tour, theo tiền tệ booking. Đã có: phần giá bán chưa có invoice (tách người trả,
 * giá vừa tăng), hết rồi thì là phát sinh ngoài giá bán — không chép lại giá tour (khách bị đòi hai lần).
 */
export async function createInvoice(bookingId: string, currency?: "USD" | "VND"): Promise<{ id?: string; error?: string }> {
  const { user, b, error } = await load(bookingId);
  if (error || !b) return { error };
  const d = await db();
  const defaults = invoiceDefaults(d.settings, d.quotes.find((x) => x.id === b.acceptedQuoteId));
  const cur = currency ?? b.currency ?? "VND";
  const { id, invoiceNo } = await (await sql()).tx(async (q) => {
    // Khoá booking: hai người cùng tạo thì người sau thấy invoice của người trước
    await q("SELECT id FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
    // Khoản khách đã trả mà chưa ghi invoice thuộc invoice đang có, gán hẳn trước khi có invoice thứ hai
    await claimForOnlyInvoice(q, b.id);
    const all = (await q("SELECT invoice_no, status, lines, currency, fx_rate, deposit_land_pct, deposit_other_pct FROM app.customer_invoice WHERE booking_id = $1", [b.id])).map((x) => fromRow<CustomerInvoice>(x));
    const active = all.filter((x) => x.status !== "VOID");
    const rest = active.length ? uninvoiced(b, active, b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate, cur) : undefined;
    return insertDefaultInvoice(q, b, defaults, {
      existingNos: all.map((x) => x.invoiceNo), userId: user.id, currency: cur,
      extra: !active.length ? undefined : rest ? { kind: "REST", amount: rest } : { kind: "EXTRA" },
    });
  });
  await audit(user.id, "booking", b.id, "invoice.create", { invoiceNo });
  touch();
  return { id };
}

/** Khoản khách trả thuộc invoice nào — không đổi số tiền nên người ghi thanh toán của booking sửa được cả khi đã xác nhận */
export async function assignPaymentInvoice(txnId: string, invoiceId: string | null): Promise<{ ok?: boolean; error?: string }> {
  await requireUser();
  const d = await db();
  const t = d.finTxns.find((x) => x.id === txnId && !x.voidedAt && (x.kind === "CUSTOMER_IN" || x.kind === "CUSTOMER_REFUND"));
  if (!t?.bookingId) return { error: "Không tìm thấy khoản thanh toán" };
  const { user, b, error } = await load(t.bookingId);
  if (error || !b) return { error };
  const inv = invoiceId ? d.customerInvoices.find((x) => x.id === invoiceId && x.bookingId === b.id && x.status !== "VOID") : undefined;
  if (invoiceId && !inv) return { error: "Invoice không còn hiệu lực — tải lại trang" };
  await (await sql()).query("UPDATE app.fin_txn SET invoice_id = $2, updated_at = now() WHERE id = $1 AND voided_at IS NULL", [t.id, inv?.id ?? null]);
  await audit(user.id, "booking", b.id, "invoice.assign_payment", { txnId: t.id, amount: t.amount, from: d.customerInvoices.find((x) => x.id === t.invoiceId)?.invoiceNo ?? null, to: inv?.invoiceNo ?? null });
  touch();
  return { ok: true };
}

const money = z.number().min(-1_000_000_000_000).max(1_000_000_000_000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const SaveSchema = z.object({
  title: z.string().trim().max(200).optional(),
  issuedDate: date,
  currency: z.enum(INVOICE_CURRENCIES),
  fxRate: z.number().positive("Tỷ giá > 0"),
  billTo: z.object({
    name: z.string().trim().max(200),
    email: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(50).optional(),
    address: z.string().trim().max(300).optional(),
  }).nullable().optional(),
  lines: z.array(z.object({
    group: z.enum(INVOICE_GROUPS),
    description: z.string().trim().min(1, "Nhập mô tả dịch vụ").max(300),
    pax: z.number().min(0).max(1000),
    foc: z.number().min(0).max(1000).optional(),
    unitPrice: z.number().min(0).max(100_000_000_000),
  })).min(1, "Cần ít nhất 1 dòng").max(50),
  depositLandPct: z.number().min(0).max(100),
  depositOtherPct: z.number().min(0).max(100),
  adjustments: z.array(z.object({ label: z.string().trim().min(1, "Nhập tên khoản giảm trừ / phụ thu").max(200), amount: money,
    fee: z.object({
      method: z.string().trim().min(1, "Chọn phương thức thanh toán").max(100),
      pct: z.number().min(0, "Phí thanh toán từ 0 đến 20%").max(20, "Phí thanh toán từ 0 đến 20%").nullable().optional(),
      fixed: z.number().min(0).max(100_000_000).optional(),
      on: z.enum(FEE_PARTS),
    }).optional(),
  })).max(20).refine((xs) => xs.filter((a) => a.fee).length <= 1, "Mỗi invoice chỉ có 1 dòng phí thanh toán"),
  installments: z.array(z.object({
    id: z.string().min(1).max(40),
    part: z.enum(["DEPOSIT", "BALANCE"]),
    label: z.string().trim().min(1, "Nhập tên đợt").max(120),
    dueDate: date.nullable().optional(),
    amount: z.number().min(0).max(100_000_000_000).nullable().optional(),
    settle: z.boolean().optional(),
  })).min(1, "Cần ít nhất 1 đợt thanh toán").max(20),
  notes: z.string().trim().max(2000).optional(),
});

/** `seen` = updatedAt lúc mở trình soạn (chống lưu đè); trả về mốc mới để lưu tiếp */
export async function saveInvoice(id: string, input: z.input<typeof SaveSchema>, seen?: string): Promise<{ updatedAt?: string; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const v = p.data;
  if (v.adjustments.some((a) => a.fee && a.amount < 0)) return { error: "Phí thanh toán không âm — giảm cho khách thì thêm dòng Giảm trừ" };
  if (v.lines.some((l) => (l.foc ?? 0) > l.pax)) return { error: "Số FOC không được lớn hơn số khách" };
  for (const part of ["DEPOSIT", "BALANCE"] as const) {
    if (v.installments.filter((x) => x.part === part && (x.amount === null || x.amount === undefined)).length > 1) {
      return { error: `Chỉ 1 đợt ${part === "DEPOSIT" ? "cọc" : "còn lại"} được để "tự tính"` };
    }
  }
  const now = new Date();
  const res = await txOrError(await sql(), async (q) => {
    await lockInvoice(q, id, seen);
    await updateRow(q, "customer_invoice", id, {
      ...v,
      title: v.title || null,
      billTo: v.billTo?.name ? v.billTo : null,
      lines: JSON.stringify(v.lines),
      adjustments: JSON.stringify(resolvedAdjustments(v, invoiceTotals(v))),
      installments: JSON.stringify(v.installments.map((x) => ({ ...x, dueDate: x.dueDate || null, amount: x.amount ?? null }))),
      notes: v.notes || null,
      updatedAt: now,
    });
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", inv.bookingId, "invoice.update", { invoiceNo: inv.invoiceNo });
  touch();
  return { updatedAt: now.toISOString() };
}

/** Giá bán / số khách / số ngày của booking đổi sau khi lập invoice: dựng lại dòng theo booking, giữ dòng sales tự thêm */
export async function syncInvoiceWithBooking(id: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, b, inv, error } = await loadInvoice(id);
  if (error || !inv || !b || !user) return { error };
  const d = await db();
  const lines = linesFromBooking(inv, b, invoiceDefaults(d.settings, d.quotes.find((x) => x.id === b.acceptedQuoteId)).split);
  if (!lines.length) return { error: "Booking chưa có giá bán" };
  const calcOf = (payments: Payment[]) => bookingInvoiceCalcs(b, d.customerInvoices, payments, todayISO()).find((x) => x.inv.id === id)!.calc;
  const installments = keepPaidInstallments(inv.installments.length ? inv.installments : defaultInstallments(inv.issuedDate, b.startDate), calcOf(d.payments), calcOf([...d.payments, ...waitingPayments(d.finTxns.filter((t) => t.bookingId === b.id))]));
  const res = await txOrError(await sql(), async (q) => {
    await lockInvoice(q, id, inv.updatedAt);
    await updateRow(q, "customer_invoice", id, { lines: JSON.stringify(lines), adjustments: JSON.stringify(resolvedAdjustments(inv, invoiceTotals({ ...inv, lines }))), installments: JSON.stringify(installments), fxRate: invoiceRate(inv, b), updatedAt: new Date() });
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", b.id, "invoice.sync", { invoiceNo: inv.invoiceNo, before: inv.lines, after: lines });
  touch();
  return { ok: true };
}

/** Khách không trả bằng phương thức mất phí: bỏ dòng phí thanh toán */
export async function dropInvoiceFee(id: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  const res = await txOrError(await sql(), async (q) => {
    await lockInvoice(q, id, inv.updatedAt);
    await updateRow(q, "customer_invoice", id, { adjustments: JSON.stringify(inv.adjustments.filter((a) => !a.fee)), updatedAt: new Date() });
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", inv.bookingId, "invoice.drop_fee", { invoiceNo: inv.invoiceNo, amount: inv.adjustments.find((a) => a.fee)?.amount, currency: inv.currency });
  touch();
  return { ok: true };
}

/** Khách nhận invoice ngoài tin có link (sao chép link, gửi kèm PDF): lưu đúng bản đã gửi (Invoice / Receipt) thành 1 phiên bản */
export async function markInvoiceSent(id: string, mode: DocMode): Promise<{ n?: number; added?: boolean; error?: string }> {
  const { user, b, inv, error } = await loadInvoice(id);
  if (error || !inv || !b || !user) return { error };
  if (inv.status === "VOID") return { error: "Invoice đã huỷ" };
  if (!DOC_MODES.includes(mode)) return { error: "Chọn Invoice hoặc Receipt" };
  try {
    const r = await recordInvoiceSent(user, b, inv, mode);
    if (r.added) touch();
    return r;
  } catch (e) {
    if (e instanceof PayError) return { error: e.message }; // người khác vừa huỷ
    throw e;
  }
}

/** Huỷ invoice (giữ lại để tra cứu, không còn tính vào lịch thu) / khôi phục */
export async function voidInvoice(id: string, cancel: boolean): Promise<{ ok?: boolean; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  // Huỷ invoice: tiền khách đã gán về "chưa gán" (như khi xoá) — invoice thay thế nhận được, không đòi khách trả lại từ đầu
  const freed = await (await sql()).tx(async (q) => {
    await updateRow(q, "customer_invoice", id, { status: cancel ? "VOID" : inv.sentAt ? "SENT" : "DRAFT" });
    if (cancel) return q<{ id: string }>("UPDATE app.fin_txn SET invoice_id = NULL, updated_at = now() WHERE invoice_id = $1 RETURNING id", [id]);
    // Khôi phục: gán lại các khoản đã gỡ lúc huỷ (khoản nào đã gán invoice khác thì thôi)
    const [log] = await q<{ ids: string[] | null }>(
      "SELECT detail->'unassignedPayments' AS ids FROM app.audit_log WHERE entity = 'booking' AND entity_id = $1 AND action = 'invoice.void' AND detail->>'invoiceNo' = $2 ORDER BY created_at DESC LIMIT 1",
      [inv.bookingId, inv.invoiceNo],
    );
    if (log?.ids?.length) await q("UPDATE app.fin_txn SET invoice_id = $1, updated_at = now() WHERE id = ANY($2::uuid[]) AND booking_id = $3 AND invoice_id IS NULL AND voided_at IS NULL", [id, log.ids, inv.bookingId]);
    return [];
  });
  await audit(user.id, "booking", inv.bookingId, cancel ? "invoice.void" : "invoice.restore", { invoiceNo: inv.invoiceNo, ...(freed.length ? { unassignedPayments: freed.map((x) => x.id) } : {}) });
  touch();
  return { ok: true };
}

export async function deleteInvoice(id: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  const res = await txOrError(await sql(), async (q) => {
    const row = await lockInvoice(q, id, inv.updatedAt);
    const [paid] = await q("SELECT 1 FROM app.fin_txn WHERE invoice_id = $1 AND voided_at IS NULL LIMIT 1", [id]);
    // Xoá là link khách hỏng, tiền thành chưa gán và số invoice bị cấp lại cho bản khác
    if (row.versions.length || row.view_count > 0 || paid) throw new PayError(`Invoice ${paid ? "đã có tiền khách trả" : "đã gửi khách"} — dùng “Huỷ invoice” thay vì xoá`);
    await q("DELETE FROM app.customer_invoice WHERE id = $1", [id]);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", inv.bookingId, "invoice.delete", { invoiceNo: inv.invoiceNo });
  touch();
  return { ok: true };
}

/** Khách mở link (không cần đăng nhập) */
export async function recordInvoiceView(token: string) {
  if (!/^[A-Za-z0-9]{24}$/.test(token)) return;
  await (await sql()).query(
    `UPDATE app.customer_invoice SET view_count = view_count + 1, first_viewed_at = COALESCE(first_viewed_at, now()), last_viewed_at = now() WHERE token = $1`,
    [token],
  );
}
