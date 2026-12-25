import { diffDays } from "./dates";
import type { ISODate } from "./types";

/** Lịch thu dự kiến (VND) của booking — sinh từ các đợt trong invoice (invoiceDues); so với tiền thực thu (phân bổ lần lượt theo hạn) */
export interface PaymentDue {
  id: string;
  bookingId: string;
  label: string;
  dueDate: ISODate;
  amount: number;
}

export type DueState = "PAID" | "PARTIAL" | "OVERDUE" | "DUE_SOON" | "UPCOMING";

export interface DueStatus extends PaymentDue {
  covered: number;
  remaining: number;
  state: DueState;
}

export const DUE_STATE_LABEL: Record<DueState, string> = {
  PAID: "Đã thu",
  PARTIAL: "Thu một phần",
  OVERDUE: "Quá hạn",
  DUE_SOON: "Sắp đến hạn",
  UPCOMING: "Chưa đến hạn",
};

/**
 * Còn thiếu dưới mức này (VND) coi như đã thu đủ: chênh do làm tròn USD ↔ VND / phí chuyển khoản, không phải việc đòi khách.
 * Tiền còn phải thu vẫn hiện đúng số; chỉ không báo đỏ "quá hạn".
 */
export const SMALL_DUE_VND = 10_000;
/** Đợt đã thu gần đủ: chỉ còn thiếu số lẻ (dưới 10.000đ và dưới 1% của đợt) */
export const isSmallRest = (amountVnd: number, restVnd: number) => restVnd < Math.min(SMALL_DUE_VND, amountVnd * 0.01);

export function scheduleStatus(dues: PaymentDue[], paid: number, today: ISODate, soonDays = 7): DueStatus[] {
  let pool = Math.max(0, paid);
  return [...dues]
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
    .map((d) => {
      const covered = Math.min(pool, d.amount);
      pool -= covered;
      const remaining = d.amount - covered;
      const days = diffDays(today, d.dueDate);
      let state: DueState;
      if (remaining <= 0.5 || isSmallRest(d.amount, remaining)) state = "PAID";
      else if (days < 0) state = "OVERDUE";
      else if (days <= soonDays) state = covered > 0 ? "PARTIAL" : "DUE_SOON";
      else state = covered > 0 ? "PARTIAL" : "UPCOMING";
      return { ...d, covered, remaining, state };
    });
}

/** Các đợt (theo thứ tự hạn) được một khoản tiền phủ hết — dùng cho tiền sales đã ghi, đang chờ Kế toán xác nhận */
export function coveredDues(dues: { id: string; remaining: number }[], money: number): Set<string> {
  const out = new Set<string>();
  let left = money;
  for (const x of dues) {
    // Lệch tỷ giá / làm tròn vài nghìn đồng vẫn coi là đủ
    if (left <= 0 || !(left >= x.remaining || isSmallRest(x.remaining, x.remaining - left))) break;
    out.add(x.id);
    left -= x.remaining;
  }
  return out;
}
