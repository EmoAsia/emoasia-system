/**
 * Quyết toán tour: sau khi điều hành Hoàn tất, Kế toán đối chiếu xong tiền thì chốt — chụp lại lãi, hoa hồng theo số lúc đó
 * (tiền khách về sau lúc hoàn tất, phí ngân hàng…). Không chặn cứng: còn vướng gì thì nhắc, vẫn quyết toán được.
 */
import { fmtDate } from "../dates";
import { money } from "../../format";
import type { BookingCommission } from "../commission";
import type { Booking, CloseSnapshot, CommissionSnapshot, ISODate } from "../types";
import type { BookingFinance } from "./index";
import { isClosed } from "./reports";

export const isSettled = (b: Pick<Booking, "opsStatus" | "settledAt">) => isClosed(b) && !!b.settledAt;
/** Tour đã hoàn tất, chưa quyết toán */
export const awaitsSettle = (b: Pick<Booking, "opsStatus" | "settledAt">) => isClosed(b) && !b.settledAt;

/** Điều nên xử lý trước khi quyết toán (số tính lại lúc này); rỗng = tour sạch, chọn nhiều tour để quyết toán một lần được */
export function settleIssues(b: Pick<Booking, "endDate" | "status">, f: BookingFinance, i: { guideOpen?: number; noInvoice?: number; /** Phí ngân hàng đã ghi cho tour */ bankFee?: number } = {}): string[] {
  return [
    !f.ended && b.status !== "CANCELLED" && `Tour tới ${fmtDate(b.endDate)} mới kết thúc`,
    f.awaiting > 0 && `Tiền khách chờ xác nhận ${money(f.awaiting)}`,
    f.receivable > 0 && `Khách còn nợ ${money(f.receivable)}`,
    f.overpaid > 0 && `Khách trả thừa ${money(f.overpaid)}`,
    f.refundDue > 0 && `Còn phải hoàn khách ${money(f.refundDue)}`,
    f.supplierDue > 0.5 && `Còn phải trả NCC ${money(f.supplierDue)}`,
    f.supplierOver > 0.5 && `NCC phải hoàn ${money(f.supplierOver)}`,
    !!i.guideOpen && "Guide chưa quyết toán",
    f.feeProfit > 0.5 && !i.bankFee && `Đã thu phí thanh toán ${money(f.feeProfit)}, chưa ghi phí ngân hàng`,
    !!i.noInvoice && `${i.noInvoice} dịch vụ thiếu hoá đơn`,
  ].filter((x): x is string => !!x);
}

export const closeSnapshotOf = (f: BookingFinance, at: string): CloseSnapshot => ({
  closedAt: at, revenue: f.revenue, cost: f.cost, profit: f.profit, fx: f.fxProfit, fee: f.feeProfit, paid: f.paid, supplierPaid: f.supplierPaid,
});

export const commissionSnapshotOf = (c: BookingCommission, day: ISODate): CommissionSnapshot => ({
  finalizedAt: day, profit: c.profit, mainRate: c.main.rate, mainAmount: c.main.amount, supportRate: c.support?.rate ?? 0, supportAmount: c.support?.amount ?? 0,
});

/**
 * Hoa hồng chụp lại lúc quyết toán: giữ tỷ lệ của lúc hoàn tất, cộng phần lãi đổi thêm từ đó × tỷ lệ.
 * Hoa hồng nhập từ sổ cũ (không có số chụp lãi trong app) giữ nguyên.
 */
export function settledCommission(b: Pick<Booking, "status" | "commissionSnapshot" | "closeSnapshot">, profit: number, live: BookingCommission, day: ISODate): CommissionSnapshot {
  const s = b.commissionSnapshot;
  if (!s) return commissionSnapshotOf(live, day);
  if (!b.closeSnapshot || b.status === "CANCELLED") return s;
  const more = profit - b.closeSnapshot.profit;
  return { ...s, finalizedAt: day, profit: s.profit + more, mainAmount: s.mainAmount + more * s.mainRate, supportAmount: s.supportAmount + more * s.supportRate };
}
