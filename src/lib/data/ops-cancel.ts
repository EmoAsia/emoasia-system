import "server-only";
import { todayISO } from "../domain/dates";
import type { Booking, OpsService, User } from "../domain/types";
import { moveGuideAssignment } from "./guide-assign";
import { PayError, servicePaid } from "./pay-guard";
import { dropFromRequests } from "./payment-requests";
import { insertRow, updateRow } from "./rows";
import type { Query } from "./sql";
import { notifyFinance, notifySales } from "./trip-notify";

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/**
 * Huỷ 1 dịch vụ với NCC — một cách làm cho mọi đường huỷ (Đã huỷ của dòng Cần huỷ, nhãn tình trạng ở phiếu điều tour):
 * phí huỷ thành dòng Phí huỷ, tiền đã trả chuyển sang dòng đó (không thì Trả NCC đòi trả phí lần nữa), trả nhiều hơn phí = NCC phải hoàn.
 * Gọi trong transaction. Trả về số NCC phải hoàn.
 */
export async function cancelServiceTx(q: Query, b: Booking, user: Pick<User, "id" | "name">, s: OpsService, fee: number): Promise<number> {
  const amount = Math.max(0, Math.round(fee || 0));
  const paid = (await servicePaid(q, [s.id])).get(s.id) ?? 0;
  // Bấm đúp / hai người cùng huỷ: người sau chờ khoá rồi thấy đã huỷ, không ra hai dòng phí
  if ((await q<{ status: string }>("SELECT status FROM app.ops_service WHERE id = $1", [s.id]))[0]?.status === "CANCELLED") throw new PayError(`“${s.description}” vừa được huỷ — tải lại trang`);
  const refund = Math.max(0, Math.round(paid - amount));
  await updateRow(q, "ops_service", s.id, { status: "CANCELLED", pendingAction: null, pendingDetail: null });
  if (amount > 0) {
    const feeId = await insertRow(q, "ops_service", {
      bookingId: b.id, category: "CANCELLATION", supplierId: s.supplierId, resourceId: s.resourceId, supplierName: s.supplierName, date: s.date,
      description: `Phí huỷ — ${s.description}`, status: "BOOKED", unitPrice: amount, quantity: 1,
    });
    await q("UPDATE app.fin_txn SET ops_service_id = $2, updated_at = now() WHERE ops_service_id = $1 AND voided_at IS NULL", [s.id, feeId]);
  }
  await dropFromRequests(q, b, user, [s.id], `Đã huỷ “${s.description}”`);
  // Dòng Guide huỷ → guide rảnh lại những ngày đó
  await moveGuideAssignment(q, { bookingId: b.id, userId: user.id }, s.id, s, { ...s, status: "CANCELLED" });
  await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Huỷ ${s.description}${paid > 0.5 ? ` · đã trả ${vnd(paid)}` : ""}${amount ? ` · phí huỷ ${vnd(amount)}` : ""}${refund ? ` · NCC phải hoàn ${vnd(refund)}` : ""}`, byId: user.id });
  await notifySales(q, b, user, `${user.name} đã huỷ với NCC: ${s.description}${amount ? ` (phí huỷ ${vnd(amount)})` : ""}`);
  if (refund) await notifyFinance(q, b, user, `${s.supplierName ?? "NCC"} phải hoàn ${vnd(refund)} — đã huỷ ${s.description} (${b.bookingNo})`);
  return refund;
}
