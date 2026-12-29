import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";

/** Gói danh mục ở trình duyệt: tải 1 lần, giữ trong bộ nhớ trang và bộ nhớ đệm của trình duyệt tới khi mã gói đổi */
export interface CatalogPack { products: PackedRows<Product>; prices: PackedRows<ProductPrice> }
export interface Catalog { products: Product[]; prices: ProductPrice[] }

/** Gói nén gzip */
export const PACK_TYPE = "application/gzip";

const ready = new Map<string, Catalog>(), loading = new Map<string, Promise<Catalog>>(), subs = new Set<() => void>();

export const readyCatalog = (key: string) => ready.get(key);
export const onCatalog = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };

/** Nhiều nơi gọi cùng lúc vẫn chỉ tải 1 lần; lỗi thì lần gọi sau tải lại */
export function loadCatalog(key: string): Promise<Catalog> {
  const have = ready.get(key);
  if (have) return Promise.resolve(have);
  let p = loading.get(key);
  if (!p) {
    p = fetch(`/api/catalog/pack?k=${key}`).then(async (r) => {
      if (!r.ok || !r.body || r.headers.get("content-type") !== PACK_TYPE) throw new Error(String(r.status)); // vd. hết phiên → trang đăng nhập
      const x = (await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json()) as CatalogPack;
      const data = { products: unpackRows(x.products), prices: unpackRows(x.prices) };
      ready.clear(); // chỉ giữ bản mới nhất
      ready.set(key, data);
      subs.forEach((fn) => fn());
      return data;
    }).finally(() => loading.delete(key));
    loading.set(key, p);
  }
  return p;
}
