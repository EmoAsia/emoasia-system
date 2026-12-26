import "server-only";
import { stateAfter, stateHeld } from "../domain/request-list";
import { fmtDate, todayISO } from "../domain/dates";
import type { Installment } from "../domain/invoice";
import type { Booking, ID, ISODate } from "../domain/types";
import { lockRequest, saveState } from "./request-state";
import { fromRow, insertRow, updateRow } from "./rows";
import type { Query } from "./sql";
import { notifyOps, notifySales } from "./trip-notify";

/**
 * Hết giữ chỗ: booking thành booking chốt (doanh số tính theo `date`), request gốc thành Đã chốt. Hai đường vào: bấm Chốt, hoặc tiền khách
 * vừa được xác nhận (gọi từ `recordTxn` và bước Kế toán xác nhận nên mọi cách ghi tiền đều đúng). Trả false khi booking không giữ chỗ.
 */
export async function closeHold(q: Query, bookingId: ID, v: { userId?: ID; date: ISODate; paid?: boolean }): Promise<boolean> {
  const today = todayISO();
  const date = v.date > today ? today : v.date;
  const [before] = await q<{ hold_until: ISODate }>("SELECT hold_until FROM app.booking WHERE id = $1 AND hold_until IS NOT NULL AND status <> 'CANCELLED' FOR UPDATE", [bookingId]);
  if (!before) return false;
  const [row] = await q("UPDATE app.booking SET hold_until = NULL, closed_at = $2 WHERE id = $1 RETURNING *", [bookingId, date]);
  const b = fromRow<Booking>(row);
  if (b.requestId) {
    const r = await lockRequest(q, b.requestId);
    if (r && r.state.status !== "WON") await saveState(q, b.requestId, r.state, stateAfter(r.state, "WON", {}, today), "status", { userId: v.userId }, { via: "hold" });
  }
  await insertRow(q, "audit_log", { userId: v.userId, entity: "booking", entityId: bookingId, action: "hold_close", detail: { holdUntil: before.hold_until, closedAt: date, paid: v.paid || undefined } });
  await notifyOps(q, b, v.userId ? { id: v.userId } : undefined, `${v.paid ? "Khách đã trả tiền" : "Sales đã chốt"}: booking hết giữ chỗ, giữ lại các dịch vụ đã đặt`);
  return true;
}

/** Request gốc theo hạn giữ (tạo booking giữ chỗ, gia hạn, huỷ, khôi phục, nối request). `from` = hạn cũ: hẹn đang đúng hạn cũ thì dời theo */
export async function holdRequest(q: Query, requestId: ID, until: ISODate, userId?: ID, from?: ISODate) {
  const r = await lockRequest(q, requestId);
  if (!r) return;
  const after = stateHeld({ ...r.state, nextFollowUpAt: r.state.nextFollowUpAt === from ? null : r.state.nextFollowUpAt }, until, todayISO());
  await saveState(q, requestId, r.state, after, after.status === r.state.status ? "reschedule" : "status", { userId }, { via: "hold" });
}

/** Đổi hạn giữ (booking đã khoá): hẹn của request và đợt cọc trên invoice nháp đang theo hạn cũ thì dời theo; invoice đã gửi khách giữ nguyên */
export async function moveHold(q: Query, b: Pick<Booking, "id" | "requestId">, from: ISODate, to: ISODate, userId?: ID) {
  await q("UPDATE app.booking SET hold_until = $2 WHERE id = $1", [b.id, to]);
  if (b.requestId) await holdRequest(q, b.requestId, to, userId, from);
  const old = (x: Installment) => x.part === "DEPOSIT" && x.dueDate === from;
  for (const r of await q<{ id: string; installments: Installment[] }>("SELECT id, installments FROM app.customer_invoice WHERE booking_id = $1 AND status = 'DRAFT' FOR UPDATE", [b.id]))
    if (r.installments.some(old)) await updateRow(q, "customer_invoice", r.id, { installments: JSON.stringify(r.installments.map((x) => (old(x) ? { ...x, dueDate: to } : x))) });
}

/** Ngày đến dời sớm hơn hạn giữ: hạn giữ không sau ngày đến */
export async function capHold(q: Query, b: Pick<Booking, "id" | "requestId">, start: ISODate) {
  const [x] = await q<{ hold_until: ISODate }>("SELECT hold_until FROM app.booking WHERE id = $1 AND hold_until > $2::date AND status <> 'CANCELLED' FOR UPDATE", [b.id, start]);
  if (x) await moveHold(q, b, x.hold_until, start);
}

/**
 * Khoản tiền làm booking tự chốt vừa bị huỷ (ghi nhầm booking) và không còn khoản nào đã xác nhận → trở lại giữ chỗ, không thì booking chưa ai chốt
 * vẫn nằm trong doanh số. Booking do sales bấm Chốt, đã đến ngày hoặc đã hoàn tất thì giữ nguyên.
 */
export async function reopenHold(q: Query, bookingId: ID, userId?: ID) {
  const [x] = await q<{ hold_until: ISODate }>(
    `SELECT h.detail->>'holdUntil' AS hold_until FROM app.booking b
       JOIN LATERAL (SELECT detail FROM app.audit_log WHERE entity = 'booking' AND entity_id = b.id AND action = 'hold_close' ORDER BY created_at DESC LIMIT 1) h ON h.detail->>'paid' = 'true'
      WHERE b.id = $1 AND b.hold_until IS NULL AND b.status <> 'CANCELLED' AND b.ops_status <> 'COMPLETED' AND b.start_date > $2::date
        AND NOT EXISTS (SELECT 1 FROM app.fin_txn t WHERE t.booking_id = b.id AND t.kind = 'CUSTOMER_IN' AND t.voided_at IS NULL AND NOT t.needs_confirm)
        FOR UPDATE OF b`, [bookingId, todayISO()]);
  if (!x) return;
  const [row] = await q("UPDATE app.booking SET hold_until = $2 WHERE id = $1 RETURNING *", [bookingId, x.hold_until]);
  const b = fromRow<Booking>(row);
  if (b.requestId) await holdRequest(q, b.requestId, x.hold_until, userId);
  await insertRow(q, "audit_log", { userId, entity: "booking", entityId: bookingId, action: "hold_reopen", detail: { holdUntil: x.hold_until } });
  const text = `Khoản tiền khách vừa bị huỷ: booking trở lại giữ chỗ tới ${fmtDate(x.hold_until)}`;
  await notifyOps(q, b, userId ? { id: userId } : undefined, text);
  await notifySales(q, b, userId ? { id: userId } : undefined, text);
}
