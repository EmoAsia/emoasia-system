"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { DOC_MODES, INVOICE_CURRENCIES, INVOICE_GROUPS, invoiceRate, linesFromBooking, type CustomerInvoice, type DocMode, type InvoiceVersion } from "@/lib/domain/invoice";
import type { Booking, User } from "@/lib/domain/types";
import { newShareToken } from "@/lib/domain/program";
import { insertDefaultInvoice, invoiceDefaults } from "@/lib/invoice-create";
import { bookingInvoiceCalcs, invoiceDocData } from "@/lib/invoice-view";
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

/** Tạo invoice nháp từ giá booking; booking có thể có nhiều invoice (mỗi người trả / mỗi phần dịch vụ) */
export async function createInvoice(bookingId: string, currency: "USD" | "VND" = "USD"): Promise<{ id?: string; error?: string }> {
  const { user, b, error } = await load(bookingId);
  if (error || !b) return { error };
  const d = await db();
  const { id, invoiceNo } = await insertDefaultInvoice((await sql()).query, b, invoiceDefaults(d.settings, d.quotes.find((x) => x.id === b.acceptedQuoteId)), {
    existingNos: d.customerInvoices.map((x) => x.invoiceNo), userId: user.id, currency,
  });
  await audit(user.id, "booking", b.id, "invoice.create", { invoiceNo });
  touch();
  return { id };
}

const money = z.number().min(-1_000_000_000_000).max(1_000_000_000_000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const SaveSchema = z.object({
  title: z.string().trim().max(200).optional(),
  issuedDate: date,
  currency: z.enum(INVOICE_CURRENCIES),
  fxRate: z.number().positive("Tỉ giá > 0"),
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
  adjustments: z.array(z.object({ label: z.string().trim().min(1, "Nhập tên khoản giảm trừ / phụ thu").max(200), amount: money })).max(20),
  installments: z.array(z.object({
    id: z.string().min(1).max(40),
    part: z.enum(["DEPOSIT", "BALANCE"]),
    label: z.string().trim().min(1, "Nhập tên đợt").max(120),
    dueDate: date.nullable().optional(),
    amount: z.number().min(0).max(100_000_000_000).nullable().optional(),
    settle: z.boolean().optional(),
  })).min(1, "Cần ít nhất 1 đợt thanh toán").max(20),
  docMode: z.enum(DOC_MODES),
  notes: z.string().trim().max(2000).optional(),
});

export async function saveInvoice(id: string, input: z.input<typeof SaveSchema>): Promise<{ ok?: boolean; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const v = p.data;
  if (v.lines.some((l) => (l.foc ?? 0) > l.pax)) return { error: "Số FOC không được lớn hơn số khách" };
  for (const part of ["DEPOSIT", "BALANCE"] as const) {
    if (v.installments.filter((x) => x.part === part && (x.amount === null || x.amount === undefined)).length > 1) {
      return { error: `Chỉ 1 đợt ${part === "DEPOSIT" ? "cọc" : "còn lại"} được để "tự tính"` };
    }
  }
  await updateRow((await sql()).query, "customer_invoice", id, {
    ...v,
    title: v.title || null,
    billTo: v.billTo?.name ? v.billTo : null,
    lines: JSON.stringify(v.lines),
    adjustments: JSON.stringify(v.adjustments),
    installments: JSON.stringify(v.installments.map((x) => ({ ...x, dueDate: x.dueDate || null, amount: x.amount ?? null }))),
    notes: v.notes || null,
    updatedAt: new Date(),
  });
  await audit(user.id, "booking", inv.bookingId, "invoice.update", { invoiceNo: inv.invoiceNo });
  touch();
  return { ok: true };
}

/** Giá bán / số khách / số ngày của booking đổi sau khi lập invoice: dựng lại dòng theo booking, giữ dòng sales tự thêm */
export async function syncInvoiceWithBooking(id: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, b, inv, error } = await loadInvoice(id);
  if (error || !inv || !b || !user) return { error };
  if (inv.status === "VOID") return { error: "Invoice đã huỷ" };
  const d = await db();
  const lines = linesFromBooking(inv, b, invoiceDefaults(d.settings, d.quotes.find((x) => x.id === b.acceptedQuoteId)).single);
  if (!lines.length) return { error: "Booking chưa có giá bán" };
  await updateRow((await sql()).query, "customer_invoice", id, { lines: JSON.stringify(lines), fxRate: invoiceRate(inv, b), updatedAt: new Date() });
  await audit(user.id, "booking", b.id, "invoice.sync", { invoiceNo: inv.invoiceNo, before: inv.lines, after: lines });
  touch();
  return { ok: true };
}

/** Bật link cho khách (giữ link cũ nếu đã có) */
export async function shareInvoice(id: string): Promise<{ token?: string; error?: string }> {
  const { user, inv, error } = await loadInvoice(id);
  if (error || !inv || !user) return { error };
  if (inv.token) return { token: inv.token };
  const token = newShareToken((n) => randomBytes(n));
  await updateRow((await sql()).query, "customer_invoice", id, { token });
  touch();
  return { token };
}

/** Đã gửi khách: lưu lại đúng bản đã gửi (Invoice / Receipt) thành 1 phiên bản */
export async function markInvoiceSent(id: string, mode: DocMode): Promise<{ ok?: boolean; n?: number; error?: string }> {
  const { user, b, inv, error } = await loadInvoice(id);
  if (error || !inv || !b || !user) return { error };
  if (inv.status === "VOID") return { error: "Invoice đã huỷ" };
  if (!DOC_MODES.includes(mode)) return { error: "Chọn Invoice hoặc Receipt" };
  const d = await db();
  const today = todayISO();
  const view = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today).find((x) => x.inv.id === id)!;
  const n = (inv.versions.at(-1)?.n ?? 0) + 1;
  const version: InvoiceVersion = { n, mode, sentAt: new Date().toISOString(), sentById: user.id, data: invoiceDocData(view, b, today, mode) };
  await updateRow((await sql()).query, "customer_invoice", id, {
    status: "SENT", sentAt: new Date(), docMode: mode, versions: JSON.stringify([...inv.versions, version]),
  });
  await audit(user.id, "booking", inv.bookingId, "invoice.sent", { invoiceNo: inv.invoiceNo, mode, n });
  touch();
  return { ok: true, n };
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
  if (inv.versions.length) return { error: "Invoice đã gửi khách — dùng “Huỷ invoice” thay vì xoá" };
  await (await sql()).query("DELETE FROM app.customer_invoice WHERE id = $1", [id]);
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
