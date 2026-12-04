import { fmtDate } from "./domain/dates";
import type { InstallmentStatus } from "./domain/invoice";
import { DUE_STATE_LABEL, type DueState } from "./domain/schedule";

export const DUE_TONE: Record<DueState, "green" | "amber" | "red" | "blue" | "gray"> = { PAID: "green", PARTIAL: "amber", OVERDUE: "red", DUE_SOON: "amber", UPCOMING: "gray" };

/** Nhãn trạng thái 1 đợt thanh toán (nội bộ) */
export function installmentBadge(x: Pick<InstallmentStatus, "state" | "paidOn" | "covered">, f: (n: number) => string): string {
  if (x.state === "PAID") return x.paidOn ? `Đã trả ${fmtDate(x.paidOn)}` : "Đã trả";
  if (x.covered > 0) return `${x.state === "OVERDUE" ? "Quá hạn · " : ""}Đã trả ${f(x.covered)}`;
  return DUE_STATE_LABEL[x.state];
}
