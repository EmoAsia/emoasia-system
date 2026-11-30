import { addDays, diffDays } from "./dates";
import { serviceAmount } from "./finance";
import { scheduleStatus, type PaymentDue } from "./schedule";
import type { Booking, ISODate, OpsService, SupplierPayment } from "./types";

/**
 * Báo cáo tài chính cho quản lý:
 * - Công nợ phải thu theo tuổi nợ (theo hạn của từng đợt thu; booking chưa có lịch → hạn = ngày khởi hành)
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
  daysOverdue: number;
  bucket: AgingBucket;
}

export function receivables(
  b: Pick<Booking, "id" | "status" | "startDate">,
  price: number,
  paid: number,
  dues: PaymentDue[],
  today: ISODate,
): Receivable[] {
  if (b.status === "CANCELLED" || price - paid <= 0.5) return [];
  const own = dues.filter((d) => d.bookingId === b.id);
  const planned = own.reduce((t, d) => t + d.amount, 0);
  // Giá thay đổi sau khi lập lịch: phần chưa có trong lịch tính hạn = ngày khởi hành
  const all: PaymentDue[] = planned < price - 0.5 ? [...own, { id: "rest", bookingId: b.id, label: own.length ? "Chưa lên lịch" : "Toàn bộ", dueDate: b.startDate, amount: price - planned }] : own;
  return scheduleStatus(all, paid, today)
    .filter((d) => d.remaining > 0.5)
    .map((d) => {
      const daysOverdue = Math.max(0, diffDays(d.dueDate, today));
      return { bookingId: b.id, label: d.label, dueDate: d.dueDate, amount: d.remaining, daysOverdue, bucket: agingBucket(daysOverdue) };
    });
}

export interface Payable {
  serviceId: string;
  bookingId: string;
  supplier: string;
  description: string;
  dueDate: ISODate;
  amount: number;
}

/** Phần chưa trả nhà cung cấp của các dịch vụ không huỷ; hạn = ngày dịch vụ (hoặc ngày khởi hành) */
export function payables(services: OpsService[], supplierPayments: SupplierPayment[], startDate: Map<string, ISODate>): Payable[] {
  const paid = new Map<string, number>();
  for (const p of supplierPayments) paid.set(p.opsServiceId, (paid.get(p.opsServiceId) ?? 0) + p.amount);
  return services
    .filter((s) => s.status !== "CANCELLED")
    .map((s) => ({
      serviceId: s.id,
      bookingId: s.bookingId,
      supplier: s.supplierName || "Chưa rõ NCC",
      description: s.description,
      dueDate: s.date ?? startDate.get(s.bookingId) ?? "9999-12-31",
      amount: serviceAmount(s) - (paid.get(s.id) ?? 0),
    }))
    .filter((p) => p.amount > 0.5);
}

export interface CashWeek {
  start: ISODate;
  end: ISODate;
  inflow: number;
  outflow: number;
  net: number;
  cumulative: number;
}

/** Dòng tiền dự kiến N tuần tới (tuần bắt đầu thứ Hai). Khoản quá hạn dồn vào tuần đầu. */
export function cashflowWeeks(inflows: { dueDate: ISODate; amount: number }[], outflows: { dueDate: ISODate; amount: number }[], today: ISODate, weeks = 8): CashWeek[] {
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
  let cum = 0;
  for (const w of res) {
    w.net = w.inflow - w.outflow;
    cum += w.net;
    w.cumulative = cum;
  }
  return res;
}
