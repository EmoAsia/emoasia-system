import "server-only";
import type { Booking, Lead, User } from "../domain/types";
import { canSeeBooking, canSeeTrip } from "../rbac";
import { getBooking, getRequest } from "./repo";

export interface TripTarget {
  r?: Lead;
  /** Chỉ có khi ghi vào booking */
  b?: Booking;
  /** Người mở được trang này: booking theo quyền booking; request theo request hoặc booking đã chốt của nó */
  canOpen: (u: User) => boolean;
}

/** Nơi ghi chú / tin nhắn gửi lên từ client: tìm request, booking và chặn cặp không cùng chuyến */
export async function tripTarget(t: { requestId?: string; bookingId?: string }): Promise<TripTarget | { error: string }> {
  const b = t.bookingId ? await getBooking(t.bookingId) : undefined;
  const r = t.requestId ? await getRequest(t.requestId) : b?.requestId ? await getRequest(b.requestId) : undefined;
  if ((t.bookingId && !b) || (t.requestId && !r) || (!r && !b)) return { error: "Thiếu đối tượng" };
  if (r && b && r.bookingId !== b.id && b.requestId !== r.id) return { error: "Request và booking không cùng chuyến" };
  const bk = b ?? (r?.bookingId ? await getBooking(r.bookingId) : undefined);
  return { r, b, canOpen: (u) => (b ? u.active && canSeeBooking(u, b) : canSeeTrip(u, r, bk)) };
}
