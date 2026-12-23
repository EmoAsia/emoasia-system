import type { Product, ProductPrice } from "./catalog";
import type { ISODate } from "./types";

/** Cabin đôi: 1 giá cabin cho 2 khách */
export const CABIN_PAX = 2;

const PER_CABIN = /cabin/i;
/** Ghi chú cho thấy không phải giá cabin đôi bình thường: theo khách, cabin 1 / 3+ khách, giường phụ, phụ thu, trẻ em */
const NOT_DOUBLE = /(\/|per|theo)\s*(khách|người|person|pax)|(^|[^\d])(1|3|4|5|6)\s*(khách|pax)|single|giường phụ|extra|phụ thu|trẻ|child/i;

/**
 * Du thuyền tính theo khách (giá × số khách) nhưng mọi dòng giá còn hạn đều ghi rõ là giá CABIN → đoàn 2 khách bị tính vốn gấp đôi.
 * Gặp ở hợp đồng nhập từ Drive (12/2026). Chỉ nhận khi chắc chắn: một dòng thiếu ghi chú hoặc ghi khác là bỏ qua, để người xem.
 */
export function cabinPricedPerPax(p: Product, prices: ProductPrice[], today: ISODate): boolean {
  if (p.category !== "CRUISE" || p.unit !== "PAX" || !p.active || p.perPax) return false;
  const live = prices.filter((x) => !x.supplierId && x.validTo >= today);
  return live.length > 0 && live.every((x) => PER_CABIN.test(x.note ?? "") && !NOT_DOUBLE.test((x.note ?? "").normalize("NFC")));
}
