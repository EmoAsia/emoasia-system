"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { CABIN_PAX, cabinPricedPerPax } from "@/lib/domain/cabin-price";
import { expiringPrices, extendPrices } from "@/lib/domain/price-expiry";
import { audit, dbWithCatalog, pricesByProduct } from "@/lib/data/repo";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { foldText, optionName, serviceBaseName, serviceOptions } from "@/lib/domain/catalog-grid";
import { todayISO } from "@/lib/domain/dates";
import { suggestProductCities } from "@/lib/domain/city";
import { listPrice, isAutoPriced,
  
  DAY_TYPES, PAX_TYPES, PRODUCT_CATEGORIES, PRODUCT_CODE_RE, REGIONS, SEASONS, UNITS, suggestProductCode, suggestServiceCode, type Product,
} from "@/lib/domain/catalog";
import { canEditSupplierRates, canManageCatalog, canManageContentBlocks } from "@/lib/rbac";
import type { User } from "@/lib/domain/types";
import { requireUser } from "@/lib/session";

const opt = z.string().trim().max(2000).transform((v) => v || null);
const optInt = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0).max(100_000)]);
const errors = (e: z.ZodError) => ({ fieldErrors: Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message])) });
const touch = () => revalidatePath("/", "layout");

// NCC: xem src/app/actions/suppliers.ts (D22)

const ProductSchema = z.object({
  category: z.enum(PRODUCT_CATEGORIES, { message: "Chọn nhóm" }),
  region: z.union([z.literal("").transform(() => null), z.enum(REGIONS)]),
  name: z.string().trim().min(1, "Nhập tên").max(200),
  unit: z.enum(UNITS, { message: "Chọn đơn vị" }),
  vehicle: opt.optional().transform((v) => v ?? null),
  km: optInt.optional().transform((v) => v ?? null),
  supplierId: z.string().trim().transform((v) => v || null),
  ruleNote: opt,
  descriptionEn: opt,
  active: z.enum(["on"]).optional(),
  // D22: mã lựa chọn / mã dịch vụ (trống → app gợi ý), nhãn lựa chọn, tên tiếng Anh, số chỗ
  code: z.string().trim().toUpperCase().optional().transform((v) => v || ""),
  serviceCode: z.string().trim().toUpperCase().optional().transform((v) => v || ""),
  optionLabel: z.string().trim().max(100).optional().transform((v) => v || null),
  nameEn: z.string().trim().max(200).optional().transform((v) => v || null),
  // Bảng tính giá: thứ tự (trống = không hiện sẵn) và số khách / 1 đơn vị giá
  quoteSort: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1, "Từ 1").max(1_000_000)]).optional().transform((v) => v ?? null),
  perPax: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1, "1–500").max(500, "1–500")]).optional().transform((v) => v ?? null),
  vehicleSeats: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1, "1–100").max(100, "1–100")]).optional().transform((v) => v ?? null),
});

/** Mã dịch vụ: nhập tay → giữ; trống → lấy theo dịch vụ cùng tên đã có, không có thì gợi ý mới */
function resolveServiceCode(products: Product[], v: { category: Product["category"]; region: string | null; name: string; serviceCode: string }, selfId?: string): string {
  if (v.serviceCode) return v.serviceCode;
  const self = selfId ? products.find((x) => x.id === selfId) : undefined;
  if (self?.serviceCode) return self.serviceCode;
  const base = (n: string) => n.split(" — ")[0].trim().toLowerCase();
  const same = products.find((x) => x.id !== selfId && x.category === v.category && (x.region ?? null) === v.region && base(x.name) === base(v.name) && x.serviceCode);
  return same?.serviceCode ?? suggestServiceCode(v.category, v.name, products.map((x) => x.serviceCode ?? ""));
}

