import "server-only";
import { isPeriodLocked, isSettled, monthOf } from "../domain/accounting";
import type { Booking, ISODate } from "../domain/types";
import { settlementEnabled } from "../features";
import type { DB } from "./seed";

/**
 * Khoá do kế toán (chỉ khi bật features.settlement):
 * - booking đã quyết toán → không sửa giá / thanh toán / chi phí / sổ guide
 * - tháng đã khoá sổ → không thêm / xoá thu chi có ngày trong tháng đó
 */
export function financeLockError(d: DB, b: Pick<Booking, "settlementStatus"> | undefined, ...dates: (ISODate | undefined)[]): string | null {
  if (!settlementEnabled(d.settings)) return null;
  if (b && isSettled(b)) return "Booking đã quyết toán — kế toán cần \"Mở lại quyết toán\" trước khi sửa";
  return periodLockError(d, ...dates);
}

export function periodLockError(d: DB, ...dates: (ISODate | undefined)[]): string | null {
  if (!settlementEnabled(d.settings)) return null;
  for (const x of dates) if (isPeriodLocked(d.finPeriods, x)) return `Tháng ${monthOf(x!).split("-").reverse().join("/")} đã khoá sổ`;
  return null;
}
