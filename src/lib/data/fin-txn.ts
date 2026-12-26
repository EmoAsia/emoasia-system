import "server-only";
import { randomUUID } from "node:crypto";
import type { FinTxn } from "../domain/finance/types";
import { fmtDate } from "../domain/dates";
import { insertRow } from "./rows";
import { DEFAULT_USD_RATE } from "../domain/finance/types";
import { PayError } from "./pay-guard";
import type { Query } from "./sql";

/**
 * Cổng ghi tiền duy nhất của module Tài chính (docs/ACCOUNTING-BASIC.md mục 3): mọi khoản thu / chi
 * (tiền khách, trả NCC, trả gộp, chi công ty, chuyển quỹ, tạm ứng guide) đều ghi vào `fin_txn` qua đây.
 * Quyền kiểm tra ở server action gọi hàm này; ở đây chỉ kiểm tra tính hợp lệ của giao dịch.
 */
export type TxnInput = Omit<FinTxn, "id" | "voidedAt" | "voidedById" | "voidReason" | "createdAt" | "currency"> & { id?: string; currency?: FinTxn["currency"] };

export function txnError(t: TxnInput): string | undefined {
  if (!(t.amount > 0)) return "Số tiền phải lớn hơn 0";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return "Ngày không hợp lệ";
  switch (t.kind) {
    case "CUSTOMER_IN":
    case "CUSTOMER_REFUND":
      return t.bookingId ? undefined : "Tiền khách phải gắn booking";
    case "SUPPLIER_PAY":
      return t.opsServiceId ? undefined : "Trả NCC phải gắn dịch vụ";
    case "TRANSFER":
      if (!t.accountId || !t.toAccountId) return "Chọn quỹ chuyển và quỹ nhận";
      return t.accountId === t.toAccountId ? "Quỹ chuyển và quỹ nhận phải khác nhau" : undefined;
    case "GUIDE_ADVANCE":
    case "GUIDE_RETURN":
    case "GUIDE_SPEND":
      return t.resourceId ? undefined : "Chọn guide";
    case "EXPENSE":
    case "INCOME":
      return t.categoryId ? undefined : "Chọn danh mục";
  }
}

/**
 * Form ghi tiền gửi kèm `opId` (ActionDialog `once`) = id giao dịch sẽ ghi. Mất mạng sau khi server đã ghi, người dùng bấm Lưu lại:
 * thấy id đã có thì không ghi lần nữa. Trả undefined = chưa ghi, làm tiếp.
 */
export function sentBefore(txns: FinTxn[], opId: string | undefined, t: Pick<FinTxn, "kind" | "date" | "amount" | "bookingId">): { ok: true } | { error: string } | undefined {
  const x = opId ? txns.find((y) => y.id === opId) : undefined;
  if (!x) return undefined;
  if (!x.voidedAt && x.kind === t.kind && x.bookingId === t.bookingId && x.date === t.date && Math.abs(x.amount - t.amount) < 0.5) return { ok: true };
  return { error: `Lần bấm Lưu trước đã ghi${x.bookingId === t.bookingId ? ` ${x.amount.toLocaleString("vi-VN")}đ ngày ${fmtDate(x.date)}` : ""}. Đóng form, kiểm lại khoản đã ghi rồi mở form mới nếu cần ghi thêm` };
}

/** Ghi một giao dịch (trong transaction của action). Trả về id. */
export async function recordTxn(q: Query, t: TxnInput): Promise<string> {
  const err = txnError(t);
  if (err) throw new Error(err);
  const id = t.id ?? randomUUID();
  if (t.id) {
    // Cùng một form gửi hai lần gần như cùng lúc: người sau chờ rồi thấy đã ghi
    await q("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [id]);
    if ((await q("SELECT 1 FROM app.fin_txn WHERE id = $1", [id])).length) throw new PayError("Khoản này vừa được ghi — tải lại trang để xem");
  }
  // Tiền VND vào / ra quỹ USD: chốt tỉ giá lúc ghi — không thì số dư quỹ USD tự đổi mỗi khi sửa tỉ giá ở Thông số
  if (!t.fxRate && (t.currency ?? "VND") === "VND" && (t.accountId || t.toAccountId)) {
    const [r] = await q<{ rate: number | null }>(
      `SELECT COALESCE((SELECT (value->>'usdRate')::numeric FROM app.setting WHERE id = 1), $2::numeric) AS rate
        FROM app.fin_account WHERE id = ANY($1::uuid[]) AND currency = 'USD' LIMIT 1`,
      [[t.accountId, t.toAccountId].filter(Boolean), DEFAULT_USD_RATE],
    );
    if (r?.rate) t = { ...t, fxRate: Number(r.rate) };
  }
  await insertRow(q, "fin_txn", { ...t, id, currency: t.currency ?? "VND", amount: Math.round(t.amount * 100) / 100 });
  return id;
}

/** Huỷ giao dịch (không xoá cứng) — người gọi ghi audit_log */
export async function voidTxns(q: Query, ids: string[], userId: string, reason?: string) {
  if (!ids.length) return 0;
  const r = await q(
    "UPDATE app.fin_txn SET voided_at = now(), voided_by_id = $2, void_reason = $3, updated_at = now() WHERE id = ANY($1::uuid[]) AND voided_at IS NULL RETURNING id",
    [ids, userId, reason ?? null],
  );
  return r.length;
}
