import type { ID, ISODate } from "./types";

/** D26 — Đề nghị thanh toán: NCC (cọc / trả đủ), tạm ứng guide, chi bù guide sau quyết toán, hoàn tiền khách */
export const PAY_REQ_STATUSES = ["PENDING", "ORDERED", "PAID", "REJECTED"] as const;
export type PayReqStatus = (typeof PAY_REQ_STATUSES)[number];
export const PAY_REQ_STATUS_LABEL: Record<PayReqStatus, string> = { PENDING: "Chờ lập lệnh", ORDERED: "Chờ NH duyệt", PAID: "Đã chi", REJECTED: "Từ chối" };
export const PAY_REQ_KINDS = ["DEPOSIT", "FULL", "ADVANCE", "SETTLE", "REFUND"] as const;
export type PayReqKind = (typeof PAY_REQ_KINDS)[number];
export const PAY_REQ_KIND_LABEL: Record<PayReqKind, string> = { DEPOSIT: "Cọc", FULL: "Trả đủ", ADVANCE: "Tạm ứng guide", SETTLE: "Chi bù guide", REFUND: "Hoàn tiền khách" };

export interface PaymentRequest {
  id: ID;
  supplierId?: ID;
  supplierName?: string;
  /** Tạm ứng guide */
  resourceId?: ID;
  kind: PayReqKind;
  amount: number;
  currency: "VND" | "USD";
  /** Hoàn tiền khách bằng USD */
  originalAmount?: number;
  fxRate?: number;
  invoiceId?: ID;
  /** Nơi nhận tiền của khách / guide (không có hồ sơ ngân hàng) */
  payeeInfo?: string;
  dueDate?: ISODate;
  status: PayReqStatus;
  note?: string;
  /** Link chứng từ (hoá đơn, xác nhận NCC…) */
  attachments: string[];
  requestedById?: ID;
  requestedAt: string;
  orderedById?: ID;
  orderedAt?: string;
  paidById?: ID;
  paidAt?: string;
  paidDate?: ISODate;
  paidAccountId?: ID;
  rejectReason?: string;
  rejectedById?: ID;
  rejectedAt?: string;
}

export interface PaymentRequestLine {
  id: ID;
  requestId: ID;
  bookingId: ID;
  opsServiceId?: ID;
  amount: number;
}

/** Đề nghị còn đang chạy (chưa chi, chưa từ chối) */
export const isOpenRequest = (r: Pick<PaymentRequest, "status">) => r.status === "PENDING" || r.status === "ORDERED";

/** Số tiền đang đề nghị (chưa chi) cho từng dịch vụ */
export function requestedByService(reqs: PaymentRequest[], lines: PaymentRequestLine[]): Map<ID, number> {
  const open = new Set(reqs.filter(isOpenRequest).map((r) => r.id));
  const m = new Map<ID, number>();
  for (const l of lines) if (l.opsServiceId && open.has(l.requestId)) m.set(l.opsServiceId, (m.get(l.opsServiceId) ?? 0) + l.amount);
  return m;
}

/** Tình trạng thanh toán mới nhất của 1 dịch vụ (đề nghị gần nhất có dòng của dịch vụ) */
export function serviceRequestState(serviceId: ID, reqs: PaymentRequest[], lines: PaymentRequestLine[]): { status: PayReqStatus; amount: number; reason?: string } | undefined {
  const byId = new Map(reqs.map((r) => [r.id, r]));
  const mine = lines.filter((l) => l.opsServiceId === serviceId).map((l) => ({ l, r: byId.get(l.requestId)! })).filter((x) => x.r);
  if (!mine.length) return undefined;
  const open = mine.filter((x) => isOpenRequest(x.r));
  const pick = (open.length ? open : mine).sort((a, b) => b.r.requestedAt.localeCompare(a.r.requestedAt))[0];
  return { status: pick.r.status, amount: (open.length ? open : [pick]).reduce((t, x) => t + x.l.amount, 0), reason: pick.r.rejectReason };
}

/** Kiểm tra 1 đề nghị NCC: cùng 1 NCC, không đề nghị quá số còn phải trả (trừ phần đang đề nghị) */
export function payRequestError(items: { serviceId: ID; amount: number; supplierKey?: string; due: number; requested: number; label: string }[]): string | undefined {
  if (!items.length) return "Chọn ít nhất 1 khoản";
  if (new Set(items.map((i) => i.supplierKey ?? "")).size > 1) return "Một đề nghị chỉ gồm dịch vụ của 1 nhà cung cấp";
  for (const i of items) {
    if (!(i.amount > 0)) return `Nhập số tiền cho “${i.label}”`;
    const left = i.due - i.requested;
    if (i.amount > left + 0.5) return `“${i.label}” chỉ còn ${Math.max(0, Math.round(left)).toLocaleString("vi-VN")}đ chưa đề nghị`;
  }
  return undefined;
}