/** Tạo / sửa sản phẩm. Tạo mới → chuyển sang trang sản phẩm để nhập giá. */
export async function saveProduct(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState & { id?: string }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const p = ProductSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const d = await dbWithCatalog();
  // Form gọn không gửi mã / loại xe / hạng phòng → giữ như cũ, không xoá
  const was = id ? d.products.find((x) => x.id === id) : undefined;
  if (was) {
    const v = p.data as Record<string, unknown>;
    for (const k of ["code", "serviceCode", "optionLabel", "nameEn", "vehicleSeats", "quoteSort", "perPax"] as const) if (!form.has(k)) v[k] = was[k] ?? (k === "code" || k === "serviceCode" ? "" : null);
    for (const k of ["vehicle", "km"] as const) if (!form.has(k)) v[k] = was[k] ?? null;
  }
  if (p.data.supplierId && !d.suppliers.some((s) => s.id === p.data.supplierId)) return { fieldErrors: { supplierId: "Nhà cung cấp không hợp lệ" } };
  // Thành phố (nhiều): ô tick name="cityIds"
  const cityIdsAll = new Set((await citiesData()).map((c) => c.id));
  const cityIds = [...new Set(form.getAll("cityIds").map(String))].filter((x) => cityIdsAll.has(x));
  if (p.data.code && !PRODUCT_CODE_RE.test(p.data.code)) return { fieldErrors: { code: "Chỉ chữ in hoa, số, - và _" } };
  if (p.data.serviceCode && !PRODUCT_CODE_RE.test(p.data.serviceCode)) return { fieldErrors: { serviceCode: "Chỉ chữ in hoa, số, - và _" } };
  if (p.data.code && d.products.some((x) => x.id !== id && x.code?.toUpperCase() === p.data.code)) return { fieldErrors: { code: "Mã đã dùng cho dịch vụ khác" } };
  if (["HOTEL", "CRUISE"].includes(p.data.category) && !p.data.supplierId) return { fieldErrors: { supplierId: "Khách sạn / du thuyền phải thuộc một NCC" } };
  // Ô "Tên" là tên dịch vụ; tên lưu = "Tên dịch vụ — nhãn lựa chọn" (CATALOG.md §8b)
  const baseName = serviceBaseName(p.data.name, p.data.optionLabel);
  p.data.name = optionName(baseName, p.data.optionLabel);
  const serviceCode = resolveServiceCode(d.products, { ...p.data, name: baseName }, id);
  const code = p.data.code || (id ? d.products.find((x) => x.id === id)?.code : undefined)
    || suggestProductCode(serviceCode, p.data.optionLabel ?? p.data.vehicle ?? undefined, p.data.vehicleSeats ?? undefined, d.products.map((x) => x.code ?? ""));
  const v = { ...p.data, code, serviceCode, active: p.data.active === "on", ...(form.has("cityForm") ? { cityIds } : {}) };
  const q = (await sql()).query;
  let pid = id;
  if (id) {
    const old = d.products.find((x) => x.id === id);
    if (!old) return { error: "Không tìm thấy" };
    // Trường của dịch vụ (tên, nhóm, vùng, đơn vị, NCC, thành phố, mã dịch vụ) áp cho mọi lựa chọn cùng dịch vụ
    const siblings = serviceOptions(d.products, old).filter((x) => x.id !== id);
    const oldBase = serviceBaseName(old.name, old.optionLabel);
    await (await sql()).tx(async (tq) => {
      await updateRow(tq, "product", id, { ...v, updatedAt: new Date() });
      for (const x of siblings) {
        const xBase = serviceBaseName(x.name, x.optionLabel);
        const name = xBase === oldBase ? optionName(baseName, x.optionLabel ?? (x.name.startsWith(oldBase) ? x.name.slice(oldBase.length).replace(/^\s*[—–-]\s*/, "") : "")) : x.name;
        await updateRow(tq, "product", x.id, {
          name, serviceCode, category: v.category, region: v.region, unit: v.unit, supplierId: v.supplierId, quoteSort: v.quoteSort,
          ...(form.has("cityForm") ? { cityIds } : {}), updatedAt: new Date(),
        });
      }
    });
    await audit(user.id, "product", id, "update", { name: v.name, ...(siblings.length ? { siblings: siblings.length } : {}) });
  } else {
    pid = await insertRow(q, "product", v);
    await audit(user.id, "product", pid, "create", { name: v.name });
    touch();
    redirect(`/catalog/${pid}`);
  }
  touch();
  return { ok: true, id: pid };
}

const ServiceSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên").max(200),
  category: z.enum(PRODUCT_CATEGORIES, { message: "Chọn loại" }),
  region: z.union([z.literal("").transform(() => null), z.enum(REGIONS)]),
  per: z.enum(["PAX", "UNIT", "GROUP", "DAY"]),
  perPax: z.coerce.number({ message: "1–500" }).int().min(1, "1–500").max(500, "1–500").optional(),
  cost: z.string().transform((v) => Number(v.replace(/[^\d]/g, ""))).refine((v) => v <= 1e12, "Giá không hợp lệ"),
  supplierId: z.string().trim().transform((v) => v || null),
});
const yearSpan = () => { const y = Number(todayISO().slice(0, 4)); return { validFrom: `${y}-01-01`, validTo: `${y + 1}-12-31` }; };

/** Thêm dịch vụ (Tour ghép / Vé / Guide & khác) kèm giá và NCC trong một lần — mã app tự đặt */
export async function createService(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const p = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const v = p.data;
  if (["HOTEL", "CRUISE", "TRANSPORT"].includes(v.category)) return { error: "Hạng phòng, cabin thêm ở hồ sơ NCC; tuyến xe thêm ở tab Xe" };
  const d = await dbWithCatalog();
  if (d.products.some((x) => x.active && x.category === v.category && foldText(x.name) === foldText(v.name))) return { fieldErrors: { name: "Đã có dịch vụ tên này" } };
  if (v.supplierId && !d.suppliers.some((s) => s.id === v.supplierId)) return { fieldErrors: { supplierId: "Không tìm thấy NCC" } };
  const code = suggestServiceCode(v.category, v.name, [...d.products.map((x) => x.serviceCode ?? ""), ...d.products.map((x) => x.code ?? "")]);
  const unit = v.per === "DAY" ? "DAY" : v.per !== "PAX" ? "ITEM" : v.category === "TICKET" ? "TICKET" : v.category === "MEAL" ? "MEAL" : "PAX";
  // Dịch vụ mới hiện sẵn ở cuối nhóm trong bảng tính giá
  const last = Math.max(0, ...d.products.map((x) => x.quoteSort ?? 0));
  const id = await (await sql()).tx(async (q) => {
    const pid = await insertRow(q, "product", { name: v.name, category: v.category, region: v.region, unit, perPax: v.per === "UNIT" ? v.perPax ?? 2 : null, code, serviceCode: code, quoteSort: last + 10, active: true });
    if (v.cost > 0) await insertRow(q, "product_price", { productId: pid, season: "NORMAL", ...yearSpan(), dayType: "ALL", cost: v.cost, currency: "VND", paxType: "ALL" });
    if (v.supplierId) await insertRow(q, "supplier_product", { supplierId: v.supplierId, productId: pid, preferred: true, active: true });
    return pid;
  });
  await audit(user.id, "product", id, "create", { name: v.name, cost: v.cost });
  touch();
  return { ok: true };
}

/** Sửa giá vốn ngay trên bảng: dòng giá Thường đang áp dụng hôm nay; chưa có thì tạo dòng đến hết năm sau */
export async function setServicePrice(productId: string, cost: number): Promise<{ error?: string; ok?: true }> {
  const user = await requireUser();
  if (!(cost > 0 && cost <= 1e12)) return { error: "Giá không hợp lệ" };
  const d = await dbWithCatalog();
  const p = d.products.find((x) => x.id === productId);
  if (!p) return { error: "Không tìm thấy dịch vụ" };
  const err = priceEditError(user, p, null);
  if (err) return { error: err };
  if (isAutoPriced(p)) return { error: "Giá xe sửa ở tab Xe" };
  // Cùng cách chọn dòng với bảng danh sách → sửa đúng số đang thấy
  const row = listPrice(d.productPrices.filter((x) => x.productId === p.id), p.unit, todayISO());
  const q = (await sql()).query;
  if (row) {
    if (row.currency === "USD") return { error: "Dòng giá ghi USD, sửa ở trang dịch vụ" };
    await updateRow(q, "product_price", row.id, { cost });
  } else await insertRow(q, "product_price", { productId: p.id, season: "NORMAL", ...yearSpan(), dayType: "ALL", cost, currency: "VND", paxType: "ALL" });
  await audit(user.id, "product", p.id, row ? "price.update" : "price.create", { from: row?.cost ?? null, to: cost, via: "list" });
  touch();
  return { ok: true };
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
    currency: z.enum(["VND", "USD"]).optional().default("VND"),
    paxType: z.enum(PAX_TYPES).optional().default("ALL"),
    vatIncluded: z.enum(["", "yes", "no"]).optional().transform((v) => (v === "yes" ? true : v === "no" ? false : null)),
    contractId: z.string().trim().optional().transform((v) => v || null),
  })
  .refine((v) => v.validTo >= v.validFrom, { path: ["validTo"], message: "Đến ngày phải sau Từ ngày" })
  .refine((v) => v.minPax === null || v.maxPax === null || v.maxPax >= v.minPax, { path: ["maxPax"], message: "Phải ≥ số khách tối thiểu" });

