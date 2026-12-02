"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { audit, db } from "@/lib/data/repo";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { DAY_TYPES, PRODUCT_CATEGORIES, REGIONS, SEASONS, UNITS } from "@/lib/domain/catalog";
import { canEditSuppliers, canManageCatalog, canManageContentBlocks } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const opt = z.string().trim().max(2000).transform((v) => v || null);
const optInt = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0).max(100_000)]);
const errors = (e: z.ZodError) => ({ fieldErrors: Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message])) });
const touch = () => revalidatePath("/", "layout");

const SupplierSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên").max(200),
  category: opt, region: opt, contactName: opt, phone: opt, email: opt, paymentTerms: opt, bankInfo: opt, note: opt,
  active: z.enum(["on"]).optional(),
});

export async function saveSupplier(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canEditSuppliers(user)) return { error: "Bạn không có quyền" };
  const p = SupplierSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const d = await db();
  if (d.suppliers.some((s) => s.id !== id && s.name.toLowerCase() === p.data.name.toLowerCase())) return { fieldErrors: { name: "Đã có nhà cung cấp tên này" } };
  const v = { ...p.data, active: p.data.active === "on" };
  const q = (await sql()).query;
  if (id) {
    if (!d.suppliers.some((s) => s.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "supplier", id, v);
    await audit(user.id, "supplier", id, "update", { name: v.name });
  } else {
    const nid = await insertRow(q, "supplier", v);
    await audit(user.id, "supplier", nid, "create", { name: v.name });
  }
  touch();
  return { ok: true };
}

const ProductSchema = z.object({
  category: z.enum(PRODUCT_CATEGORIES, { message: "Chọn nhóm" }),
  region: z.union([z.literal("").transform(() => null), z.enum(REGIONS)]),
  name: z.string().trim().min(1, "Nhập tên").max(200),
  unit: z.enum(UNITS, { message: "Chọn đơn vị" }),
  vehicle: opt,
  km: optInt,
  supplierId: z.string().trim().transform((v) => v || null),
  ruleNote: opt,
  descriptionEn: opt,
  active: z.enum(["on"]).optional(),
});

