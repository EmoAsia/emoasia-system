"use server";

import { revalidatePath } from "next/cache";
import { audit, dbWithCatalog } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { canEditSupplierRates } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** NCC ↔ dịch vụ chung (supplier_product) và sửa nhanh giá NCC — D22 GĐ2 */

const touch = (supplierId?: string, productId?: string) => {
  revalidatePath("/suppliers");
  if (supplierId) revalidatePath(`/suppliers/${supplierId}`);
  revalidatePath("/catalog");
  if (productId) revalidatePath(`/catalog/${productId}`);
};

async function guard() {
  const user = await requireUser();
  if (!canEditSupplierRates(user)) return { user, error: "Chỉ Ops Manager / Quản lý được sửa dịch vụ & giá NCC" };
  return { user, error: null as string | null };
}

/** Gắn NCC vào dịch vụ chung (hoặc sửa mã bên NCC / ưu tiên). Ưu tiên = bỏ ưu tiên của NCC khác cho dịch vụ đó. */
export async function linkSupplierProduct(input: { supplierId: string; productId: string; preferred?: boolean; supplierRef?: string }): Promise<{ ok?: boolean; error?: string }> {
  const { user, error } = await guard();
  if (error) return { error };
  const d = await dbWithCatalog();
  const sup = d.suppliers.find((x) => x.id === input.supplierId);
  const prod = d.products.find((x) => x.id === input.productId);
  if (!sup || !prod) return { error: "Không tìm thấy NCC / dịch vụ" };
  if (prod.supplierId) return { error: `“${prod.name}” là dịch vụ riêng của một NCC — không gắn NCC khác` };
  const ref = input.supplierRef?.trim().slice(0, 200) || null;
  const old = d.supplierProducts.find((x) => x.supplierId === sup.id && x.productId === prod.id);
  await (await sql()).tx(async (q) => {
    if (input.preferred) await q("UPDATE app.supplier_product SET preferred = false WHERE product_id = $1 AND preferred", [prod.id]);
    if (old) await updateRow(q, "supplier_product", old.id, { active: true, supplierRef: ref ?? old.supplierRef ?? null, ...(input.preferred !== undefined ? { preferred: input.preferred } : {}) });
    else await insertRow(q, "supplier_product", { supplierId: sup.id, productId: prod.id, preferred: !!input.preferred, supplierRef: ref, active: true });
  });
  await audit(user.id, "supplier", sup.id, "product_link", { productId: prod.id, product: prod.name, preferred: !!input.preferred });
  touch(sup.id, prod.id);
  return { ok: true };
}

/** Đặt / bỏ NCC ưu tiên cho dịch vụ */
export async function setPreferredSupplier(linkId: string, preferred: boolean): Promise<{ ok?: boolean; error?: string }> {
  const { user, error } = await guard();
  if (error) return { error };
  const link = (await dbWithCatalog()).supplierProducts.find((x) => x.id === linkId);
  if (!link) return { error: "Không tìm thấy" };
  await (await sql()).tx(async (q) => {
    if (preferred) await q("UPDATE app.supplier_product SET preferred = false WHERE product_id = $1 AND preferred", [link.productId]);
    await updateRow(q, "supplier_product", linkId, { preferred, active: true });
  });
  await audit(user.id, "supplier", link.supplierId, "product_preferred", { productId: link.productId, preferred });
  touch(link.supplierId, link.productId);
  return { ok: true };
}

/** Bỏ gắn NCC khỏi dịch vụ — giữ các dòng giá cũ của NCC (lịch sử), chỉ ngưng liên kết */
export async function unlinkSupplierProduct(linkId: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, error } = await guard();
  if (error) return { error };
  const link = (await dbWithCatalog()).supplierProducts.find((x) => x.id === linkId);
  if (!link) return { error: "Không tìm thấy" };
  await updateRow((await sql()).query, "supplier_product", linkId, { active: false, preferred: false });
  await audit(user.id, "supplier", link.supplierId, "product_unlink", { productId: link.productId });
  touch(link.supplierId, link.productId);
  return { ok: true };
}

/**
 * Sửa nhanh giá NCC trong bảng (hồ sơ NCC › Dịch vụ & giá): có dòng giá đang áp dụng → sửa giá dòng đó;
 * chưa có → tạo dòng giá Thường từ hôm nay đến hết năm.
 */
export async function setSupplierCost(input: { supplierId: string; productId: string; priceId?: string; cost: number }): Promise<{ ok?: boolean; error?: string }> {
  const { user, error } = await guard();
  if (error) return { error };
  if (!Number.isFinite(input.cost) || input.cost < 0 || input.cost > 1e12) return { error: "Giá không hợp lệ" };
  const d = await dbWithCatalog();
  const prod = d.products.find((x) => x.id === input.productId);
  if (!prod || !d.suppliers.some((x) => x.id === input.supplierId)) return { error: "Không tìm thấy NCC / dịch vụ" };
  const own = prod.supplierId === input.supplierId;
  if (prod.supplierId && !own) return { error: "Dịch vụ thuộc NCC khác" };
  // Dịch vụ của chính NCC → giá ghi ở dòng chuẩn (supplier_id trống); dịch vụ chung → dòng riêng của NCC
  const sid = own ? null : input.supplierId;
  const q = (await sql()).query;
  if (input.priceId) {
    const old = d.productPrices.find((x) => x.id === input.priceId && x.productId === prod.id && (x.supplierId ?? null) === sid);
    if (!old) return { error: "Không tìm thấy dòng giá" };
    if (old.cost === input.cost) return { ok: true };
    await updateRow(q, "product_price", old.id, { cost: input.cost });
    await audit(user.id, "product", prod.id, "price.update", { from: old.cost, to: input.cost, season: old.season, validFrom: old.validFrom, supplierId: sid ?? undefined, inline: true });
  } else {
    const today = todayISO();
    await insertRow(q, "product_price", { productId: prod.id, supplierId: sid, season: "NORMAL", validFrom: today, validTo: `${today.slice(0, 4)}-12-31`, dayType: "ALL", cost: input.cost, currency: "VND", paxType: "ALL" });
    await audit(user.id, "product", prod.id, "price.create", { cost: input.cost, season: "NORMAL", validFrom: today, supplierId: sid ?? undefined, inline: true });
  }
  touch(input.supplierId, prod.id);
  return { ok: true };
}

/** Bản form cho ActionDialog "Gắn NCC / Gắn dịch vụ" */
export async function linkSupplierProductForm(_: { error?: string; ok?: boolean }, form: FormData): Promise<{ error?: string; ok?: boolean; fieldErrors?: Record<string, string> }> {
  const supplierId = String(form.get("supplierId") ?? "");
  const productId = String(form.get("productId") ?? "");
  if (!supplierId) return { fieldErrors: { supplierName: "Chọn NCC trong danh sách" } };
  if (!productId) return { fieldErrors: { productId: "Chọn dịch vụ" } };
  return linkSupplierProduct({ supplierId, productId, preferred: form.get("preferred") === "on", supplierRef: String(form.get("supplierRef") ?? "") });
}