/**
 * Quyền sửa một dòng giá (D22 §9): giá chuẩn của dịch vụ chung → Quản lý / Quản trị;
 * giá NCC (dòng có NCC, hoặc dịch vụ thuộc 1 NCC như hạng phòng) → thêm Ops Manager.
 */
function priceEditError(user: User, product: Product | undefined, supplierId: string | null | undefined): string | null {
  if (!product) return "Không tìm thấy dịch vụ";
  if (canManageCatalog(user)) return null;
  if ((supplierId || product.supplierId) && canEditSupplierRates(user)) return null;
  return supplierId || product.supplierId ? "Chỉ Ops Manager / Quản lý được sửa giá NCC" : "Chỉ Quản lý hoặc Admin được sửa giá chuẩn";
}

/** Ô ẩn `supplierId` có = dòng giá riêng của NCC đó (D22); trống = giá chuẩn. Sửa dòng cũ thì giữ NCC của dòng đó. */
export async function savePrice(productId: string, id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const supplierId = String(form.get("supplierId") ?? "").trim();
  const user = await requireUser();
  const d = await dbWithCatalog();
  const product = d.products.find((x) => x.id === productId);
  const old = id ? d.productPrices.find((x) => x.id === id && x.productId === productId) : undefined;
  if (id && !old) return { error: "Không tìm thấy dòng giá" };
  const sid = old ? old.supplierId ?? null : supplierId || null;
  const err = priceEditError(user, product, sid);
  if (err) return { error: err };
  if (!sid && isAutoPriced(product!)) return { error: "Giá xe sinh tự động từ định mức / biểu giá — sửa ở Dịch vụ & giá › Xe hoặc biểu giá nhà xe" };
  if (sid && !d.suppliers.some((x) => x.id === sid)) return { error: "Nhà cung cấp không hợp lệ" };
  const raw = Object.fromEntries(form);
  const p = PriceSchema.safeParse({ ...raw, cost: String(raw.cost ?? "").replace(raw.currency === "USD" ? /[,\s]/g : /[.,\s]/g, "") });
  if (!p.success) return errors(p.error);
  // Giá chuẩn dùng để báo giá (VND); USD chỉ cho giá NCC — báo giá / điều tour quy đổi theo tỉ giá
  if (!sid && !product!.supplierId && p.data.currency === "USD") return { fieldErrors: { currency: "Giá chuẩn ghi VND; USD chỉ dùng cho giá NCC" } };
  const q = (await sql()).query;
  const row = { ...p.data, supplierId: sid };
  if (id) {
    await updateRow(q, "product_price", id, row);
    await audit(user.id, "product", productId, "price.update", { from: old!.cost, to: p.data.cost, season: p.data.season, validFrom: p.data.validFrom, supplierId: sid ?? undefined, currency: p.data.currency });
  } else {
    await insertRow(q, "product_price", { ...row, productId });
    await audit(user.id, "product", productId, "price.create", { cost: p.data.cost, season: p.data.season, validFrom: p.data.validFrom, supplierId: sid ?? undefined, currency: p.data.currency });
  }
  touch();
  return { ok: true };
}

