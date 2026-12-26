import "server-only";
import { stateAfter, stateHeld } from "../domain/request-list";
import { todayISO } from "../domain/dates";
import type { Installment } from "../domain/invoice";
import type { Booking, ID, ISODate } from "../domain/types";
import { lockRequest, saveState } from "./request-state";
import { fromRow, insertRow, updateRow } from "./rows";
import type { Query } from "./sql";
import { notifyOps } from "./trip-notify";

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

/** Gia hạn: đợt cọc trên invoice nháp đang theo hạn giữ cũ thì dời theo (invoice đã gửi khách giữ nguyên) */
export async function moveHoldDue(q: Query, bookingId: ID, from: ISODate, to: ISODate) {
  const rows = await q<{ id: string; installments: Installment[] }>("SELECT id, installments FROM app.customer_invoice WHERE booking_id = $1 AND status = 'DRAFT' FOR UPDATE", [bookingId]);
  for (const r of rows) {
    const old = (x: Installment) => x.part === "DEPOSIT" && x.dueDate === from;
    if (r.installments.some(old)) await updateRow(q, "customer_invoice", r.id, { installments: JSON.stringify(r.installments.map((x) => (old(x) ? { ...x, dueDate: to } : x))) });
  }
}
