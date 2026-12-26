import "server-only";
import type { ProductPrice } from "../domain/catalog";
import { fromRow } from "./rows";
import type { Query } from "./sql";

/** Khoá dịch vụ rồi đọc lại bảng giá trong transaction: hai người cùng sửa một ô không ra hai dòng trùng khung giá */
export async function lockPrices(q: Query, productIds: string[]): Promise<ProductPrice[]> {
  await q("SELECT id FROM app.product WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [productIds]);
  return (await q("SELECT * FROM app.product_price WHERE product_id = ANY($1::uuid[]) ORDER BY valid_from, season, cost DESC, id", [productIds])).map((r) => fromRow<ProductPrice>(r));
}

/** Phần nhận ra dòng giá trong nhật ký — trang dịch vụ đọc lại đúng các trường này */
export const priceLog = (x: Pick<ProductPrice, "season" | "validFrom" | "validTo"> & Partial<Pick<ProductPrice, "dayType" | "paxType" | "minPax" | "maxPax" | "currency">> & { supplierId?: string | null }) => ({
  season: x.season, validFrom: x.validFrom, validTo: x.validTo, currency: x.currency ?? "VND", ...(x.supplierId ? { supplierId: x.supplierId } : {}), ...(x.dayType && x.dayType !== "ALL" ? { dayType: x.dayType } : {}),
});
