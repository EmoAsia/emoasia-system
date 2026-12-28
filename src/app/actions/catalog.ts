"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { asksCabinUnit, chosenPerPax } from "@/lib/domain/cabin-price";
import { copyPlan } from "@/lib/domain/price-expiry";
import { priceLog } from "@/lib/data/price-write";
import { audit, dbWithCatalog, pricesByProduct } from "@/lib/data/repo";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { citiesData } from "@/lib/data/cities";
import { foldText, optionName, serviceBaseName, serviceOptions } from "@/lib/domain/catalog-grid";
import { todayISO } from "@/lib/domain/dates";
import { suggestProductCities } from "@/lib/domain/city";
import {
  isAutoPriced, DAY_TYPES, PAX_TYPES, PRODUCT_CATEGORIES, PRODUCT_CODE_RE, REGIONS, SEASONS, UNITS, suggestProductCode, suggestServiceCode, type Product,
} from "@/lib/domain/catalog";
import { lowPrice, planYearPrice, priceEditError } from "@/lib/domain/price-edit";
import { canManageCatalog, canManageContentBlocks } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { numField } from "@/lib/zod-num";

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
  km: numField("KM", { max: 100_000 }).transform((v) => (v === null ? null : Math.round(v))),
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
  const d = await dbWithCatalog();
  const was = id ? d.products.find((x) => x.id === id) : undefined;
  // Xe theo tuyến: tên, km, vùng, ghi chú, trạng thái do tuyến quyết định → chỉ nhận phần tiếng Anh, ghi cho mọi loại xe của tuyến
  if (was && isAutoPriced(was)) {
    const text = (k: string) => String(form.get(k) ?? "").trim().slice(0, 2000) || null;
    await (await sql()).query("UPDATE app.product SET name_en = $2, description_en = $3, updated_at = now() WHERE id = $1 OR transport_route_id = $4::uuid", [was.id, text("nameEn"), text("descriptionEn"), was.transportRouteId ?? null]);
    await audit(user.id, "product", was.id, "update", { name: was.name });
    touch();
    return { ok: true, id: was.id };
  }
  const p = ProductSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  // Form gọn không gửi mã / loại xe / hạng phòng → giữ như cũ, không xoá
  if (was) {
    const v = p.data as Record<string, unknown>;
    for (const k of ["code", "serviceCode", "optionLabel", "nameEn", "vehicleSeats", "quoteSort", "perPax"] as const) if (!form.has(k)) v[k] = (k === "perPax" ? chosenPerPax(was) : was[k]) ?? (k === "code" || k === "serviceCode" ? "" : null);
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
  const v = { ...p.data, code, serviceCode, active: p.data.active === "on", ...(form.has("cityForm") ? { cityIds } : {}), ...(form.has("quoteDefaultForm") ? { quoteDefault: form.get("quoteDefault") === "on" } : {}) };
  const q = (await sql()).query;
  let pid = id;
  if (id) {
    const old = d.products.find((x) => x.id === id);
    if (!old) return { error: "Không tìm thấy" };
    // Trường của dịch vụ (tên, nhóm, vùng, đơn vị, thành phố, mã) áp cho các hạng phòng cùng NCC — CHỈ trường vừa sửa.
    // Không ghi NCC và thứ tự sang dòng khác: lưu một hạng phòng từng làm cả khách sạn đổi thứ tự, hai khách sạn chung mã thì đổi luôn NCC
    const siblings = serviceOptions(d.products, old).filter((x) => x.id !== id && x.supplierId === old.supplierId);
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const shared = {
      ...Object.fromEntries((["category", "region", "unit", "serviceCode"] as const).filter((k) => !same(v[k], old[k])).map((k) => [k, v[k]])),
      ...(form.has("cityForm") && !same([...cityIds].sort(), [...(old.cityIds ?? [])].sort()) ? { cityIds } : {}),
    };
    const oldBase = serviceBaseName(old.name, old.optionLabel);
    await (await sql()).tx(async (tq) => {
      await updateRow(tq, "product", id, { ...v, updatedAt: new Date() });
      for (const x of siblings) {
        const xBase = serviceBaseName(x.name, x.optionLabel);
        const name = xBase === oldBase ? optionName(baseName, x.optionLabel ?? (x.name.startsWith(oldBase) ? x.name.slice(oldBase.length).replace(/^\s*[—–-]\s*/, "") : "")) : x.name;
        if (name !== x.name || Object.keys(shared).length) await updateRow(tq, "product", x.id, { ...shared, name, updatedAt: new Date() });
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
  cost: numField("VND", { max: 1e12 }),
  supplierId: z.string().trim().transform((v) => v || null),
});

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
  const low = v.cost === null ? undefined : lowPrice(v.cost);
  if (low) return { fieldErrors: { cost: low } };
  const code = suggestServiceCode(v.category, v.name, [...d.products.map((x) => x.serviceCode ?? ""), ...d.products.map((x) => x.code ?? "")]);
  const unit = v.per === "DAY" ? "DAY" : v.per !== "PAX" ? "ITEM" : v.category === "TICKET" ? "TICKET" : v.category === "MEAL" ? "MEAL" : "PAX";
  const today = todayISO(), plan = planYearPrice([], Number(today.slice(0, 4)), today); // giá dùng ngay, tới hết năm sau
  // Dịch vụ mới hiện sẵn ở cuối nhóm trong bảng tính giá
  const last = Math.max(0, ...d.products.map((x) => x.quoteSort ?? 0));
  const id = await (await sql()).tx(async (q) => {
    const pid = await insertRow(q, "product", { name: v.name, category: v.category, region: v.region, unit, perPax: v.per === "UNIT" ? v.perPax ?? 2 : null, code, serviceCode: code, quoteSort: last + 10, active: true });
    if (v.cost !== null) await insertRow(q, "product_price", { productId: pid, season: "NORMAL", ...plan.insert, dayType: "ALL", cost: v.cost, currency: "VND", paxType: "ALL" });
    if (v.supplierId) await insertRow(q, "supplier_product", { supplierId: v.supplierId, productId: pid, preferred: true, active: true });
    return pid;
  });
  await audit(user.id, "product", id, "create", { name: v.name, cost: v.cost });
  touch();
  return { ok: true };
}

const PriceSchema = z
  .object({
    season: z.enum(SEASONS),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
    validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
    dayType: z.enum(DAY_TYPES),
    minPax: numField("INT", { max: 1000 }),
    maxPax: numField("INT", { min: 1, max: 1000 }),
    cost: z.unknown(),
    note: opt,
    currency: z.enum(["VND", "USD"]).optional().default("VND"),
    paxType: z.enum(PAX_TYPES).optional().default("ALL"),
    vatIncluded: z.enum(["", "yes", "no"]).optional().transform((v) => (v === "yes" ? true : v === "no" ? false : null)),
    contractId: z.string().trim().optional().transform((v) => v || null),
  })
  .refine((v) => v.validTo >= v.validFrom, { path: ["validTo"], message: "Đến ngày phải sau Từ ngày" })
  .refine((v) => v.minPax === null || v.maxPax === null || v.maxPax >= v.minPax, { path: ["maxPax"], message: "Phải ≥ số khách tối thiểu" });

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
  if (sid && !d.suppliers.some((x) => x.id === sid)) return { error: "Nhà cung cấp không hợp lệ" };
  const p = PriceSchema.safeParse(Object.fromEntries(form));
  const usd = form.get("currency") === "USD";
  const costIn = numField(usd ? "USD" : "VND", { max: 1e12 }).safeParse(form.get("cost"));
  if (!p.success || !costIn.success) return { fieldErrors: { ...(p.success ? {} : errors(p.error).fieldErrors), ...(costIn.success ? {} : { cost: costIn.error.issues[0].message }) } };
  if (costIn.data === null) return { fieldErrors: { cost: "Nhập giá" } };
  const cost = costIn.data, low = lowPrice(cost, p.data.currency);
  if (low) return { fieldErrors: { cost: low } };
  // Giá chuẩn dùng để báo giá (VND); USD chỉ cho giá NCC — báo giá / điều tour quy đổi theo tỷ giá
  if (!sid && !product!.supplierId && p.data.currency === "USD") return { fieldErrors: { currency: "Giá chuẩn ghi VND; USD chỉ dùng cho giá NCC" } };
  // Tàu trọn chuyến: đơn vị giá chọn ngay khi nhập giá, ghi vào loại cabin (mọi dòng giá dùng chung)
  const perPax = asksCabinUnit(product!) && !sid && form.has("perPax") ? Number(form.get("perPax")) : undefined;
  if (perPax !== undefined && !(Number.isInteger(perPax) && perPax >= 1 && perPax <= 10)) return { fieldErrors: { perPax: "Chọn giá / khách hay giá / cabin" } };
  const q = (await sql()).query;
  if (perPax && perPax !== chosenPerPax(product!)) {
    await updateRow(q, "product", productId, { perPax, updatedAt: new Date() });
    await audit(user.id, "product", productId, "update", { name: product!.name, perPax, was: chosenPerPax(product!) ?? null });
  }
  const row = { ...p.data, cost, supplierId: sid }, at = priceLog({ ...p.data, minPax: undefined, maxPax: undefined, supplierId: sid });
  if (id) {
    await updateRow(q, "product_price", id, row);
    await audit(user.id, "product", productId, "price.update", { from: old!.cost, to: cost, ...at });
  } else {
    await insertRow(q, "product_price", { ...row, productId });
    await audit(user.id, "product", productId, "price.create", { cost, ...at });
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
  await audit(user.id, "product", productId, "price.delete", { cost: old.cost, ...priceLog(old) });
  touch();
  return { ok: true };
}

const CopySchema = z.object({
  /** Cả tab (loại dịch vụ), một NCC, hoặc một dịch vụ */
  scope: z.union([z.object({ cats: z.array(z.string()).min(1) }), z.object({ supplierId: z.string().uuid() }), z.object({ productId: z.string().uuid() })]),
  percent: z.number().min(-50, "Nhập % từ −50 đến 100").max(100, "Nhập % từ −50 đến 100"),
  untilYear: z.number().int(),
});

/**
 * Chép giá sang kỳ sau thành dòng giá thật (NCC đã xác nhận giữ giá / tăng đều) — chỉ điền ngày chưa có giá tới hết `untilYear`.
 * Không bấm thì báo giá vẫn tự lấy giá cũ (`effectivePrice`). Dòng chép ghi chú "Tạm chép từ kỳ trước" để lọc lại.
 */
export async function copyPrices(input: z.input<typeof CopySchema>): Promise<{ error?: string; count?: number; services?: number }> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa giá" };
  const p = CopySchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Thông số không hợp lệ" };
  const { scope, percent, untilYear } = p.data;
  const today = todayISO(), year = Number(today.slice(0, 4));
  if (untilYear < year || untilYear > year + 3) return { error: `Chọn năm từ ${year} đến ${year + 3}` };
  const d = await dbWithCatalog();
  const inScope = "cats" in scope ? d.products.filter((x) => scope.cats.includes(x.category)) : "supplierId" in scope ? d.products.filter((x) => x.supplierId === scope.supplierId) : d.products.filter((x) => x.id === scope.productId);
  if ("productId" in scope && inScope[0] && isAutoPriced(inScope[0])) return { error: "Giá xe sinh tự động từ định mức / biểu giá — không cần chép" };
  const { rows, services } = copyPlan(inScope, pricesByProduct(d.productPrices), { today, untilYear, percent, recentOnly: "cats" in scope });
  if (!rows.length) return { error: `Không có ngày nào còn trống giá tới hết ${untilYear} (hoặc dịch vụ chưa từng có giá)` };
  const label = `Tạm chép từ kỳ trước${percent ? ` ${percent > 0 ? "+" : ""}${percent}%` : ""}`;
  await (await sql()).tx((q) => insertMany(q, "product_price", rows.map((x) => ({
    productId: x.productId, season: x.season, dayType: x.dayType, validFrom: x.validFrom, validTo: x.validTo, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, cost: x.cost,
    currency: x.currency ?? "VND", paxType: x.paxType ?? "ALL", vatIncluded: x.vatIncluded ?? null, supplierId: x.supplierId ?? null,
    note: [x.note?.replace(/ · Tạm chép từ kỳ trước.*$|^Tạm chép từ kỳ trước.*$/, ""), label].filter(Boolean).join(" · "),
  }))));
  await audit(user.id, "product", "productId" in scope ? scope.productId : undefined, "price.copy", { scope, percent, untilYear, rows: rows.length, services });
  touch();
  return { count: rows.length, services };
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
