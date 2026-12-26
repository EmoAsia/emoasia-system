import "server-only";
import { randomUUID } from "node:crypto";
import type { FinTxn } from "../domain/finance/types";
import { fmtDate } from "../domain/dates";
import { closeHold, reopenHold } from "./booking-hold";
import { insertRow, nullify, updateRow } from "./rows";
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
    case "SUPPLIER_REFUND":
      return t.opsServiceId ? undefined : "NCC hoàn tiền phải gắn dịch vụ";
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
  const accIds = [t.accountId, t.toAccountId].filter((x): x is string => !!x);
  const accs = accIds.length ? await q<{ id: string; currency: string; supplier_id: string | null }>("SELECT id, currency, supplier_id FROM app.fin_account WHERE id = ANY($1::uuid[])", [accIds]) : [];
  if (t.id) {
    // Cùng một form gửi hai lần gần như cùng lúc: người sau chờ rồi thấy đã ghi
    await q("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [id]);
    if ((await q("SELECT 1 FROM app.fin_txn WHERE id = $1", [id])).length) throw new PayError("Khoản này vừa được ghi — tải lại trang để xem");
  }
  // Tiền VND vào / ra quỹ USD: chốt tỷ giá lúc ghi — không thì số dư quỹ USD tự đổi mỗi khi sửa tỷ giá ở Thông số
  if (!t.fxRate && (t.currency ?? "VND") === "VND" && accs.some((a) => a.currency === "USD")) t = { ...t, fxRate: await usdRateNow(q) };
  for (const a of accs) if (a.supplier_id) await assertPrepaid(q, t, a.id, a.supplier_id);
  await insertRow(q, "fin_txn", { ...t, id, currency: t.currency ?? "VND", amount: Math.round(t.amount * 100) / 100 });
  if (t.kind === "CUSTOMER_IN" && !t.needsConfirm && t.bookingId) await closeHold(q, t.bookingId, { userId: t.createdById, date: t.date, paid: true });
  return id;
}

/** Tỷ giá Thông số, đọc trong transaction ghi tiền */
async function usdRateNow(q: Query): Promise<number> {
  const [r] = await q<{ rate: number | null }>("SELECT COALESCE((SELECT (value->>'usdRate')::numeric FROM app.setting WHERE id = 1), $1::numeric) AS rate", [DEFAULT_USD_RATE]);
  return Number(r.rate);
}

/** Phần của giao dịch sửa được sau khi ghi; số tiền, loại, booking, dịch vụ thì huỷ rồi ghi lại */
export type TxnPatch = Partial<Pick<FinTxn, "date" | "accountId" | "method" | "ref" | "note" | "counterparty" | "categoryId" | "recognizedMonth" | "hasInvoice" | "attachment">>;

/** Quỹ của giao dịch không đổi được: chuyển quỹ (hai đầu), tiền ở guide, tiền trả trước ở NCC */
export const fundFixed = (t: Pick<FinTxn, "kind" | "accountId" | "resourceId">, accounts: { id: string; supplierId?: string }[]) =>
  t.kind === "TRANSFER" || t.kind === "GUIDE_SPEND" || (t.kind === "CUSTOMER_IN" && !!t.resourceId) || !!accounts.find((a) => a.id === t.accountId)?.supplierId;

/**
 * Sửa giao dịch đã ghi (người gọi kiểm quyền + ghi audit_log). `ids`: khoản đang sửa hoặc cả lô trả gộp. Phí ngân hàng ghi kèm tiền khách
 * (batch_id = id khoản khách) đi theo ngày và quỹ của khoản đó; đề nghị thanh toán đi theo ngày và quỹ đã chi.
 */
