import type { Product, ProductPrice } from "./catalog";
import { addDays } from "./dates";
import { minus } from "./price-expiry";

/**
 * Danh mục gửi xuống trình duyệt (màn soạn báo giá / tour mẫu): chỉ các trường màn soạn dùng.
 * Đọc từ DB bằng `SELECT *` nên mỗi dòng còn created_at, import_tag, note, contract_id… — không gửi.
 */
const PRODUCT_KEYS = [
  "id", "code", "serviceCode", "optionLabel", "nameEn", "vehicleSeats", "category", "region", "name", "unit", "vehicle", "km",
  "supplierId", "ruleNote", "descriptionEn", "cityIds", "quoteSort", "perPax", "perPaxUnclear", "transportRouteId", "vehicleTypeId", "transportFee", "active",
] as const satisfies readonly (keyof Product)[];

const PRICE_KEYS = [
  "id", "productId", "season", "validFrom", "validTo", "dayType", "minPax", "maxPax", "cost", "currency", "paxType", "vatIncluded", "supplierId", "tariffId",
] as const satisfies readonly (keyof ProductPrice)[];

/** Danh sách trường gửi xuống: đổi thì trình duyệt phải tải lại gói danh mục (`catalogPackKey`) */
export const SLIM_KEYS = [...PRODUCT_KEYS, "supplierStar", "/", ...PRICE_KEYS].join(",");

function pick<T extends object, K extends keyof T>(x: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) if (x[k] !== undefined && x[k] !== null) out[k] = x[k];
  return out;
}

/** `starOf`: hạng sao theo NCC (supplier.star) → gắn `supplierStar` để ô chọn dịch vụ hiện / tìm theo hạng sao */
export function slimProduct(p: Product, starOf?: Map<string, number>): Product {
  const out: Product = pick(p, PRODUCT_KEYS);
  const star = p.supplierId ? starOf?.get(p.supplierId) : undefined;
  if (star) out.supplierStar = star;
  return out;
}

/** Hạng sao theo id NCC (chỉ NCC có hạng sao) */
export const supplierStars = (suppliers: { id: string; star?: number | null }[]) =>
  new Map(suppliers.flatMap((s) => (s.star ? [[s.id, Number(s.star)] as const] : [])));

/**
 * Giá gửi xuống trình duyệt cho các ngày từ `from` trở đi: kết quả `effectivePrice` giống hệt khi tính ở server với đủ giá.
 * Mặc định chỉ giá chuẩn (màn soạn báo giá không dùng giá riêng NCC — `priceFor` mặc định bỏ qua);
 * `withSupplier` giữ cả giá NCC (phiếu điều tour).
 */
export function slimPrices(prices: ProductPrice[], from: string, productIds?: Set<string>, opts: { withSupplier?: boolean } = {}): ProductPrice[] {
  // Giá đã hết hạn vẫn cần để lấy giá cũ (`effectivePrice`): chỉ gửi phần thực sự cần
  const back = addDays(from, -400);
  const mine = prices.filter((x) => !(x.supplierId && !opts.withSupplier) && !(productIds && !productIds.has(x.productId)));
  const key = (x: ProductPrice) => `${x.productId}|${x.supplierId ?? ""}`;
  const general = new Map<string, [string, string][]>();
  for (const x of mine) {
    if (x.season === "TET" || x.dayType !== "ALL" || x.minPax != null || x.maxPax != null || !["ALL", "ADULT"].includes(x.paxType ?? "ALL")) continue;
    const xs = general.get(key(x));
    if (xs) xs.push([x.validFrom, x.validTo]); else general.set(key(x), [[x.validFrom, x.validTo]]);
  }
  // 400 ngày liền có giá (dài hơn 1 năm + độ lệch Tết) là đủ để mọi ngày về sau tra ra giá: có từ `from` thì bỏ hết giá cũ
  const next = addDays(from, 400);
  const keepFrom = new Map<string, string>();
  const since = (k: string) => {
    let v = keepFrom.get(k);
    if (v === undefined) {
      const xs = general.get(k) ?? [];
      keepFrom.set(k, (v = !minus([from, next], xs).length ? from : !minus([back, from], xs).length ? back : ""));
    }
    return v;
  };
  return mine.filter((x) => x.validTo >= from || x.validTo >= since(key(x))).map((x) => pick(x, PRICE_KEYS));
}