/** Tạo / sửa sản phẩm. Tạo mới → chuyển sang trang sản phẩm để nhập giá. */
export async function saveProduct(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState & { id?: string }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const p = ProductSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const d = await db();
  if (p.data.supplierId && !d.suppliers.some((s) => s.id === p.data.supplierId)) return { fieldErrors: { supplierId: "Nhà cung cấp không hợp lệ" } };
  const v = { ...p.data, active: p.data.active === "on" };
  const q = (await sql()).query;
  let pid = id;
  if (id) {
    if (!d.products.some((x) => x.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "product", id, { ...v, updatedAt: new Date() });
    await audit(user.id, "product", id, "update", { name: v.name });
  } else {
    pid = await insertRow(q, "product", v);
    await audit(user.id, "product", pid, "create", { name: v.name });
    touch();
    redirect(`/catalog/${pid}`);
  }
  touch();
  return { ok: true, id: pid };
}

const PriceSchema = z
  .object({
    season: z.enum(SEASONS),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
    validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
    dayType: z.enum(DAY_TYPES),
    minPax: optInt,
    maxPax: optInt,
    cost: z.coerce.number({ message: "Nhập giá" }).min(0, "Giá không âm").max(1e12),
    note: opt,
  })
  .refine((v) => v.validTo >= v.validFrom, { path: ["validTo"], message: "Đến ngày phải sau Từ ngày" })
  .refine((v) => v.minPax === null || v.maxPax === null || v.maxPax >= v.minPax, { path: ["maxPax"], message: "Phải ≥ số khách tối thiểu" });

export async function savePrice(productId: string, id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa giá" };
  const d = await db();
  if (!d.products.some((x) => x.id === productId)) return { error: "Không tìm thấy sản phẩm" };
  const raw = Object.fromEntries(form);
  const p = PriceSchema.safeParse({ ...raw, cost: String(raw.cost ?? "").replace(/[.,\s]/g, "") });
  if (!p.success) return errors(p.error);
  const q = (await sql()).query;
  if (id) {
    const old = d.productPrices.find((x) => x.id === id && x.productId === productId);
    if (!old) return { error: "Không tìm thấy dòng giá" };
    await updateRow(q, "product_price", id, p.data);
    await audit(user.id, "product", productId, "price.update", { from: old.cost, to: p.data.cost, season: p.data.season, validFrom: p.data.validFrom });
  } else {
    await insertRow(q, "product_price", { ...p.data, productId });
    await audit(user.id, "product", productId, "price.create", { cost: p.data.cost, season: p.data.season, validFrom: p.data.validFrom });
  }
  touch();
  return { ok: true };
}

export async function deletePrice(productId: string, id: string) {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa giá" };
  const old = (await db()).productPrices.find((x) => x.id === id && x.productId === productId);
  if (!old) return { error: "Không tìm thấy dòng giá" };
  await (await sql()).query("DELETE FROM app.product_price WHERE id = $1", [id]);
  await audit(user.id, "product", productId, "price.delete", { cost: old.cost, season: old.season, validFrom: old.validFrom, validTo: old.validTo });
  touch();
  return { ok: true };
}

/**
 * Sao chép bảng giá năm `from` sang năm sau, tăng `percent`% (làm tròn nghìn).
 * Chỉ chép những dòng chưa có ở năm đích (cùng sản phẩm, mùa, loại ngày, khoảng khách, ngày bắt đầu).
 */
export async function copyPricesToNextYear(from: number, percent: number, productId?: string) {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa giá" };
  if (!Number.isInteger(from) || from < 2000 || from > 2100 || !Number.isFinite(percent) || percent < -50 || percent > 100) return { error: "Thông số không hợp lệ" };
  const d = await db();
  const shift = (iso: string) => {
    const y = Number(iso.slice(0, 4)) + 1;
    const md = iso.slice(5) === "02-29" ? "02-28" : iso.slice(5);
    return `${y}-${md}`;
  };
  const key = (x: { productId: string; season: string; dayType: string; minPax?: number | null; maxPax?: number | null; validFrom: string }) =>
    [x.productId, x.season, x.dayType, x.minPax ?? "", x.maxPax ?? "", x.validFrom].join("|");
  const existing = new Set(d.productPrices.map(key));
  const rows = d.productPrices
    .filter((x) => x.validFrom.startsWith(String(from)) && (!productId || x.productId === productId))
    .map((x) => ({
      productId: x.productId, season: x.season, dayType: x.dayType, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, note: x.note ?? null,
      validFrom: shift(x.validFrom), validTo: shift(x.validTo), cost: Math.round((x.cost * (1 + percent / 100)) / 1000) * 1000,
    }))
    .filter((x) => !existing.has(key(x)));
  if (rows.length) await insertMany((await sql()).query, "product_price", rows);
  await audit(user.id, "product", productId, "price.copy_year", { from, to: from + 1, percent, rows: rows.length });
  touch();
  return { ok: true, count: rows.length };
}

const BlockSchema = z.object({
  kind: z.enum(["INCLUDED", "EXCLUDED", "BEFORE_YOU_GO", "POLICY"]),
  title: z.string().trim().min(1, "Nhập tiêu đề").max(200),
  bodyEn: z.string().trim().min(1, "Nhập nội dung").max(10_000),
  sort: z.coerce.number().int().min(0).max(10_000),
  isDefault: z.enum(["on"]).optional(),
  active: z.enum(["on"]).optional(),
});

/** Thư viện đoạn nội dung chương trình (Sales Manager / Quản lý / Admin) */
export async function saveContentBlock(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageContentBlocks(user)) return { error: "Chỉ Sales Manager, Quản lý hoặc Admin được sửa nội dung mẫu" };
  const p = BlockSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const v = { ...p.data, isDefault: p.data.isDefault === "on", active: p.data.active === "on" };
  const q = (await sql()).query;
  if (id) {
    if (!(await db()).contentBlocks.some((b) => b.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "content_block", id, v);
    await audit(user.id, "content_block", id, "update", { title: v.title });
  } else {
    const nid = await insertRow(q, "content_block", v);
    await audit(user.id, "content_block", nid, "create", { title: v.title });
  }
  touch();
  return { ok: true };
}
