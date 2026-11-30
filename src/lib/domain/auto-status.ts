import { diffDays } from "./dates";
import type { Booking, BookingStatus, ISODate } from "./types";

/**
 * Trạng thái booking tự chuyển theo thời gian:
 * - Received (đã cọc) và tour đã kết thúc → Done.
 * Pending (chưa cọc) không tự chuyển — để người phụ trách xử lý (hiện ở trang Hôm nay).
 * Chuyển Pending → Received khi ghi khoản cọc nằm ở action ghi thanh toán.
 */
export function autoBookingStatus(b: Pick<Booking, "status" | "endDate">, today: ISODate): BookingStatus | null {
  if (b.status === "RECEIVED" && diffDays(b.endDate, today) > 0) return "DONE";
  return null;
}
