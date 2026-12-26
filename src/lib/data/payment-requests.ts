import { cache } from "react";
import type { PaymentRequest, PaymentRequestLine } from "@/lib/domain/payment-request";
import type { Booking } from "@/lib/domain/types";
import { fromRow, insertRow } from "./rows";
import { sql, type Query } from "./sql";
import { notifyFinance, sendNotice } from "./trip-notify";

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


/** Khoản trong đề nghị không nên chi nữa: dịch vụ đã huỷ / đang Cần huỷ, tạm ứng guide cho booking đã huỷ */
export async function deadRequestLines(q: Query, requestIds: string[]): Promise<{ requestId: string; text: string }[]> {
  const rows = await q<{ request_id: string; booking_no: string; description: string | null }>(
    `SELECT DISTINCT l.request_id, b.booking_no, s.description
       FROM app.payment_request_line l JOIN app.booking b ON b.id = l.booking_id LEFT JOIN app.ops_service s ON s.id = l.ops_service_id
      WHERE l.request_id = ANY($1::uuid[]) AND (s.status = 'CANCELLED' OR s.pending_action = 'CANCEL' OR (l.ops_service_id IS NULL AND b.status = 'CANCELLED'))`,
    [requestIds],
  );
  return rows.map((r) => ({ requestId: r.request_id, text: r.description ? `“${r.description}” (${r.booking_no}) đã huỷ` : `Booking ${r.booking_no} đã huỷ` }));
}

/**
 * Dịch vụ (hoặc cả booking) vừa huỷ → không chi tiền cho khoản đó nữa: đề nghị còn Chờ lập lệnh thì gỡ khoản đó ra (hết khoản → Từ chối, kèm lý do);
 * lệnh đã lập trên ngân hàng thì app không gỡ được → báo Kế toán dừng. Người đề nghị được báo ở cả hai trường hợp.
 * Gọi trong transaction, sau khi đã khoá dòng dịch vụ (cùng thứ tự khoá với markPaid).
 */
export async function dropFromRequests(q: Query, b: Booking, actor: { id: string }, serviceIds: string[], why: string, wholeBooking = false): Promise<void> {
  if (!serviceIds.length && !wholeBooking) return;
  const rows = await q<{ id: string; status: string; name: string | null; by: string | null; line: string; amount: number }>(
    `SELECT r.id, r.status, r.supplier_name AS name, r.requested_by_id AS by, l.id AS line, l.amount
       FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id
      WHERE r.status IN ('PENDING', 'ORDERED') AND l.booking_id = $1 AND (l.ops_service_id = ANY($2::uuid[]) OR ($3 AND l.ops_service_id IS NULL))
      ORDER BY r.id FOR UPDATE OF r`,
    [b.id, serviceIds, wholeBooking],
  );
  for (const id of new Set(rows.map((r) => r.id))) {
    const mine = rows.filter((r) => r.id === id);
    const { status, name, by } = mine[0];
    const sum = mine.reduce((t, r) => t + Number(r.amount), 0);
    const what = `${name ?? "NCC"} ${Math.round(sum).toLocaleString("vi-VN")}đ (${b.bookingNo})`;
    if (status === "ORDERED") {
      const text = `${why}, nhưng đã lập lệnh chi ${what} — dừng lệnh trên ngân hàng rồi Từ chối đề nghị, hoặc làm việc với NCC nếu tiền đã đi`;
      await notifyFinance(q, b, actor, text);
      if (by) await sendNotice(q, b, actor.id, [by], text, "BOOKING_CHANGED");
      continue;
    }
    const [{ n }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM app.payment_request_line WHERE request_id = $1 AND id <> ALL($2::uuid[])", [id, mine.map((r) => r.line)]);
    if (Number(n)) {
      await q("DELETE FROM app.payment_request_line WHERE id = ANY($1::uuid[])", [mine.map((r) => r.line)]);
      await q("UPDATE app.payment_request SET amount = amount - $2 WHERE id = $1", [id, sum]);
    } else await q("UPDATE app.payment_request SET status = 'REJECTED', reject_reason = $2, rejected_by_id = $3, rejected_at = now() WHERE id = $1", [id, why, actor.id]);
    if (by) await sendNotice(q, b, actor.id, [by], `${why} → rút khỏi đề nghị thanh toán ${what}`, "BOOKING_CHANGED");
  }
}
