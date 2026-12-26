"use server";

import { revalidatePath } from "next/cache";
import { audit, db } from "@/lib/data/repo";
import { sql, type Query } from "@/lib/data/sql";
import { notifySales, sendNotice } from "@/lib/data/trip-notify";
import type { FinTxn } from "@/lib/domain/finance/types";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking } from "@/lib/domain/types";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Kế toán xác nhận tiền vào do sales / điều hành báo (tiền khách, NCC hoàn, guide hoàn ứng; đối chiếu sao kê):
 * "Xác nhận tiền về" → tính vào số liệu, quỹ, đợt invoice; "Chưa thấy tiền" (kèm lý do) → báo người ghi, khoản vẫn chờ (huỷ / ghi lại).
 */
async function pending(ids: string[]) {
  const user = await requireUser();
  if (!canManageFinance(user)) return { user, error: "Bạn không có quyền" };
  const d = await db();
  const txns = d.finTxns.filter((t) => ids.includes(t.id) && t.needsConfirm && !t.voidedAt);
  if (txns.length === 0) return { user, error: "Không có khoản nào đang chờ" };
  return { user, d, txns };
}

/** Tiền khách báo sales của booking, khoản khác báo người đã ghi */
const tell = (q: Query, b: Booking, t: FinTxn, actor: { id: string }, text: string) =>
  t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND" ? notifySales(q, b, actor, text) : sendNotice(q, b, actor.id, [t.createdById ?? ""], text, "BOOKING_CHANGED");
const what = (t: FinTxn) => (t.kind === "CUSTOMER_IN" ? "" : `${TXN_KIND_LABEL[t.kind]} `);

export async function confirmCustomerPayments(ids: string[], accountId?: string): Promise<{ error?: string; count?: number }> {
  const r = await pending(ids);
  if (!r.txns) return { error: r.error };
  const { user, d, txns } = r;
  if (accountId && !d.finAccounts.some((a) => a.id === accountId && a.active)) return { error: "Quỹ không hợp lệ" };
  const s = await sql();
  const done = await s.tx(async (q) => {
    const rows = await q<{ id: string }>(
      `UPDATE app.fin_txn SET needs_confirm = false, confirmed_at = now(), confirmed_by_id = $2, flag_note = NULL, flagged_at = NULL, flagged_by_id = NULL,
              -- Guide thu hộ: tiền còn ở guide, chưa vào quỹ nào
              account_id = CASE WHEN kind = 'CUSTOMER_IN' AND resource_id IS NOT NULL THEN account_id ELSE COALESCE(account_id, $3::uuid) END, updated_at = now()
        WHERE id = ANY($1::uuid[]) AND needs_confirm AND voided_at IS NULL RETURNING id`,
      [txns.map((t) => t.id), user.id, accountId ?? null],
    );
    // Người ghi vừa huỷ / người khác vừa xác nhận thì không báo lần nữa
    const ids = new Set(rows.map((r) => r.id)), done = txns.filter((t) => ids.has(t.id));
    for (const t of done) {
      const b = d.bookings.find((x) => x.id === t.bookingId);
      if (b) await tell(q, b, t, user, `${user.name} xác nhận tiền về ${what(t)}${t.amount.toLocaleString("vi-VN")}đ (${b.bookingNo})`);
    }
    return done;
  });
  if (!done.length) return { error: "Khoản này vừa được huỷ hoặc người khác đã xác nhận — tải lại trang" };
  await audit(user.id, "fin_txn", done[0].bookingId ?? "", "confirm", { ids: done.map((t) => t.id), accountId });
  revalidatePath("/", "layout");
  return { count: done.length };
}

export async function flagCustomerPayments(ids: string[], reason: string): Promise<{ error?: string; count?: number }> {
  const note = reason.trim().slice(0, 500);
  if (!note) return { error: "Nhập lý do" };
  const r = await pending(ids);
  if (!r.txns) return { error: r.error };
  const { user, d, txns } = r;
  const s = await sql();
  await s.tx(async (q) => {
    await q("UPDATE app.fin_txn SET flag_note = $2, flagged_at = now(), flagged_by_id = $3, updated_at = now() WHERE id = ANY($1::uuid[]) AND needs_confirm AND voided_at IS NULL", [txns.map((t) => t.id), note, user.id]);
    for (const t of txns) {
      const b = d.bookings.find((x) => x.id === t.bookingId);
      if (b) await tell(q, b, t, user, `Kế toán chưa thấy tiền ${what(t)}${t.amount.toLocaleString("vi-VN")}đ (${b.bookingNo}): ${note}`);
    }
  });
  await audit(user.id, "fin_txn", txns[0].bookingId ?? "", "flag", { ids: txns.map((t) => t.id), reason: note });
  revalidatePath("/", "layout");
  return { count: txns.length };
}
