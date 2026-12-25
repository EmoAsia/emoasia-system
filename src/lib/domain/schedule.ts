import { DEFAULT_USD_RATE } from "./finance/types";
import type { ISODate } from "./types";

/** Một đợt khách phải trả (VND) — tính ở receivable.ts */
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

/** Còn thiếu dưới 5 USD và dưới 1% (làm tròn USD ↔ VND, phí chuyển khoản): coi như đã trả đủ, không đòi khách */
export const SMALL_DUE_USD = 5;
export const isSmallRest = (amountVnd: number, restVnd: number, vndPerUsd = DEFAULT_USD_RATE) =>
  restVnd < SMALL_DUE_USD * vndPerUsd && restVnd < amountVnd * 0.01;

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
