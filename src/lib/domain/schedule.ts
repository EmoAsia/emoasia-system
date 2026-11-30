import { diffDays } from "./dates";
import type { ISODate } from "./types";

/** Lịch thanh toán dự kiến: so với tiền thực thu (phân bổ lần lượt theo hạn) */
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
      if (remaining <= 0.5) state = "PAID";
      else if (days < 0) state = "OVERDUE";
      else if (days <= soonDays) state = covered > 0 ? "PARTIAL" : "DUE_SOON";
      else state = covered > 0 ? "PARTIAL" : "UPCOMING";
      return { ...d, covered, remaining, state };
    });
}

/** Gợi ý lịch mặc định: cọc X% land + 100% vé MB (3 ngày sau chốt), còn lại vào ngày đến */
export function suggestSchedule(
  b: { landTourVN: number; landTourIntl: number; airfare: number; closedAt: ISODate; startDate: ISODate },
  depositPercent: number,
  addDays: (d: ISODate, n: number) => ISODate,
): { label: string; dueDate: ISODate; amount: number }[] {
  const land = (b.landTourVN || 0) + (b.landTourIntl || 0);
  const total = land + (b.airfare || 0);
  const deposit = Math.round((land * depositPercent) / 100 / 1000) * 1000 + (b.airfare || 0);
  const depositDue = addDays(b.closedAt, 3) < b.startDate ? addDays(b.closedAt, 3) : b.startDate;
  const rows = [{ label: "Cọc", dueDate: depositDue, amount: Math.min(deposit, total) }];
  if (total - deposit > 0) rows.push({ label: "Còn lại", dueDate: b.startDate, amount: total - deposit });
  return rows.filter((r) => r.amount > 0);
}
