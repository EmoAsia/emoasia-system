import { cache } from "react";
import type { PaymentRequest, PaymentRequestLine } from "@/lib/domain/payment-request";
import type { Booking } from "@/lib/domain/types";
import { assertRefundable } from "./pay-guard";
import { fromRow, insertRow } from "./rows";
import { sql, type Query } from "./sql";
import { notifyFinance } from "./trip-notify";

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;

/** Đề nghị thanh toán + dòng (cache theo request) */
export const payRequestsData = cache(async (): Promise<{ requests: PaymentRequest[]; lines: PaymentRequestLine[] }> => {
  const s = await sql();
  const [requests, lines] = await Promise.all([
    s.query(`SELECT *, ${["requested_at", "ordered_at", "paid_at", "rejected_at"].map(ts).join(", ")} FROM app.payment_request p ORDER BY p.requested_at`).then((r) =>
      r.map((x) => { const v = fromRow<PaymentRequest>(x); return { ...v, amount: Number(v.amount), originalAmount: v.originalAmount === undefined ? undefined : Number(v.originalAmount), fxRate: v.fxRate === undefined ? undefined : Number(v.fxRate), attachments: Array.isArray(v.attachments) ? v.attachments : [] }; }),
    ),
    s.query("SELECT * FROM app.payment_request_line").then((r) => r.map((x) => { const v = fromRow<PaymentRequestLine>(x); return { ...v, amount: Number(v.amount) }; })),
  ]);
  return { requests, lines };
});

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Tạm ứng guide / chi bù sau quyết toán (điều hành không có quyền tài chính) → đề nghị gửi Kế toán */
export async function createGuideRequest(q: Query, b: Booking, userId: string, v: { kind: "ADVANCE" | "SETTLE"; resourceId: string; amount: number; note?: string; payeeInfo?: string; guideName: string }) {
  const amount = Math.round(v.amount);
  const rid = await insertRow(q, "payment_request", { resourceId: v.resourceId, supplierName: v.guideName, kind: v.kind, amount, note: v.note, payeeInfo: v.payeeInfo, requestedById: userId, dueDate: v.kind === "ADVANCE" ? b.startDate : undefined });
  await insertRow(q, "payment_request_line", { requestId: rid, bookingId: b.id, amount });
  await notifyFinance(q, b, { id: userId }, `${v.kind === "ADVANCE" ? "Đề nghị tạm ứng guide" : "Đề nghị chi bù guide"} ${v.guideName} ${vnd(amount)} (${b.bookingNo}) — chờ lập lệnh`);
  return rid;
}

/** Hoàn tiền khách (sales không có quyền tài chính) → đề nghị gửi Kế toán; không vượt số khách đã trả */
export async function createRefundRequest(q: Query, b: Booking, user: { id: string; name: string }, v: { amount: number; currency: "VND" | "USD"; originalAmount?: number; fxRate?: number; invoiceId?: string; payeeInfo: string; note: string }) {
  await assertRefundable(q, b.id, v);
  const rid = await insertRow(q, "payment_request", { supplierName: b.customerName, kind: "REFUND", amount: v.amount, currency: v.currency, originalAmount: v.originalAmount, fxRate: v.fxRate, invoiceId: v.invoiceId, payeeInfo: v.payeeInfo, note: v.note, requestedById: user.id });
  await insertRow(q, "payment_request_line", { requestId: rid, bookingId: b.id, amount: v.amount });
  await notifyFinance(q, b, user, `${user.name} đề nghị hoàn tiền khách ${v.currency === "USD" ? `${v.originalAmount?.toLocaleString("en-US")} USD` : vnd(v.amount)} (${b.bookingNo}) — chờ lập lệnh`);
  return rid;
}
