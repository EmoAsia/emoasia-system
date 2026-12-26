import type { Product, ProductPrice } from "./catalog";
import { dearer, isAutoPriced } from "./catalog";
import { addDays, diffDays } from "./dates";
import { nearTet, sameDayYearsAgo } from "./tet";
import type { ISODate } from "./types";

type Span = [from: ISODate, to: ISODate];

const span = (x: Pick<ProductPrice, "validFrom" | "validTo">): Span => [x.validFrom, x.validTo];

/** Phần của `span` không nằm trong `taken` */
export function minus(span: Span, taken: Span[]): Span[] {
  let left: Span[] = span[0] <= span[1] ? [span] : [];
  for (const [f, t] of taken) {
    left = left.flatMap(([a, b]): Span[] => (t < a || f > b ? [[a, b]] : [...(a < f ? [[a, addDays(f, -1)] as Span] : []), ...(t < b ? [[addDays(t, 1), b] as Span] : [])]));
  }
  return left;
}

const nextYear = (d: ISODate): ISODate => sameDayYearsAgo(d, -1);
/** Khoảng ngày của năm sau: giá Tết dời theo ngày Tết, giá khác cùng ngày dương lịch */
const shiftSpan = (x: ProductPrice): Span => {
  if (x.season === "TET" && nearTet(x.validFrom)) { const from = nextYear(x.validFrom); return [from, addDays(from, diffDays(x.validFrom, x.validTo))]; }
  const plain = (d: ISODate) => (d.slice(5) === "02-29" ? `${Number(d.slice(0, 4)) + 1}-02-28` : `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`);
  return [plain(x.validFrom), plain(x.validTo)];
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
 * Giá 12 tháng sau ngày `last` cho một bảng giá (`own`: giá chuẩn, hoặc giá của một NCC): chép các dòng của 12 tháng cuối, dời 1 năm, tăng `percent`% —
 * CHỈ ĐIỀN NGÀY CHƯA CÓ GIÁ.
 * - Ngày đã có người nhập giá thì để nguyên (dòng chép được cắt quanh khoảng đó).
 * - Hai dòng cùng mùa chồng nhau: dòng mới hơn thắng, như lúc tính giá.
 * - Kỳ trước không phủ hết năm (hợp đồng bắt đầu giữa năm): khoảng còn hở lấy giá đang áp dụng ở ngày cuối.
 */
function extendOne(own: ProductPrice[], last: ISODate, percent: number): NewPrice[] {
  const start = addDays(last, 1), end = addDays(last, 365);
  const next: NewPrice[] = [];
  const add = (x: ProductPrice, spans: Span[]) => {
    const { id: _id, tariffId: _t, contractId: _c, ...rest } = x as ProductPrice & { tariffId?: string };
    const up = x.cost * (1 + percent / 100);
    const cost = percent === 0 ? x.cost : x.currency === "USD" ? Math.round(up * 100) / 100 : Math.round(up / 1000) * 1000;
    for (const [validFrom, validTo] of spans) next.push({ ...rest, validFrom, validTo, cost: x.cost > 0 && cost === 0 ? x.cost : cost });
  };
  const src = own.filter((x) => x.validFrom <= last && x.validTo > addDays(last, -365)).sort((a, b) => b.validFrom.localeCompare(a.validFrom) || dearer(a, b));
  for (const x of src) {
    const [from, to] = shiftSpan(x);
    const taken = [...own.filter((y) => covers(y, x)), ...next.filter((y) => y.season === x.season && covers(y, x) && covers(x, y))];
    add(x, minus([from > last ? from : start, to], taken.map(span)));
  }
  for (const x of src.filter((y) => y.season !== "TET" && y.validTo === last)) {
    add(x, minus([start, end], [...own, ...next].filter((y) => covers(y, x)).map(span)));
  }
  return joined(next);
}

/**
 * "Chép giá sang kỳ sau": thành dòng giá thật cho mọi ngày chưa có giá từ hôm nay tới hết năm `untilYear` (không bấm thì `effectivePrice` vẫn tự lấy giá cũ).
 * Gồm cả giá riêng của NCC. Bỏ dịch vụ ngưng, xe theo tuyến (giá sinh từ định mức). `recentOnly`: bỏ bảng giá đã hết hạn quá 1 năm (chép cả tab).
 */
export function copyPlan(products: Product[], byProduct: Map<string, ProductPrice[]>, o: { today: ISODate; untilYear: number; percent: number; recentOnly?: boolean }): { rows: NewPrice[]; services: number } {
  const end = `${o.untilYear}-12-31`, rows: NewPrice[] = [], touched = new Set<string>();
  for (const p of products) {
    if (!p.active || isAutoPriced(p)) continue;
    const groups = new Map<string, ProductPrice[]>();
    for (const x of byProduct.get(p.id) ?? []) groups.set(x.supplierId ?? "", [...(groups.get(x.supplierId ?? "") ?? []), x]);
    for (const base of groups.values()) {
      const own = [...base], made: NewPrice[] = [];
      // Tìm ngày trống theo từng loại giá (loại ngày, loại khách, cỡ đoàn): năm sau mới có giá cuối tuần thì giá thường vẫn là chưa có
      const kinds = [...new Map(base.map((x) => [`${x.dayType}|${x.paxType ?? "ALL"}|${x.minPax ?? ""}|${x.maxPax ?? ""}`, x])).values()];
      for (let i = 0; i < 40; i++) {
        let add: NewPrice[] = [];
        for (const k of kinds) {
          const rows = own.filter((y) => covers(y, k)), gap = minus([o.today, end], rows.map(span))[0];
          const last = gap && rows.reduce<ISODate | undefined>((m, x) => (x.validTo < gap[0] && (!m || x.validTo > m) ? x.validTo : m), undefined);
          if (!last || (o.recentOnly && last < addDays(o.today, -365))) continue;
          add = extendOne(own, last, o.percent);
          if (add.length) break;
        }
        if (!add.length) break;
        made.push(...add);
        own.push(...add.map((x, k) => ({ ...x, id: `new-${i}-${k}` })));
      }
      for (const x of made) {
        if (x.validTo < o.today || x.validFrom > end) continue;
        rows.push({ ...x, validFrom: x.validFrom < o.today ? o.today : x.validFrom, validTo: x.validTo > end ? end : x.validTo });
        touched.add(p.id);
      }
    }
  }
  return { rows, services: touched.size };
}
