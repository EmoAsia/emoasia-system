import type { Product, ProductPrice } from "./catalog";

/**
 * Danh mục gửi xuống trình duyệt (màn soạn báo giá / tour mẫu): chỉ các trường màn soạn dùng.
 * Đọc từ DB bằng `SELECT *` nên mỗi dòng còn created_at, import_tag, note, contract_id… — không gửi.
 */
const PRODUCT_KEYS = [
  "id", "code", "serviceCode", "optionLabel", "nameEn", "vehicleSeats", "category", "region", "name", "unit", "vehicle", "km",
  "supplierId", "ruleNote", "descriptionEn", "cityIds", "needsReview", "quoteSort", "perPax", "transportRouteId", "vehicleTypeId", "transportFee", "active",
] as const satisfies readonly (keyof Product)[];

const PRICE_KEYS = [
  "id", "productId", "season", "validFrom", "validTo", "dayType", "minPax", "maxPax", "cost", "currency", "paxType", "vatIncluded", "supplierId",
] as const satisfies readonly (keyof ProductPrice)[];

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
 * Giá gửi xuống trình duyệt: còn hiệu lực từ `from` trở đi (dòng đã hết hạn trước đó không bao giờ được chọn cho ngày ≥ `from`).
 * Mặc định chỉ giá chuẩn (màn soạn báo giá không dùng giá riêng NCC — `priceFor` mặc định bỏ qua);
 * `withSupplier` giữ cả giá NCC (phiếu điều tour).
 */
export function slimPrices(prices: ProductPrice[], from: string, productIds?: Set<string>, opts: { withSupplier?: boolean } = {}): ProductPrice[] {
  const out: ProductPrice[] = [];
  for (const x of prices) {
    if ((x.supplierId && !opts.withSupplier) || x.validTo < from || (productIds && !productIds.has(x.productId))) continue;
    out.push(pick(x, PRICE_KEYS));
  }
  return out;
}
