"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { lockPrices, priceLog } from "@/lib/data/price-write";
import { audit, dbWithCatalog } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { isAutoPriced, type Product } from "@/lib/domain/catalog";
import { todayISO } from "@/lib/domain/dates";
import { lowPrice, planYearPrice, priceEditError } from "@/lib/domain/price-edit";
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

/** Xe theo tuyến + phụ phí xe: nhà xe cung cấp và ưu tiên do biểu giá quyết định, sửa tay sẽ mất ở lần tính lại sau */
const autoError = (p?: Pick<Product, "transportRouteId" | "transportFee">) => (p && isAutoPriced(p) ? "Nhà xe của tuyến lấy theo biểu giá, sửa ở tab Biểu giá xe của nhà xe" : undefined);

/** Gắn NCC vào dịch vụ chung (hoặc sửa mã bên NCC / ưu tiên). Ưu tiên = bỏ ưu tiên của NCC khác cho dịch vụ đó. */
export async function linkSupplierProduct(input: { supplierId: string; productId: string; preferred?: boolean; supplierRef?: string }): Promise<{ ok?: boolean; error?: string }> {
  const { user, error } = await guard();
  if (error) return { error };
  const d = await dbWithCatalog();
  const sup = d.suppliers.find((x) => x.id === input.supplierId);
  const prod = d.products.find((x) => x.id === input.productId);
  if (!sup || !prod) return { error: "Không tìm thấy NCC / dịch vụ" };
  const auto = autoError(prod);
  if (auto) return { error: auto };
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
  const d = await dbWithCatalog(), link = d.supplierProducts.find((x) => x.id === linkId);
  if (!link) return { error: "Không tìm thấy" };
  const auto = autoError(d.products.find((x) => x.id === link.productId));
  if (auto) return { error: auto };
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
  const d = await dbWithCatalog(), link = d.supplierProducts.find((x) => x.id === linkId);
  if (!link) return { error: "Không tìm thấy" };
  const auto = autoError(d.products.find((x) => x.id === link.productId));
  if (auto) return { error: auto };
  await updateRow((await sql()).query, "supplier_product", linkId, { active: false, preferred: false });
  await audit(user.id, "supplier", link.supplierId, "product_unlink", { productId: link.productId });
  touch(link.supplierId, link.productId);
  return { ok: true };
}

const YearCost = z.object({ productId: z.string().uuid(), supplierId: z.string().uuid().optional(), year: z.number().int().optional(), cost: z.number().min(0, "Giá không âm").max(1e12, "Giá quá lớn") });

/**
 * Sửa giá Thường của một năm ngay trên bảng (Dịch vụ & giá › Vé, Tour ghép, Guide; hồ sơ NCC › Dịch vụ & giá). `supplierId` = giá riêng của NCC;
 * NCC sở hữu dịch vụ thì giá đó là giá chuẩn. Trả khoảng ngày có hiệu lực để người dùng thấy giá áp dụng tới đâu.
 */
export async function setYearCost(input: z.input<typeof YearCost>): Promise<{ ok?: true; error?: string; from?: string; to?: string }> {
  const user = await requireUser();
  const p = YearCost.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const { productId, cost } = p.data;
  const today = todayISO(), year = p.data.year ?? Number(today.slice(0, 4));
  if (year < Number(today.slice(0, 4)) || year > Number(today.slice(0, 4)) + 3) return { error: "Chỉ sửa giá từ năm nay" };
  const d = await dbWithCatalog();
  const prod = d.products.find((x) => x.id === productId);
  if (!prod) return { error: "Không tìm thấy dịch vụ" };
  if (p.data.supplierId && !d.suppliers.some((x) => x.id === p.data.supplierId)) return { error: "Không tìm thấy NCC" };
  if (p.data.supplierId && prod.supplierId && prod.supplierId !== p.data.supplierId) return { error: "Dịch vụ thuộc NCC khác" };
  const sid = p.data.supplierId && p.data.supplierId !== prod.supplierId ? p.data.supplierId : undefined;
  const denied = priceEditError(user, prod, sid);
  if (denied) return { error: denied };
  const done = await (await sql()).tx(async (q) => {
    const prices = await lockPrices(q, [prod.id]);
    const plan = planYearPrice(prices, year, today, sid), row = plan.update ?? plan.cut?.row;
    const low = lowPrice(cost, row?.currency);
    if (low) return { error: low };
    if (plan.update) await updateRow(q, "product_price", plan.update.id, { cost });
    else {
      if (plan.cut) await updateRow(q, "product_price", plan.cut.row.id, { validTo: plan.cut.to });
      await insertRow(q, "product_price", {
        productId: prod.id, supplierId: sid ?? null, season: "NORMAL", ...plan.insert, dayType: row?.dayType ?? "ALL", cost, currency: row?.currency ?? "VND", paxType: row?.paxType ?? "ALL",
        note: row?.note ?? null, contractId: row?.contractId ?? null, vatIncluded: row?.vatIncluded ?? null,
      });
    }
    return { row, plan };
  });
  if ("error" in done) return { error: done.error };
  const { row, plan } = done, at = priceLog({ season: "NORMAL", validFrom: plan.from, validTo: plan.to, currency: row?.currency, supplierId: sid });
  await audit(user.id, "product", prod.id, row ? "price.update" : "price.create", row ? { from: row.cost, to: cost, ...at } : { cost, ...at });
  touch(p.data.supplierId, prod.id);
  return { ok: true, from: plan.from, to: plan.to };
}

/** Bản form cho ActionDialog "Gắn NCC / Gắn dịch vụ" */
export async function linkSupplierProductForm(_: { error?: string; ok?: boolean }, form: FormData): Promise<{ error?: string; ok?: boolean; fieldErrors?: Record<string, string> }> {
  const supplierId = String(form.get("supplierId") ?? "");
  const productId = String(form.get("productId") ?? "");
  if (!supplierId) return { fieldErrors: { supplierName: "Chọn NCC trong danh sách" } };
  if (!productId) return { fieldErrors: { productId: "Chọn dịch vụ" } };
  return linkSupplierProduct({ supplierId, productId, preferred: form.get("preferred") === "on", supplierRef: String(form.get("supplierRef") ?? "") });
}
