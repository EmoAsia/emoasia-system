import "server-only";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { CatalogPack } from "@/lib/catalog-pack-client";
import { SLIM_KEYS, slimPrices, slimProduct, supplierStars } from "@/lib/domain/catalog-slim";
import { packRows } from "@/lib/pack-rows";
import { tableVersions } from "./core-cache";
import { catalogData, catalogVersion, db } from "./repo";
import { sql } from "./sql";

/**
 * Gói danh mục cho màn soạn báo giá / tour mẫu: dịch vụ đang dùng + giá chuẩn (không có giá riêng NCC).
 * Trình duyệt tải 1 lần khi mở app, giữ tới khi mã gói đổi — trang báo giá chỉ gửi mã, không gửi danh mục.
 */

/** Mã gói: đổi khi danh mục đổi, NCC đổi (hạng sao) hoặc code đổi danh sách trường gửi xuống */
export async function catalogPackKey(): Promise<string> {
  const { query } = await sql();
  const [v, tables] = await Promise.all([catalogVersion(), tableVersions(query)]);
  return createHash("sha256").update([v || Date.now(), tables?.get("supplier") ?? "", SLIM_KEYS].join("|")).digest("hex").slice(0, 16);
}

/** Gói đã nén, dùng chung mọi người. Nén tại đây vì Vercel giới hạn 4,5 MB mỗi phản hồi (gói chưa nén hơn 5 MB) */
export async function catalogPackGzip(key: string): Promise<Buffer> {
  const g = globalThis as unknown as { __emoCatalogPack?: { key: string; body: Promise<Buffer> } };
  if (g.__emoCatalogPack?.key === key) return g.__emoCatalogPack.body;
  const body = (async () => {
    const [cat, d] = await Promise.all([catalogData(), db()]);
    const stars = supplierStars(d.suppliers), active = cat.products.filter((p) => p.active);
    // Đủ mọi giá chuẩn, không cắt theo ngày: báo giá cũ và báo giá mới dùng chung gói
    const pack: CatalogPack = { products: packRows(active.map((p) => slimProduct(p, stars))), prices: packRows(slimPrices(cat.productPrices, "1900-01-01", new Set(active.map((p) => p.id)))) };
    return gzipSync(JSON.stringify(pack));
  })();
  const e = { key, body };
  g.__emoCatalogPack = e;
  body.catch(() => { if (g.__emoCatalogPack === e) g.__emoCatalogPack = undefined; });
  return body;
}

/** Dịch vụ đã ngưng mà bản đang mở còn dùng: không có trong gói, gửi kèm trang */
export async function retiredProducts(usedIds: Set<string>) {
  const [cat, d] = await Promise.all([catalogData(), db()]);
  const off = cat.products.filter((p) => !p.active && usedIds.has(p.id)), stars = supplierStars(d.suppliers);
  return { products: off.map((p) => slimProduct(p, stars)), prices: off.length ? slimPrices(cat.productPrices, "1900-01-01", new Set(off.map((p) => p.id))) : [] };
}