export async function editTxns(q: Query, ids: string[], patch: TxnPatch): Promise<void> {
  const rows = await q<{ id: string; kind: string; currency: string; fx_rate: number | null; account_id: string | null; payment_request_id: string | null; batch_id: string | null }>(
    `SELECT id, kind, currency, fx_rate, account_id, payment_request_id, batch_id FROM app.fin_txn
      WHERE (id = ANY($1::uuid[]) OR (batch_id = ANY($1::uuid[]) AND kind = 'EXPENSE')) AND voided_at IS NULL AND NOT needs_confirm ORDER BY id FOR UPDATE`, [ids]);
  if (ids.some((id) => !rows.some((r) => r.id === id))) throw new PayError("Giao dịch vừa bị huỷ hoặc đổi — tải lại trang");
  const money: TxnPatch = { ...("date" in patch ? { date: patch.date } : {}), ...("accountId" in patch ? { accountId: patch.accountId } : {}) };
  const usd = patch.accountId ? (await q<{ currency: string }>("SELECT currency FROM app.fin_account WHERE id = $1", [patch.accountId]))[0]?.currency === "USD" : false;
  for (const r of rows) {
    const own = ids.includes(r.id) ? patch : money;
    if (!Object.keys(own).length) continue;
    // Tiền VND chuyển sang quỹ USD: chốt tỷ giá như lúc ghi
    const fx = usd && r.currency === "VND" && !r.fx_rate ? { fxRate: await usdRateNow(q) } : {};
    await updateRow(q, "fin_txn", r.id, { ...nullify(own, Object.keys(own) as (keyof TxnPatch)[]), ...fx, updatedAt: new Date() });
  }
  const reqs = [...new Set(rows.map((r) => r.payment_request_id).filter((x): x is string => !!x))];
  if (reqs.length && Object.keys(money).length) await q("UPDATE app.payment_request SET paid_date = COALESCE($2::date, paid_date), paid_account_id = COALESCE($3::uuid, paid_account_id) WHERE id = ANY($1::uuid[]) AND status = 'PAID'", [reqs, money.date ?? null, money.accountId ?? null]);
}

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Số dư trả trước ở NCC (khoá quỹ: hai người cùng trả từ đây không vượt số dư) */
async function prepaidBalance(q: Query, accountId: string): Promise<{ name: string; balance: number }> {
  const [a] = await q<{ name: string; opening_balance: number }>("SELECT name, opening_balance FROM app.fin_account WHERE id = $1 FOR UPDATE", [accountId]);
  const [r] = await q<{ n: number }>(
    `SELECT coalesce(sum(CASE WHEN to_account_id = $1 OR kind = 'SUPPLIER_REFUND' THEN amount ELSE -amount END), 0) AS n FROM app.fin_txn
      WHERE (account_id = $1 OR to_account_id = $1) AND voided_at IS NULL AND NOT needs_confirm`, [accountId]);
  return { name: a.name, balance: Number(a.opening_balance) + Number(r.n) };
}

/** Quỹ trả trước NCC: chỉ nạp từ / trả về quỹ công ty, trả đúng NCC đó, nhận tiền NCC đó giữ lại; không chi quá số dư */
async function assertPrepaid(q: Query, t: TxnInput, accountId: string, supplierId: string) {
  if (t.kind === "TRANSFER") {
    const [x] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.fin_account WHERE id = ANY($1::uuid[]) AND supplier_id IS NOT NULL", [[t.accountId, t.toAccountId]]);
    if (x.n > 1) throw new PayError("Không chuyển thẳng tiền trả trước giữa hai NCC");
  } else {
    const [s] = t.kind === "SUPPLIER_PAY" || t.kind === "SUPPLIER_REFUND" ? await q<{ supplier_id: string | null }>("SELECT supplier_id FROM app.ops_service WHERE id = $1", [t.opsServiceId]) : [];
    if (s?.supplier_id !== supplierId) throw new PayError("Quỹ trả trước chỉ dùng để trả đúng nhà cung cấp đó");
  }
  if (t.accountId !== accountId || t.kind === "SUPPLIER_REFUND") return;
  const { balance } = await prepaidBalance(q, accountId);
  if (t.amount > balance + 0.5) throw new PayError(`Số dư trả trước chỉ còn ${vnd(Math.max(0, balance))}`);
}