export async function deletePrice(productId: string, id: string) {
  const user = await requireUser();
  const d = await dbWithCatalog();
  const old = d.productPrices.find((x) => x.id === id && x.productId === productId);
  if (!old) return { error: "Không tìm thấy dòng giá" };
  const err = priceEditError(user, d.products.find((x) => x.id === productId), old.supplierId);
  if (err) return { error: err };
  await (await sql()).query("DELETE FROM app.product_price WHERE id = $1", [id]);
  await audit(user.id, "product", productId, "price.delete", { cost: old.cost, season: old.season, validFrom: old.validFrom, validTo: old.validTo, supplierId: old.supplierId });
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
  const d = await dbWithCatalog();
  const shift = (iso: string) => {
    const y = Number(iso.slice(0, 4)) + 1;
    const md = iso.slice(5) === "02-29" ? "02-28" : iso.slice(5);
    return `${y}-${md}`;
  };
  const key = (x: { productId: string; season: string; dayType: string; minPax?: number | null; maxPax?: number | null; validFrom: string; supplierId?: string | null; paxType?: string | null }) =>
    [x.productId, x.supplierId ?? "", x.paxType ?? "ALL", x.season, x.dayType, x.minPax ?? "", x.maxPax ?? "", x.validFrom].join("|");
  const existing = new Set(d.productPrices.map(key));
  // Giá xe / phụ phí xe do định mức + biểu giá sinh ra (đã phủ nhiều năm): chép tay sẽ đè lên định mức mãi mãi
  const auto = new Set(d.products.filter(isAutoPriced).map((p) => p.id));
  if (productId && auto.has(productId)) return { error: "Giá xe sinh tự động từ định mức / biểu giá — không cần chép" };
  const rows = d.productPrices
    .filter((x) => !auto.has(x.productId) && x.validFrom.startsWith(String(from)) && (!productId || x.productId === productId))
    .map((x) => ({
      productId: x.productId, season: x.season, dayType: x.dayType, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, note: x.note ?? null,
      supplierId: x.supplierId ?? null, currency: x.currency ?? "VND", paxType: x.paxType ?? "ALL", vatIncluded: x.vatIncluded ?? null, contractId: x.contractId ?? null,
      validFrom: shift(x.validFrom), validTo: shift(x.validTo),
      cost: x.currency === "USD" ? Math.round(x.cost * (1 + percent / 100) * 100) / 100 : Math.round((x.cost * (1 + percent / 100)) / 1000) * 1000,
    }))
    .filter((x) => !existing.has(key(x)));
  if (rows.length) await insertMany((await sql()).query, "product_price", rows);
  await audit(user.id, "product", productId, "price.copy_year", { from, to: from + 1, percent, rows: rows.length });
  touch();
  return { ok: true, count: rows.length };
}

/** Chép giá sang kỳ sau cho mọi dịch vụ sắp hết giá của các loại `cats` (tab đang mở) — ghi chú "tạm" để biết là giá chép, chưa phải báo giá NCC */
export async function extendExpiringPrices(cats: string[], percent: number): Promise<{ error?: string; count?: number; services?: number; tet?: number }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa giá" };
  if (!Number.isFinite(percent) || percent < -50 || percent > 100) return { error: "Nhập % từ −50 đến 100" };
  const d = await dbWithCatalog();
  const byProduct = pricesByProduct(d.productPrices);
  const due = expiringPrices(d.products.filter((p) => cats.includes(p.category)), byProduct, todayISO());
  const { rows, tet } = extendPrices(due, byProduct, percent);
  if (!rows.length) return { error: "Không có dịch vụ nào sắp hết giá" };
  const label = `Tạm chép từ kỳ trước${percent ? ` ${percent > 0 ? "+" : ""}${percent}%` : ""}`;
  await (await sql()).tx((q) => insertMany(q, "product_price", rows.map((x) => ({
    productId: x.productId, season: x.season, dayType: x.dayType, validFrom: x.validFrom, validTo: x.validTo, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, cost: x.cost,
    currency: x.currency ?? "VND", paxType: x.paxType ?? "ALL", vatIncluded: x.vatIncluded ?? null, supplierId: null, note: [x.note, label].filter(Boolean).join(" · "),
  }))));
  await audit(user.id, "product", undefined, "price.extend", { cats, percent, rows: rows.length, services: due.size });
  touch();
  return { count: rows.length, services: new Set(rows.map((x) => x.productId)).size, tet };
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
    if (!(await dbWithCatalog()).contentBlocks.some((b) => b.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "content_block", id, v);
    await audit(user.id, "content_block", id, "update", { title: v.title });
  } else {
    const nid = await insertRow(q, "content_block", v);
    await audit(user.id, "content_block", nid, "create", { title: v.title });
  }
  touch();
  return { ok: true };
}

// ---------------- Thành phố (điểm đến) ----------------

