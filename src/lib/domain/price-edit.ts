import { canEditSupplierRates, canManageCatalog } from "../rbac";
import { SEASON_LABEL, dearer, isAutoPriced, type Product, type ProductPrice } from "./catalog";
import { addDays, fmtDate } from "./dates";
import type { ISODate, User } from "./types";

/** Quy tắc chung khi ghi giá danh mục: ai được sửa, số nào chắc là gõ nhầm, sửa giá của năm nào */

/**
 * Quyền sửa giá của một dịch vụ (D22 §9): giá chuẩn của dịch vụ chung → Quản lý / Quản trị;
 * giá NCC (dòng có NCC, hoặc dịch vụ thuộc 1 NCC như hạng phòng) → thêm Ops Manager. Giá xe tự sinh: không ai sửa tay (lần tính lại sau là mất).
 */
export function priceEditError(user: User, product: Pick<Product, "supplierId" | "transportRouteId" | "transportFee"> | undefined, supplierId: string | null | undefined): string | null {
  if (!product) return "Không tìm thấy dịch vụ";
  const own = supplierId || product.supplierId;
  if (!canManageCatalog(user) && !(own && canEditSupplierRates(user))) return own ? "Chỉ Ops Manager / Quản lý được sửa giá NCC" : "Chỉ Quản lý hoặc Admin được sửa giá chuẩn";
  if (!isAutoPriced(product)) return null;
  return supplierId ? "Giá nhà xe tính từ biểu giá, sửa ở tab Biểu giá xe của nhà xe" : "Giá xe tính từ định mức, sửa ở Dịch vụ & giá › Xe";
}

/** Giá VND dưới 1.000đ chắc chắn là gõ thiếu số 0 (0 = miễn phí thì được) */
export const lowPrice = (cost: number, currency: string | undefined = "VND"): string | undefined =>
  currency !== "USD" && cost > 0 && cost < 1000 ? `Giá ${cost.toLocaleString("vi-VN")}đ quá nhỏ. Gõ ${cost.toLocaleString("vi-VN")}.000 hoặc ${cost}k nếu là nghìn đồng` : undefined;

/** Giá Thường, mọi số khách — dòng mà bảng danh sách hiện và sửa */
const isMain = (x: ProductPrice, sid?: string) =>
  (x.supplierId ?? undefined) === sid && x.season === "NORMAL" && x.minPax == null && x.maxPax == null && x.dayType !== "WEEKEND" && ["ALL", "ADULT"].includes(x.paxType ?? "ALL");
const yearOf = (d: ISODate) => Number(d.slice(0, 4));
/** Phần của năm còn dùng để báo giá: năm nay tính từ hôm nay */
export const yearWindow = (year: number, today: ISODate): [ISODate, ISODate] => [year === yearOf(today) ? today : `${year}-01-01`, `${year}-12-31`];
/** Năm mở sẵn ở bảng giá: từ tháng 10 khách đa số hỏi tour năm sau và NCC gửi giá mới */
export const defaultPriceYear = (today: ISODate) => yearOf(today) + (Number(today.slice(5, 7)) >= 10 ? 1 : 0);
export const pickPriceYear = (raw: string | undefined, today: ISODate): number => { const y = yearOf(today), n = Number(raw); return Number.isInteger(n) && n >= y && n <= y + 2 ? n : defaultPriceYear(today); };

/** Dòng giá Thường của năm: dòng phủ ngày đầu kỳ, không có thì dòng bắt đầu sớm nhất trong năm */
export function yearPrice(prices: ProductPrice[], year: number, today: ISODate, supplierId?: string): ProductPrice | undefined {
  const [from, to] = yearWindow(year, today);
  const all = (x: ProductPrice) => Number(x.dayType === "ALL");
  return prices.filter((x) => isMain(x, supplierId) && x.validFrom <= to && x.validTo >= from)
    .sort((a, b) => Number(a.validFrom > from) - Number(b.validFrom > from)
      || (a.validFrom > from ? a.validFrom.localeCompare(b.validFrom) : 0) || all(b) - all(a) || b.validFrom.localeCompare(a.validFrom) || dearer(a, b))[0];
}

/** Giá khác trong năm mà bảng một ô không hiện hết: cao điểm, Tết, cuối tuần, kỳ sau */
export function otherPrices(prices: ProductPrice[], year: number, today: ISODate, main: ProductPrice | undefined, supplierId?: string): { label: string; cost: number; currency?: "VND" | "USD" }[] {
  const [from, to] = yearWindow(year, today);
  return prices.filter((x) => x !== main && (x.supplierId ?? undefined) === supplierId && x.minPax == null && x.maxPax == null && ["ALL", "ADULT"].includes(x.paxType ?? "ALL") && x.validFrom <= to && x.validTo >= from)
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom) || dearer(a, b))
    .map((x) => ({ label: `${x.season !== "NORMAL" ? SEASON_LABEL[x.season] : x.dayType === "WEEKEND" ? "Cuối tuần" : "Thường"} ${dayMonth(x.validFrom)}–${dayMonth(x.validTo)}`, cost: x.cost, currency: x.currency }));
}
const dayMonth = (d: ISODate) => fmtDate(d).slice(0, 5);

export interface YearPricePlan {
  /** Sửa thẳng dòng này */
  update?: ProductPrice;
  /** Dòng cũ bắt đầu từ năm trước → kết thúc ở ngày này, phần từ năm đang sửa thành dòng mới */
  cut?: { row: ProductPrice; to: ISODate };
  /** Dòng mới (khi `cut` thì chép các thông tin khác của dòng cũ) */
  insert?: { validFrom: ISODate; validTo: ISODate };
  /** Khoảng ngày giá mới có hiệu lực */
  from: ISODate;
  to: ISODate;
}

/**
 * Gõ giá ở bảng năm `year` thì ghi vào đâu. Sửa năm sau không được đụng giá năm nay: dòng kéo từ năm trước sang thì tách ra từ 01/01.
 * Chưa có dòng: tạo tới hết năm (năm nay: tới hết năm sau, để tour năm sau có giá ngay), không đè lên dòng đã có.
 */
export function planYearPrice(prices: ProductPrice[], year: number, today: ISODate, supplierId?: string): YearPricePlan {
  const row = yearPrice(prices, year, today, supplierId), first = `${year}-01-01`, now = yearOf(today);
  if (row && (year <= now || row.validFrom >= first)) return { update: row, from: row.validFrom, to: row.validTo };
  if (row) return { cut: { row, to: addDays(first, -1) }, insert: { validFrom: first, validTo: row.validTo }, from: first, to: row.validTo };
  const mine = prices.filter((x) => isMain(x, supplierId)), [start] = yearWindow(year, today);
  const before = mine.filter((x) => x.validTo < start).map((x) => x.validTo).sort().at(-1);
  // Chưa từng có giá: dùng ngay từ hôm nay
  const from = !mine.length && first > today ? today : before && before >= first ? addDays(before, 1) : first;
  const next = mine.filter((x) => x.validFrom > start).map((x) => x.validFrom).sort()[0];
  const end = `${year <= now ? year + 1 : year}-12-31`;
  const to = next && next <= end ? addDays(next, -1) : end;
  return { insert: { validFrom: from, validTo: to }, from, to };
}
