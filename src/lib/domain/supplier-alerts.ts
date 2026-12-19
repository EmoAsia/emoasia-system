import type { ISODate } from "./types";
import { agingBuckets, payBank, type AgingBuckets, type SupplierBankAccount } from "./suppliers";

/**
 * Kiểm tra NCC dùng ở Trả NCC / Tài chính / phiếu điều tour (D22 GĐ4).
 * Cảnh báo NCC tổng hợp (mục Cần xử lý ở /suppliers, banner trang Hôm nay) đã gỡ 12/2026 cùng trang Hôm nay.
 */

/** TK trả tiền của NCC chưa xác minh (hoặc chưa có) — dùng cho cảnh báo và chặn mềm khi trả */
export function bankUnverified(banks: Pick<SupplierBankAccount, "isDefault" | "verifiedAt">[]): boolean {
  const b = payBank(banks);
  return !b || !b.verifiedAt;
}

export interface AgingRow extends AgingBuckets { key: string; name: string; supplierId?: string; total: number; overdue: number }

/** Tuổi nợ theo NCC (trang Trả NCC) — nhiều quá hạn lên trước */
export function agingBySupplier(groups: { key: string; name: string; supplierId?: string; items: { due: number; dueDate?: ISODate }[] }[], today: ISODate): AgingRow[] {
  return groups
    .map((g) => {
      const b = agingBuckets(g.items, today);
      const overdue = b.d1_30 + b.d31_60 + b.d60;
      return { key: g.key, name: g.name, supplierId: g.supplierId, ...b, total: overdue + b.notDue, overdue };
    })
    .sort((a, b) => b.d60 - a.d60 || b.overdue - a.overdue || b.total - a.total);
}