const CitySchema = z.object({
  code: z.string().trim().min(2, "Nhập mã").max(40).regex(/^[A-Za-z0-9_]+$/, "Mã chỉ gồm chữ, số, _").transform((v) => v.toUpperCase()),
  nameEn: z.string().trim().min(1, "Nhập tên tiếng Anh").max(100),
  nameVi: z.string().trim().min(1, "Nhập tên tiếng Việt").max(100),
  region: z.union([z.literal("").transform(() => null), z.enum(REGIONS)]),
  aliases: z.string().max(2000).transform((v) => [...new Set(v.split(/[,\n;]/).map((x) => x.trim()).filter(Boolean))]),
  sort: optInt,
  active: z.enum(["on"]).optional(),
});

/** Thêm / sửa thành phố (Quản lý, Admin) */
export async function saveCity(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const p = CitySchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const all = await citiesData();
  if (all.some((c) => c.id !== id && c.code.toUpperCase() === p.data.code)) return { fieldErrors: { code: "Mã đã dùng" } };
  const v = { ...p.data, sort: p.data.sort ?? 0, active: p.data.active === "on" };
  const q = (await sql()).query;
  if (id) {
    if (!all.some((c) => c.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "city", id, v);
    await audit(user.id, "city", id, "update", { code: v.code });
  } else {
    const nid = await insertRow(q, "city", v);
    await audit(user.id, "city", nid, "create", { code: v.code });
  }
  touch();
  return { ok: true };
}

/**
 * Tự gắn thành phố cho sản phẩm CHƯA gắn, theo tên + ghi chú (vd. "Thành phố: Hội An" của file NCC).
 * preview: chỉ đếm; apply: ghi + audit_log (lưu danh sách id để hoàn tác: đặt lại city_ids rỗng).
 */
/** Chuyển cabin nhập nhầm đơn vị sang "1 giá / cabin 2 khách" (chỉ nhóm chắc chắn — `cabinPricedPerPax`); dòng của tour mẫu dùng cabin đó đổi theo */
export async function fixCabinPricing(): Promise<{ error?: string; count?: number; tourLines?: number }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const d = await dbWithCatalog();
  const byProduct = pricesByProduct(d.productPrices);
  const ids = d.products.filter((p) => cabinPricedPerPax(p, byProduct.get(p.id) ?? [], todayISO())).map((p) => p.id);
  if (!ids.length) return { error: "Không còn cabin nào cần chuyển" };
  const tourLines = await (await sql()).tx(async (q) => {
    await q("UPDATE app.product SET per_pax = $2 WHERE id = ANY($1::uuid[]) AND per_pax IS NULL", [ids, CABIN_PAX]);
    return (await q("UPDATE app.tour_product_line SET per_pax = $2 WHERE product_id = ANY($1::uuid[]) AND per_pax IS NULL AND unit = 'PAX' RETURNING id", [ids, CABIN_PAX])).map((x) => x.id);
  });
  await audit(user.id, "product", undefined, "cabin_per_pax", { perPax: [null, CABIN_PAX], count: ids.length, productIds: ids, tourLineIds: tourLines });
  touch();
  return { count: ids.length, tourLines: tourLines.length };
}

export async function autoTagProductCities(apply: boolean): Promise<{ error?: string; untagged?: number; matched?: number; samples?: string[]; applied?: number }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa danh mục" };
  const [d, cities] = await Promise.all([dbWithCatalog(), citiesData()]);
  const name = new Map(cities.map((c) => [c.id, c.nameEn]));
  const untagged = d.products.filter((p) => !p.cityIds?.length);
  const plan = untagged.map((p) => ({ p, ids: suggestProductCities(p, cities) })).filter((x) => x.ids.length);
  const samples = plan.slice(0, 8).map((x) => `${x.p.name}${x.p.vehicle ? ` · ${x.p.vehicle}` : ""} → ${x.ids.map((i) => name.get(i)).join(", ")}`);
  if (!apply) return { untagged: untagged.length, matched: plan.length, samples };
  const s = await sql();
  await s.tx(async (q) => {
    for (const x of plan) await q("UPDATE app.product SET city_ids = $2::uuid[] WHERE id = $1 AND cardinality(city_ids) = 0", [x.p.id, x.ids]);
  });
  await audit(user.id, "product", undefined, "auto_tag_cities", { count: plan.length, productIds: plan.map((x) => x.p.id) });
  touch();
  return { applied: plan.length, untagged: untagged.length, matched: plan.length };
}
