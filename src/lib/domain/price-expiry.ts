import type { Product, ProductPrice } from "./catalog";
import { dearer, isAutoPriced } from "./catalog";
import { addDays } from "./dates";
import type { ISODate } from "./types";

/** Báo trước khi giá chuẩn hết hạn trong bấy nhiêu ngày (báo giá thường soạn trước ngày đi 1–3 tháng) */
export const PRICE_EXPIRY_DAYS = 60;

type Span = [from: ISODate, to: ISODate];
const isStd = (x: ProductPrice) => !x.supplierId;

const span = (x: Pick<ProductPrice, "validFrom" | "validTo">): Span => [x.validFrom, x.validTo];

/** Phần của `span` không nằm trong `taken` */
function minus(span: Span, taken: Span[]): Span[] {
  let left: Span[] = span[0] <= span[1] ? [span] : [];
  for (const [f, t] of taken) {
    left = left.flatMap(([a, b]): Span[] => (t < a || f > b ? [[a, b]] : [...(a < f ? [[a, addDays(f, -1)] as Span] : []), ...(t < b ? [[addDays(t, 1), b] as Span] : [])]));
  }
  return left;
}

/**
 * Dịch vụ đang bán mà `days` ngày nữa không có giá chuẩn của MÙA NÀO → id dịch vụ + ngày cuối còn giá.
 * Khách sạn hay có giá Thường tháng 5–9 rồi Cao điểm từ tháng 10: hết giá Thường không phải là hết giá.
 * Bỏ qua dịch vụ đã hết giá từ lâu (quá `days` ngày, danh sách vẫn ghi "giá hết hạn") và xe theo tuyến (giá sinh từ định mức).
 */
export function expiringPrices(products: Product[], byProduct: Map<string, ProductPrice[]>, today: ISODate, days = PRICE_EXPIRY_DAYS): Map<string, ISODate> {
  const horizon = addDays(today, days), since = addDays(today, -days);
  const out = new Map<string, ISODate>();
  for (const p of products) {
    if (!p.active || isAutoPriced(p)) continue;
    const own = (byProduct.get(p.id) ?? []).filter(isStd);
    if (own.some((x) => x.validFrom <= horizon && horizon <= x.validTo)) continue;
    // Khoảng trống đầu tiên từ hôm nay: đã nhập trước giá Tết / cao điểm năm sau thì phần trống ở giữa vẫn phải được báo và chép
    const gap = minus([since, horizon], own.map(span)).find(([, t]) => t >= today)!;
    if (gap[0] > since) out.set(p.id, addDays(gap[0], -1));
  }
  return out;
}

const nextYear = (d: ISODate): ISODate => {
  const y = Number(d.slice(0, 4)) + 1;
  return d.slice(5) === "02-29" ? `${y}-02-28` : `${y}${d.slice(4)}`;
};

type Slot = Pick<ProductPrice, "dayType" | "paxType" | "minPax" | "maxPax">;
/** Giá `a` dùng được cho mọi trường hợp (loại ngày, loại khách, cỡ đoàn) của `b` */
const covers = (a: Slot, b: Slot) =>
  (a.dayType === "ALL" || a.dayType === b.dayType) && ((a.paxType ?? "ALL") === "ALL" || a.paxType === b.paxType) && (a.minPax ?? 0) <= (b.minPax ?? 0) && (a.maxPax ?? Infinity) >= (b.maxPax ?? Infinity);

export type NewPrice = Omit<ProductPrice, "id">;

/** Gộp các dòng liền ngày, giống hệt nhau (mùa, loại ngày, cỡ đoàn, giá, ghi chú) thành một, xếp theo ngày */
function joined(rows: NewPrice[]): NewPrice[] {
  const out: NewPrice[] = [];
  const same = (a: NewPrice, b: NewPrice) => JSON.stringify([a.season, a.dayType, a.paxType, a.minPax, a.maxPax, a.cost, a.currency, a.note]) === JSON.stringify([b.season, b.dayType, b.paxType, b.minPax, b.maxPax, b.cost, b.currency, b.note]);
  for (const x of [...rows].sort((a, b) => a.validFrom.localeCompare(b.validFrom))) {
    const prev = out.find((y) => same(y, x) && addDays(y.validTo, 1) === x.validFrom);
    if (prev) prev.validTo = x.validTo;
    else out.push({ ...x });
  }
  return out;
}

/**
 * Giá kỳ sau cho dịch vụ sắp hết giá: chép các dòng của 12 tháng cuối, dời 1 năm, tăng `percent`% — CHỈ ĐIỀN NGÀY CHƯA CÓ GIÁ.
 * - Ngày đã có người nhập giá kỳ sau thì để nguyên (dòng chép được cắt quanh khoảng đó).
 * - Hai dòng cùng mùa chồng nhau: dòng mới hơn thắng, như lúc tính giá.
 * - Kỳ trước không phủ hết năm (hợp đồng bắt đầu giữa năm): khoảng còn hở lấy giá đang áp dụng ở ngày cuối.
 * - Giá Tết không chép: ngày Tết đổi theo năm, dời đúng 1 năm sẽ sai ngày.
 */
export function extendPrices(expiring: Map<string, ISODate>, byProduct: Map<string, ProductPrice[]>, percent: number): { rows: NewPrice[]; tet: number } {
  const rows: NewPrice[] = [];
  let tet = 0;
  for (const [pid, last] of expiring) {
    const own = (byProduct.get(pid) ?? []).filter(isStd);
    const start = addDays(last, 1), end = nextYear(last);
    const next: NewPrice[] = [];
    const add = (x: ProductPrice, spans: Span[]) => {
      const { id: _id, tariffId: _t, contractId: _c, ...rest } = x as ProductPrice & { tariffId?: string };
      const up = x.cost * (1 + percent / 100);
      const cost = percent === 0 ? x.cost : x.currency === "USD" ? Math.round(up * 100) / 100 : Math.round(up / 1000) * 1000;
      for (const [validFrom, validTo] of spans) next.push({ ...rest, validFrom, validTo, cost: x.cost > 0 && cost === 0 ? x.cost : cost });
    };
    const src = own.filter((x) => x.validFrom <= last && x.validTo > addDays(last, -365));
    for (const x of src.sort((a, b) => b.validFrom.localeCompare(a.validFrom) || dearer(a, b))) {
      if (x.season === "TET") { tet++; continue; }
      const from = nextYear(x.validFrom);
      const taken = [...own.filter((y) => covers(y, x)), ...next.filter((y) => y.season === x.season && covers(y, x) && covers(x, y))];
      add(x, minus([from > last ? from : start, nextYear(x.validTo)], taken.map(span)));
    }
    for (const x of src.filter((y) => y.season !== "TET" && y.validTo === last)) {
      add(x, minus([start, end], [...own, ...next].filter((y) => covers(y, x)).map(span)));
    }
    rows.push(...joined(next));
  }
  return { rows, tet };
}
