import { isSale } from "./booking-state";
import { addDays, diffDays } from "./dates";
import type { ArDue } from "./receivable";
import type { Booking, ISODate } from "./types";

/**
 * Báo cáo tài chính cho quản lý:
 * - Công nợ phải thu theo tuổi nợ (theo hạn của từng đợt thu — receivable.ts)
 * - Phải trả nhà cung cấp (theo ngày dùng dịch vụ)
 * - Dự báo dòng tiền theo tuần
 */
export const AGING_BUCKETS = ["CURRENT", "D1_30", "D31_60", "D60P"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const AGING_LABEL: Record<AgingBucket, string> = {
  CURRENT: "Chưa đến hạn",
  D1_30: "Quá hạn 1–30 ngày",
  D31_60: "Quá hạn 31–60 ngày",
  D60P: "Quá hạn trên 60 ngày",
};

export function agingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "CURRENT";
  if (daysOverdue <= 30) return "D1_30";
  if (daysOverdue <= 60) return "D31_60";
  return "D60P";
}

/** Một khoản phải thu (phần còn lại của 1 đợt) */
export interface Receivable {
  bookingId: string;
  label: string;
  dueDate: ISODate;
  amount: number;
  /** Khách đã báo trả, chờ Kế toán xác nhận */
  waiting: boolean;
  daysOverdue: number;
  bucket: AgingBucket;
}

/** Các đợt khách còn phải trả kèm tuổi nợ; đợt đang chờ Kế toán xác nhận chưa tính là quá hạn */
export function receivables(dues: ArDue[], today: ISODate): Receivable[] {
  return dues
    .filter((d) => d.state !== "PAID")
    .map((d) => {
      const daysOverdue = d.waiting ? 0 : Math.max(0, diffDays(d.dueDate, today));
      return { bookingId: d.bookingId, label: d.label, dueDate: d.dueDate, amount: d.remaining, waiting: d.waiting, daysOverdue, bucket: agingBucket(daysOverdue) };
    });
}

/** Khoản phải thu của nhiều booking (Tổng quan tài chính, Công nợ, file Excel): bỏ booking đang giữ chỗ, khách chưa chốt thì chưa nợ */
export const openReceivables = (views: { booking: Pick<Booking, "status" | "holdUntil">; finance: { dues: ArDue[] } }[], today: ISODate): Receivable[] =>
  views.filter((v) => isSale(v.booking)).flatMap((v) => receivables(v.finance.dues, today));

export interface CashWeek {
  start: ISODate;
  end: ISODate;
  inflow: number;
  outflow: number;
  net: number;
  cumulative: number;
}

/** Dòng tiền dự kiến N tuần tới (tuần bắt đầu thứ Hai). Khoản quá hạn dồn vào tuần đầu. `opening` = tiền đang có → luỹ kế là số dư dự kiến. */
export function cashflowWeeks(inflows: { dueDate: ISODate; amount: number }[], outflows: { dueDate: ISODate; amount: number }[], today: ISODate, weeks = 8, opening = 0): CashWeek[] {
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = thứ Hai
  const first = addDays(today, -dow);
  const res: CashWeek[] = Array.from({ length: weeks }, (_, i) => ({ start: addDays(first, i * 7), end: addDays(first, i * 7 + 6), inflow: 0, outflow: 0, net: 0, cumulative: 0 }));
  const idx = (d: ISODate) => {
    const i = Math.floor(diffDays(first, d) / 7);
    return i < 0 ? 0 : i;
  };
  for (const x of inflows) {
    const i = idx(x.dueDate);
    if (i < weeks) res[i].inflow += x.amount;
  }
  for (const x of outflows) {
    const i = idx(x.dueDate);
    if (i < weeks) res[i].outflow += x.amount;
  }
  let cum = opening;
  for (const w of res) {
    w.net = w.inflow - w.outflow;
    cum += w.net;
    w.cumulative = cum;
  }
  return res;
}
