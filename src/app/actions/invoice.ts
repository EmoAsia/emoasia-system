"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { INVOICE_GROUPS, defaultInvoiceLines, invoiceNumber } from "@/lib/domain/invoice";
import { newShareToken } from "@/lib/domain/program";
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

/** Tạo invoice: lần đầu lấy giá từ booking (VND → USD theo tỉ giá); lần sau copy invoice gần nhất và bật "Amount received" (đòi phần còn lại) */
export async function createInvoice(bookingId: string): Promise<{ id?: string; error?: string }> {
  const { user, b, error } = await load(bookingId);
  if (error || !b) return { error };
  const d = await db();
  const prev = d.customerInvoices.filter((x) => x.bookingId === b.id).at(-1);
  const fx = prev?.fxRate ?? d.settings.usdRate;
  const n = d.customerInvoices.filter((x) => x.bookingId === b.id).length + 1;
  let no = invoiceNumber(b.code, n);
  while (d.customerInvoices.some((x) => x.invoiceNo === no)) no = `${no}b`;
  const id = await insertRow((await sql()).query, "customer_invoice", {
    bookingId: b.id,
    invoiceNo: no,
    issuedDate: todayISO(),
    fxRate: fx,
    lines: JSON.stringify(prev?.lines ?? defaultInvoiceLines(b, fx)),
    depositLandPct: prev?.depositLandPct ?? d.settings.depositPercent ?? 20,
    depositOtherPct: prev?.depositOtherPct ?? 100,
    showReceived: !!prev,
    notes: prev?.notes,
    createdById: user.id,
  });
  await audit(user.id, "booking", b.id, "invoice.create", { invoiceNo: no });
  touch();
  return { id };
}

const SaveSchema = z.object({
  issuedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  fxRate: z.number().positive("Tỉ giá > 0"),
  lines: z.array(z.object({
    group: z.enum(INVOICE_GROUPS),
    description: z.string().trim().min(1, "Nhập mô tả dịch vụ").max(300),
    pax: z.number().min(0).max(1000),
    unitPrice: z.number().min(0).max(10_000_000),
  })).min(1, "Cần ít nhất 1 dòng").max(50),
  depositLandPct: z.number().min(0).max(100),
  depositOtherPct: z.number().min(0).max(100),
  showReceived: z.boolean(),
  notes: z.string().trim().max(2000).optional(),
});

export async function saveInvoice(id: string, input: z.input<typeof SaveSchema>): Promise<{ ok?: boolean; error?: string }> {
  const inv = (await db()).customerInvoices.find((x) => x.id === id);
  if (!inv) return { error: "Không tìm thấy invoice" };
  const { user, error } = await load(inv.bookingId);
  if (error) return { error };
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  await updateRow((await sql()).query, "customer_invoice", id, {
    ...p.data, lines: JSON.stringify(p.data.lines), notes: p.data.notes || null, updatedAt: new Date(),
  });
  await audit(user.id, "booking", inv.bookingId, "invoice.update", { invoiceNo: inv.invoiceNo });
  touch();
  return { ok: true };
}

/** Bật link cho khách (giữ link cũ nếu đã có) */
export async function shareInvoice(id: string): Promise<{ token?: string; error?: string }> {
  const inv = (await db()).customerInvoices.find((x) => x.id === id);
  if (!inv) return { error: "Không tìm thấy invoice" };
  const { error } = await load(inv.bookingId);
  if (error) return { error };
  if (inv.token) return { token: inv.token };
  const token = newShareToken((n) => randomBytes(n));
  await updateRow((await sql()).query, "customer_invoice", id, { token });
  touch();
  return { token };
}

export async function markInvoiceSent(id: string): Promise<{ ok?: boolean; error?: string }> {
  const inv = (await db()).customerInvoices.find((x) => x.id === id);
  if (!inv) return { error: "Không tìm thấy invoice" };
  const { user, error } = await load(inv.bookingId);
  if (error) return { error };
  await updateRow((await sql()).query, "customer_invoice", id, { status: "SENT", sentAt: new Date() });
  await audit(user.id, "booking", inv.bookingId, "invoice.sent", { invoiceNo: inv.invoiceNo });
  touch();
  return { ok: true };
}

export async function deleteInvoice(id: string): Promise<{ ok?: boolean; error?: string }> {
  const inv = (await db()).customerInvoices.find((x) => x.id === id);
  if (!inv) return { error: "Không tìm thấy invoice" };
  const { user, error } = await load(inv.bookingId);
  if (error) return { error };
  await (await sql()).query("DELETE FROM app.customer_invoice WHERE id = $1", [id]);
  await audit(user.id, "booking", inv.bookingId, "invoice.delete", { invoiceNo: inv.invoiceNo, sent: inv.status === "SENT" });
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