/**
 * Huỷ giao dịch (không xoá cứng) — người gọi ghi audit_log. Chặn (PayError) khi huỷ xong số liệu thành âm: huỷ khoản trả
 * mà NCC đã hoàn, huỷ tiền khách đã hoàn lại, huỷ tạm ứng guide đã hoàn ứng, huỷ khoản nạp trả trước đã dùng.
 */
export async function voidTxns(q: Query, ids: string[], userId: string, reason?: string) {
  if (!ids.length) return 0;
  const r = await q<{ id: string; kind: string; booking_id: string | null; ops_service_id: string | null; resource_id: string | null; account_id: string | null; to_account_id: string | null; needs_confirm: boolean }>(
    `UPDATE app.fin_txn SET voided_at = now(), voided_by_id = $2, void_reason = $3, updated_at = now() WHERE id = ANY($1::uuid[]) AND voided_at IS NULL
      RETURNING id, kind, booking_id, ops_service_id, resource_id, account_id, to_account_id, needs_confirm`,
    [ids, userId, reason ?? null],
  );
  const live = r.filter((x) => !x.needs_confirm);
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  const over = async (text: string, xs: string[]) => (xs.length ? (await q<{ n: number }>(text, [xs])).length > 0 : false);
  if (await over(`SELECT 1 AS n FROM app.fin_txn WHERE ops_service_id = ANY($1::uuid[]) AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND', 'SUPPLIER_REFUND') AND voided_at IS NULL AND (kind = 'SUPPLIER_REFUND' OR NOT needs_confirm)
      GROUP BY ops_service_id HAVING sum(CASE WHEN kind = 'SUPPLIER_REFUND' THEN -amount ELSE amount END) < -0.5`, uniq(live.filter((x) => x.kind === "SUPPLIER_PAY" || x.kind === "GUIDE_SPEND").map((x) => x.ops_service_id))))
    throw new PayError("NCC đã hoàn tiền của khoản này — huỷ khoản NCC hoàn trước");
  if (await over(`SELECT 1 AS n FROM app.fin_txn WHERE booking_id = ANY($1::uuid[]) AND kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND voided_at IS NULL AND NOT needs_confirm
      GROUP BY booking_id HAVING sum(CASE WHEN kind = 'CUSTOMER_REFUND' THEN -amount ELSE amount END) < -0.5`, uniq(live.filter((x) => x.kind === "CUSTOMER_IN").map((x) => x.booking_id))))
    throw new PayError("Đã hoàn tiền khách từ khoản này — huỷ khoản hoàn trước, hoặc ghi khoản đúng rồi mới huỷ");
  if (await over(`SELECT 1 AS n FROM app.fin_txn WHERE booking_id = ANY($1::uuid[]) AND resource_id IS NOT NULL AND kind IN ('GUIDE_ADVANCE', 'CUSTOMER_IN', 'GUIDE_RETURN') AND voided_at IS NULL AND (kind = 'GUIDE_RETURN' OR NOT needs_confirm)
      GROUP BY booking_id, resource_id HAVING sum(CASE WHEN kind = 'GUIDE_RETURN' THEN -amount ELSE amount END) < -0.5`, uniq(live.filter((x) => x.resource_id && (x.kind === "GUIDE_ADVANCE" || x.kind === "CUSTOMER_IN")).map((x) => x.booking_id))))
    throw new PayError("Guide đã hoàn ứng từ khoản này — huỷ khoản hoàn ứng trước");
  const accs = uniq(live.flatMap((x) => [x.account_id, x.to_account_id]));
  for (const a of accs.length ? await q<{ id: string }>("SELECT id FROM app.fin_account WHERE id = ANY($1::uuid[]) AND supplier_id IS NOT NULL ORDER BY id", [accs]) : []) {
    const { name, balance } = await prepaidBalance(q, a.id);
    if (balance < -0.5) throw new PayError(`${name}: tiền này đã dùng để trả NCC — huỷ khoản trả trước`);
  }
  for (const id of uniq(live.filter((x) => x.kind === "CUSTOMER_IN").map((x) => x.booking_id))) await reopenHold(q, id, userId);
  return r.length;
}
