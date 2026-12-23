import type { Product, ProductPrice } from "./catalog";
import { isAutoPriced } from "./catalog";
import { addDays } from "./dates";
import type { ISODate } from "./types";

/** Báo trước khi giá chuẩn hết hạn trong bấy nhiêu ngày (báo giá thường soạn trước ngày đi 1–3 tháng) */
export const PRICE_EXPIRY_DAYS = 60;

const isStd = (x: ProductPrice) => !x.supplierId;
/** Ngày cuối còn giá Thường (không có giá Thường thì mọi mùa) */
const lastDay = (xs: ProductPrice[]): ISODate | undefined => {
  const normal = xs.filter((x) => x.season === "NORMAL");
  return (normal.length ? normal : xs).reduce<ISODate | undefined>((m, x) => (!m || x.validTo > m ? x.validTo : m), undefined);
};

/**
 * Dịch vụ đang bán mà giá chuẩn hết trong `days` ngày tới (hoặc vừa hết trong 1 năm qua) và chưa có giá cho kỳ sau
 * → id dịch vụ + ngày cuối còn giá. Xe theo tuyến không tính: giá sinh tự động từ định mức.
 */
export function expiringPrices(products: Product[], byProduct: Map<string, ProductPrice[]>, today: ISODate, days = PRICE_EXPIRY_DAYS): Map<string, ISODate> {
  const until = addDays(today, days), since = addDays(today, -365);
  const out = new Map<string, ISODate>();
  for (const p of products) {
    if (!p.active || isAutoPriced(p)) continue;
    const last = lastDay((byProduct.get(p.id) ?? []).filter(isStd));
    if (last && last < until && last >= since) out.set(p.id, last);
  }
  return out;
}

const nextYear = (d: ISODate): ISODate => {
  const y = Number(d.slice(0, 4)) + 1;
  return d.slice(5) === "02-29" ? `${y}-02-28` : `${y}${d.slice(4)}`;
};

export type NewPrice = Omit<ProductPrice, "id">;

/**
 * Giá kỳ sau cho các dịch vụ sắp hết giá: chép các dòng của 12 tháng cuối, dời 1 năm, tăng `percent`%.
 * - Dòng dài nhiều năm chỉ áp dụng từ sau ngày hết giá (không đè lên giá đang dùng).
 * - Giá Tết không chép: ngày Tết đổi theo năm, dời đúng 1 năm sẽ sai ngày.
 */
export function extendPrices(expiring: Map<string, ISODate>, byProduct: Map<string, ProductPrice[]>, percent: number): { rows: NewPrice[]; tet: number } {
  const rows: NewPrice[] = [];
  let tet = 0;
  for (const [pid, last] of expiring) {
    const start = rows.length;
    for (const x of (byProduct.get(pid) ?? []).filter((x) => isStd(x) && x.validTo > addDays(last, -365))) {
      if (x.season === "TET") { tet++; continue; }
      const validTo = nextYear(x.validTo);
      const from = nextYear(x.validFrom);
      const validFrom = from > last ? from : addDays(last, 1);
      if (validTo < validFrom) continue;
      const { id: _id, tariffId: _t, contractId: _c, ...rest } = x as ProductPrice & { tariffId?: string };
      const cost = x.currency === "USD" ? Math.round(x.cost * (1 + percent / 100) * 100) / 100 : Math.round((x.cost * (1 + percent / 100)) / 1000) * 1000;
      rows.push({ ...rest, validFrom, validTo, cost: x.cost > 0 && cost === 0 ? x.cost : cost });
    }
    // Giá kỳ trước chưa đủ 12 tháng → kéo giá Thường đầu tiên về ngay sau ngày hết giá, không để hở
    const normal = rows.slice(start).filter((x) => x.season === "NORMAL");
    const first = normal.reduce<ISODate | undefined>((m, x) => (!m || x.validFrom < m ? x.validFrom : m), undefined);
    for (const x of normal) if (x.validFrom === first) x.validFrom = addDays(last, 1);
  }
  return { rows, tet };
}
