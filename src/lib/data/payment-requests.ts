import { cache } from "react";
import type { PaymentRequest, PaymentRequestLine } from "@/lib/domain/payment-request";
import type { Booking } from "@/lib/domain/types";
import { fromRow, insertRow } from "./rows";
import { sql, type Query } from "./sql";
import { notifyFinance } from "./trip-notify";

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;

/** Đề nghị thanh toán + dòng (cache theo request) */
export const payRequestsData = cache(async (): Promise<{ requests: PaymentRequest[]; lines: PaymentRequestLine[] }> => {
  const s = await sql();
  const [requests, lines] = await Promise.all([
    s.query(`SELECT *, ${["requested_at", "ordered_at", "paid_at", "rejected_at"].map(ts).join(", ")} FROM app.payment_request p ORDER BY p.requested_at`).then((r) =>
      r.map((x) => { const v = fromRow<PaymentRequest>(x); return { ...v, amount: Number(v.amount), attachments: Array.isArray(v.attachments) ? v.attachments : [] }; }),
    ),
    s.query("SELECT * FROM app.payment_request_line").then((r) => r.map((x) => { const v = fromRow<PaymentRequestLine>(x); return { ...v, amount: Number(v.amount) }; })),
  ]);
  return { requests, lines };
});

/** Tạm ứng guide (điều hành không có quyền tài chính) → đề nghị loại ADVANCE */
export async function createGuideAdvanceRequest(q: Query, b: Booking, userId: string, v: { resourceId: string; amount: number; note?: string; guideName: string }) {
  const rid = await insertRow(q, "payment_request", { resourceId: v.resourceId, supplierName: v.guideName, kind: "ADVANCE", amount: Math.round(v.amount), note: v.note, requestedById: userId, dueDate: b.startDate });
  await insertRow(q, "payment_request_line", { requestId: rid, bookingId: b.id, amount: Math.round(v.amount) });
  await notifyFinance(q, b, { id: userId }, `Đề nghị tạm ứng guide ${v.guideName} ${`${Math.round(v.amount).toLocaleString("vi-VN")}đ`} (${b.bookingNo}) — chờ lập lệnh`);
  return rid;
}

