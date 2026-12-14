"use server";

import { revalidatePath } from "next/cache";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { notifySales } from "@/lib/data/trip-notify";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Kế toán xác nhận tiền khách sales đã báo (đối chiếu sao kê): "Xác nhận tiền về" → tính vào đã thu, quỹ, đợt invoice;
 * "Chưa thấy tiền" (kèm lý do) → báo sales, khoản vẫn chờ (sales huỷ / ghi lại).
 */
async function pending(ids: string[]) {
  const user = await requireUser();
  if (!canManageFinance(user)) return { user, error: "Bạn không có quyền" };
  const d = await db();
  const txns = d.finTxns.filter((t) => ids.includes(t.id) && t.needsConfirm && !t.voidedAt);
  if (txns.length === 0) return { user, error: "Không có khoản nào đang chờ" };
  return { user, d, txns };
}

export async function confirmCustomerPayments(ids: string[], accountId?: string): Promise<{ error?: string; count?: number }> {
  const r = await pending(ids);
  if (!r.txns) return { error: r.error };
  const { user, d, txns } = r;
  if (accountId && !d.finAccounts.some((a) => a.id === accountId && a.active)) return { error: "Quỹ không hợp lệ" };
  const s = await sql();
  await s.tx(async (q) => {
    await q(
      `UPDATE app.fin_txn SET needs_confirm = false, confirmed_at = now(), confirmed_by_id = $2, flag_note = NULL, flagged_at = NULL, flagged_by_id = NULL,
              account_id = COALESCE(account_id, $3::uuid), updated_at = now()
        WHERE id = ANY($1::uuid[]) AND needs_confirm AND voided_at IS NULL`,
      [txns.map((t) => t.id), user.id, accountId ?? null],
    );
    for (const t of txns) {
      const b = d.bookings.find((x) => x.id === t.bookingId);
      if (b) await notifySales(q, b, user, `${user.name} xác nhận tiền về ${t.amount.toLocaleString("vi-VN")}đ (${b.bookingNo})`);
    }
  });
  await audit(user.id, "fin_txn", txns[0].bookingId ?? "", "confirm", { ids: txns.map((t) => t.id), accountId });
  revalidatePath("/", "layout");
  return { count: txns.length };
}

export async function flagCustomerPayments(ids: string[], reason: string): Promise<{ error?: string; count?: number }> {
  const note = reason.trim().slice(0, 500);
  if (!note) return { error: "Nhập lý do" };
  const r = await pending(ids);
  if (!r.txns) return { error: r.error };
  const { user, d, txns } = r;
  const s = await sql();
  await s.tx(async (q) => {
    await q("UPDATE app.fin_txn SET flag_note = $2, flagged_at = now(), flagged_by_id = $3, updated_at = now() WHERE id = ANY($1::uuid[])", [txns.map((t) => t.id), note, user.id]);
    for (const t of txns) {
      const b = d.bookings.find((x) => x.id === t.bookingId);
      if (b) await notifySales(q, b, user, `Kế toán chưa thấy tiền ${t.amount.toLocaleString("vi-VN")}đ (${b.bookingNo}): ${note}`);
    }
  });
  await audit(user.id, "fin_txn", txns[0].bookingId ?? "", "flag", { ids: txns.map((t) => t.id), reason: note });
  revalidatePath("/", "layout");
  return { count: txns.length };
}
