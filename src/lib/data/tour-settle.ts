import "server-only";
import { guideAdvances, isUnsettled } from "../domain/finance/guide";
import { closeSnapshotOf, isSettled, settledCommission, settleIssues } from "../domain/finance/settle";
import { isLive } from "../domain/finance/txn";
import { missingInvoice } from "../domain/supplier-ledger";
import type { Booking } from "../domain/types";
import { rowsOf } from "./core-cache";
import { PayError } from "./pay-guard";
import { computeView, type CoreDB } from "./repo";
import type { Query } from "./sql";

/** Số liệu quyết toán của 1 tour: tính lại từ sổ hiện tại, bỏ qua số đã chụp lúc hoàn tất */
export function settleView(d: CoreDB, b: Booking, today: string) {
  const v = computeView(d, { ...b, closeSnapshot: undefined }, today), f = v.finance;
  const guideOpen = guideAdvances(rowsOf(d.finTxns, "bookingId", b.id)).filter(isUnsettled).length;
  const noInvoice = rowsOf(d.services, "bookingId", b.id).filter((s) => missingInvoice(s, b, today)).length;
  const feeCats = new Set(d.finCategories.filter((c) => c.systemKey === "BANK_FEE").map((c) => c.id));
  const bankFee = rowsOf(d.finTxns, "bookingId", b.id).filter((t) => isLive(t) && t.kind === "EXPENSE" && feeCats.has(t.categoryId ?? "")).reduce((t, x) => t + x.amount, 0);
  return { finance: f, issues: settleIssues(b, f, { guideOpen, noInvoice, bankFee }), close: closeSnapshotOf(f, new Date().toISOString()), commission: settledCommission(b, f.profit, v.commission, today) };
}

/** Trong transaction, sau khi khoá booking: chi phí và tiền khách đọc thẳng từ DB phải đúng bằng số sắp chụp, không thì người khác vừa ghi thêm */
export async function assertTourMoney(q: Query, bookingId: string, f: { cost: number; paid: number }): Promise<void> {
  // Gồm chi khác gắn booking (Kế toán ghi ở Thu chi)
  const [c] = await q<{ cost: number; paid: number }>(
    `SELECT (SELECT coalesce(sum(unit_price * quantity), 0) FROM app.ops_service WHERE booking_id = $1 AND status <> 'CANCELLED')
          + (SELECT coalesce(sum(amount), 0) FROM app.fin_txn WHERE booking_id = $1 AND kind = 'EXPENSE' AND voided_at IS NULL AND NOT needs_confirm) AS cost,
            (SELECT coalesce(sum(CASE WHEN kind = 'CUSTOMER_REFUND' THEN -amount ELSE amount END), 0) FROM app.fin_txn
              WHERE booking_id = $1 AND kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND voided_at IS NULL AND NOT needs_confirm) AS paid`, [bookingId]);
  if (Math.abs(Number(c.cost) - f.cost) > 0.5) throw new PayError("Chi phí vừa được sửa — tải lại trang");
  if (Math.abs(Number(c.paid) - f.paid) > 0.5) throw new PayError("Tiền khách vừa được ghi thêm — tải lại trang");
}

/** Số cho hộp Quyết toán */
export function settleSummary(d: CoreDB, b: Booking, today: string) {
  const s = settleView(d, b, today), was = b.commissionSnapshot;
  return {
    id: b.id, no: b.bookingNo, revenue: s.close.revenue, cost: s.close.cost, profit: s.close.profit, wasProfit: b.status === "CANCELLED" ? undefined : b.closeSnapshot?.profit,
    commission: s.commission.mainAmount + s.commission.supportAmount, wasCommission: was && was.mainAmount + was.supportAmount, issues: s.issues, settled: isSettled(b),
  };
}
