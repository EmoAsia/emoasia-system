import { fmtDate } from "./domain/dates";
import { DOC_MODE_LABEL, INVOICE_STATUS_LABEL, type CustomerInvoice, type InstallmentStatus } from "./domain/invoice";
import { DUE_STATE_LABEL, type DueState } from "./domain/schedule";

export const DUE_TONE: Record<DueState, "green" | "amber" | "red" | "blue" | "gray"> = { PAID: "green", PARTIAL: "amber", OVERDUE: "red", DUE_SOON: "amber", UPCOMING: "gray" };

/** Trạng thái invoice; `changed` = nội dung đã sửa sau lần gửi gần nhất (changedSinceSent) → cần gửi lại khách */
export function invoiceBadge(inv: Pick<CustomerInvoice, "status" | "versions">, changed: boolean): { tone: "green" | "amber" | "red" | "gray"; text: string } {
  const last = inv.versions.at(-1);
  if (inv.status !== "SENT") return { tone: inv.status === "VOID" ? "red" : "gray", text: INVOICE_STATUS_LABEL[inv.status] };
  if (last && changed) return { tone: "amber", text: `Đã sửa sau v${last.n}` };
  return { tone: "green", text: last ? `Đã gửi ${DOC_MODE_LABEL[last.mode].toLowerCase()} v${last.n}` : INVOICE_STATUS_LABEL.SENT };
}

/** Nhãn trạng thái 1 đợt thanh toán (nội bộ) */
export function installmentBadge(x: Pick<InstallmentStatus, "state" | "paidOn" | "covered">, f: (n: number) => string): string {
  if (x.state === "PAID") return x.paidOn ? `Đã trả ${fmtDate(x.paidOn)}` : "Đã trả";
  if (x.covered > 0) return `${x.state === "OVERDUE" ? "Quá hạn · " : ""}Đã trả ${f(x.covered)}`;
  return DUE_STATE_LABEL[x.state];
}
