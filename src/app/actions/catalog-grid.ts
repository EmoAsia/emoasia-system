"use server";

import { todayISO } from "@/lib/domain/dates";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { citiesData } from "@/lib/data/cities";
import { audit, dbWithCatalog } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { DAY_TYPES, PAX_TYPES, SEASONS, priceFor, suggestProductCode, suggestServiceCode, type Product, type ProductPrice } from "@/lib/domain/catalog";
import { foldText as fold, optionName, seatsFromLabel, serviceBaseName, serviceOptions, slotForDate, slotKey, slotOf, type PriceSlot } from "@/lib/domain/catalog-grid";
import { canEditServiceOptions, canQuickCreateOption, canReviewOptions } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");
const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const SlotSchema = z
  .object({
    season: z.enum(SEASONS),
    validFrom: ISO,
    validTo: ISO,
    dayType: z.enum(DAY_TYPES),
    paxType: z.enum(PAX_TYPES),
    minPax: z.number().int().min(0).max(100_000).optional(),
    maxPax: z.number().int().min(0).max(100_000).optional(),
    currency: z.enum(["VND", "USD"]),
  })
  .refine((s) => s.validTo >= s.validFrom, "Đến ngày phải sau Từ ngày")
  .refine((s) => s.minPax === undefined || s.maxPax === undefined || s.maxPax >= s.minPax, "Khoảng khách không hợp lệ");

const EntrySchema = z.object({
  productId: z.string().uuid(),
  slot: SlotSchema,
  cost: z.number().min(0).max(1e12).nullable(),
});

/**
 * Lưới lựa chọn × giá (CATALOG.md §8b): ghi giá chuẩn của từng ô. cost = null → xoá dòng giá của ô đó.
 * Ô mới chép hợp đồng / VAT / ghi chú từ ô khác cùng khung giá của dịch vụ.
 */
export async function setGridPrices(entries: { productId: string; slot: PriceSlot; cost: number | null }[]): Promise<{ ok?: true; error?: string; changed?: number }> {
  const user = await requireUser();
  const parsed = z.array(EntrySchema).min(1).max(2000).safeParse(entries);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const d = await dbWithCatalog();
  const byId = new Map(d.products.map((p) => [p.id, p]));
  for (const e of parsed.data) {
    const p = byId.get(e.productId);
    if (!p) return { error: "Không tìm thấy dịch vụ" };
    if (!canEditServiceOptions(user, p)) return { error: p.supplierId ? "Chỉ Ops Manager / Quản lý được sửa giá NCC" : "Chỉ Quản lý hoặc Admin được sửa giá chuẩn" };
    if (e.slot.currency === "USD" && !p.supplierId) return { error: "Giá chuẩn ghi VND; USD chỉ dùng cho dịch vụ thuộc 1 NCC" };
  }
  const std = d.productPrices.filter((x) => !x.supplierId);
  const find = (productId: string, key: string) => std.find((x) => x.productId === productId && slotKey(slotOf(x)) === key);
  const logs: [string, string, Record<string, unknown>][] = [];
  await (await sql()).tx(async (q) => {
    for (const e of parsed.data) {
      const slot = e.slot as PriceSlot;
      const key = slotKey(slotOf({ ...slot, minPax: slot.minPax, maxPax: slot.maxPax }));
      const old = find(e.productId, key);
      if (old && e.cost === null) {
        await q("DELETE FROM app.product_price WHERE id = $1", [old.id]);
        logs.push([e.productId, "price.delete", { cost: old.cost, season: old.season, validFrom: old.validFrom, validTo: old.validTo, via: "grid" }]);
      } else if (old && e.cost !== null && old.cost !== e.cost) {
        await updateRow(q, "product_price", old.id, { cost: e.cost });
        logs.push([e.productId, "price.update", { from: old.cost, to: e.cost, season: old.season, validFrom: old.validFrom, via: "grid" }]);
      } else if (!old && e.cost !== null) {
        const sibling = serviceOptions(d.products, byId.get(e.productId)!).map((x) => x.id);
        const tpl = std.find((x) => sibling.includes(x.productId) && slotKey(slotOf(x)) === key);
        await insertRow(q, "product_price", {
          productId: e.productId, ...slot, minPax: slot.minPax ?? null, maxPax: slot.maxPax ?? null, cost: e.cost, supplierId: null,
          note: tpl?.note ?? null, contractId: tpl?.contractId ?? null, vatIncluded: tpl?.vatIncluded ?? null,
        });
        logs.push([e.productId, "price.create", { cost: e.cost, season: slot.season, validFrom: slot.validFrom, via: "grid" }]);
      }
    }
  });
  for (const [pid, action, detail] of logs) await audit(user.id, "product", pid, action, detail);
  if (logs.length) touch();
  return { ok: true, changed: logs.length };
}

const LabelSchema = z.string().trim().min(1, "Nhập tên").max(100, "Tối đa 100 ký tự");

/**
 * Tạo lựa chọn mới trong dịch vụ của `from`: kế thừa nhóm, NCC, vùng, đơn vị, thành phố, mã dịch vụ, tên dịch vụ,
 * NCC đang cung cấp (dịch vụ chung). Trùng nhãn với lựa chọn đã có → trả lựa chọn đó.
 */
async function createOption(
  q: Query,
  products: Product[],
  links: { supplierId: string; productId: string; preferred: boolean; active: boolean }[],
  from: Product,
  label: string,
  needsReview: boolean,
): Promise<{ product: Product; existing: boolean }> {
  const siblings = serviceOptions(products, from);
  const dup = siblings.find((x) => fold(x.optionLabel ?? "") === fold(label) || fold(x.name) === fold(optionName(serviceBaseName(from.name, from.optionLabel), label)));
  if (dup) return { product: dup, existing: true };
  let serviceCode = from.serviceCode?.trim().toUpperCase();
  if (!serviceCode) {
    serviceCode = suggestServiceCode(from.category, serviceBaseName(from.name, from.optionLabel), products.map((x) => x.serviceCode ?? ""));
    await updateRow(q, "product", from.id, { serviceCode });
  }
  const seats = from.category === "TRANSPORT" ? seatsFromLabel(label) : undefined;
  const code = suggestProductCode(serviceCode, label, seats, products.map((x) => x.code ?? ""));
  const v = {
    category: from.category, region: from.region ?? null, unit: from.unit, supplierId: from.supplierId ?? null, cityIds: from.cityIds ?? [],
    serviceCode, code, name: optionName(serviceBaseName(from.name, from.optionLabel), label), optionLabel: label,
    vehicleSeats: seats ?? null, vehicle: seats && from.vehicle ? `${seats} chỗ` : null, km: from.km ?? null, descriptionEn: from.descriptionEn ?? null,
    active: true, needsReview,
  };
  const id = await insertRow(q, "product", v);
  for (const l of links.filter((x) => x.productId === from.id && x.active)) {
    await insertRow(q, "supplier_product", { supplierId: l.supplierId, productId: id, preferred: l.preferred, active: true });
  }
  return { product: { ...v, id, region: from.region, supplierId: from.supplierId, km: from.km, vehicleSeats: seats, vehicle: v.vehicle ?? undefined, descriptionEn: from.descriptionEn } as Product, existing: false };
}

/** Thêm 1 hạng phòng / cabin chép giá từ hạng có sẵn (kết nối AI; giao diện dùng `addRooms`) */
export async function addServiceOption(fromId: string, rawLabel: string, copyPrices: boolean): Promise<{ id?: string; error?: string }> {
  const user = await requireUser();
  const label = LabelSchema.safeParse(rawLabel);
  if (!label.success) return { error: label.error.issues[0].message };
  const d = await dbWithCatalog();
  const from = d.products.find((x) => x.id === fromId);
  if (!from) return { error: "Không tìm thấy dịch vụ" };
  if (from.category !== "HOTEL" && from.category !== "CRUISE") return { error: "Chỉ khách sạn / tàu có nhiều hạng phòng; loại khác thì tạo dịch vụ mới" };
  if (!canEditServiceOptions(user, from)) return { error: "Chỉ Quản lý / Admin (hoặc Ops Manager với dịch vụ của NCC) được thêm hạng phòng" };
  let out: { product: Product; existing: boolean } | undefined;
  let copied = 0;
  await (await sql()).tx(async (q) => {
    out = await createOption(q, d.products, d.supplierProducts, from, label.data, false);
    if (out.existing || !copyPrices) return;
    for (const x of d.productPrices.filter((r) => r.productId === from.id && !r.supplierId)) {
      await insertRow(q, "product_price", {
        productId: out.product.id, season: x.season, validFrom: x.validFrom, validTo: x.validTo, dayType: x.dayType, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null,
        paxType: x.paxType ?? "ALL", currency: x.currency ?? "VND", cost: x.cost, note: x.note ?? null, contractId: x.contractId ?? null, vatIncluded: x.vatIncluded ?? null, supplierId: null,
      });
      copied++;
    }
  });
  if (!out) return { error: "Không tạo được" };
  if (out.existing) return { error: `Đã có hạng phòng “${out.product.optionLabel ?? out.product.name}”` };
  await audit(user.id, "product", out.product.id, "create", { name: out.product.name, from: from.id, copiedPrices: copied });
  touch();
  return { id: out.product.id };
}

const RoomsSchema = z.object({
  supplierId: z.string().uuid(),
  category: z.enum(["HOTEL", "CRUISE"]),
  slots: z.array(SlotSchema).min(1).max(60),
  rows: z.array(z.object({ label: z.string().trim().min(1).max(100), costs: z.array(z.number().min(0).max(1e12).nullable()) })).min(1).max(100),
});

/**
 * Hồ sơ NCC: thêm hạng phòng / cabin kèm giá (gõ hoặc dán từ Excel). Tên, vùng, thành phố lấy theo NCC; mã app tự đặt.
 * Trùng tên hạng phòng đã có → cập nhật giá các cột có số.
 */
export async function addRooms(input: z.input<typeof RoomsSchema>): Promise<{ error?: string; added?: number; updated?: number }> {
  const user = await requireUser();
  const p = RoomsSchema.safeParse(input);
  if (!p.success) return { error: "Dữ liệu không hợp lệ" };
  const v = p.data;
  if (!canEditServiceOptions(user, { supplierId: v.supplierId })) return { error: "Chỉ Ops Manager / Quản lý được sửa giá NCC" };
  const [d, cities] = await Promise.all([dbWithCatalog(), citiesData()]);
  const s = d.suppliers.find((x) => x.id === v.supplierId);
  if (!s) return { error: "Không tìm thấy NCC" };
  const rooms = d.products.filter((x) => x.supplierId === s.id && x.category === v.category);
  const like = rooms.find((x) => x.active) ?? rooms[0];
  const city = s.cityId ? cities.find((c) => c.id === s.cityId) : undefined;
  const base = like ? serviceBaseName(like.name, like.optionLabel) : s.name;
  const serviceCode = like?.serviceCode ?? suggestServiceCode(v.category, s.name, d.products.map((x) => x.serviceCode ?? ""));
  const codes = d.products.map((x) => x.code ?? "");
  const entries: { productId: string; slot: PriceSlot; cost: number | null }[] = [];
  let added = 0, updated = 0;
  await (await sql()).tx(async (q) => {
    for (const r of v.rows) {
      const same = rooms.filter((x) => fold(x.optionLabel ?? "") === fold(r.label) || fold(x.name) === fold(optionName(base, r.label)));
      const hit = same.find((x) => x.active) ?? same[0];
      let id = hit?.id;
      // Hạng phòng cùng tên đã ngưng → dùng lại (không thì báo đã cập nhật mà phòng vẫn không hiện)
      if (hit && !hit.active) await updateRow(q, "product", hit.id, { active: true });
      const isNew = !id;
      if (!id) {
        const code = suggestProductCode(serviceCode, r.label, undefined, codes);
        codes.push(code);
        id = await insertRow(q, "product", {
          category: v.category, region: like?.region ?? city?.region ?? null, unit: "ROOM_NIGHT", supplierId: s.id, cityIds: like?.cityIds?.length ? like.cityIds : city ? [city.id] : [],
          serviceCode, code, name: optionName(base, r.label), optionLabel: r.label, active: true,
        });
        added++;
      } else updated++;
      for (const [i, cost] of r.costs.entries()) {
        const slot = v.slots[i] as PriceSlot | undefined;
        if (!slot || cost === null) continue;
        if (isNew) await insertRow(q, "product_price", { productId: id, ...slot, minPax: slot.minPax ?? null, maxPax: slot.maxPax ?? null, cost, supplierId: null });
        else entries.push({ productId: id, slot, cost });
      }
    }
  });
  await audit(user.id, "supplier", s.id, "rooms.add", { added, updated, category: v.category });
  if (entries.length) { const r = await setGridPrices(entries); if (r.error) return { error: r.error }; }
  touch();
  return { added, updated };
}

/**
 * Báo giá: gõ lựa chọn chưa có → tạo ngay (cờ "cần rà") + 1 dòng giá chuẩn cho khung đang phủ ngày dùng.
 * Trả về lựa chọn (và dòng giá) để màn soạn dùng luôn.
 */
export async function quickCreateOption(
  fromId: string,
  rawLabel: string,
  cost: number | null,
  date: string | null,
): Promise<{ product?: Product; price?: ProductPrice; existing?: boolean; error?: string }> {
  const user = await requireUser();
  if (!canQuickCreateOption(user)) return { error: "Bạn không có quyền tạo hạng phòng mới" };
  const label = LabelSchema.safeParse(rawLabel);
  if (!label.success) return { error: label.error.issues[0].message };
  const c = z.number().min(0).max(1e12).nullable().safeParse(cost);
  if (!c.success) return { error: "Giá không hợp lệ" };
  const day = date && ISO.safeParse(date).success ? date : todayISO();
  const d = await dbWithCatalog();
  const from = d.products.find((x) => x.id === fromId);
  if (!from) return { error: "Không tìm thấy dịch vụ" };
  let out: { product: Product; existing: boolean } | undefined;
  let price: ProductPrice | undefined;
  await (await sql()).tx(async (q) => {
    out = await createOption(q, d.products, d.supplierProducts, from, label.data, true);
    if (out.existing || c.data === null || c.data === 0) return;
    const sib = serviceOptions(d.products, from).map((x) => x.id);
    const slot = slotForDate(d.productPrices.filter((x) => sib.includes(x.productId)), day);
    // Dịch vụ chung chỉ ghi giá chuẩn VND
    const s: PriceSlot = from.supplierId ? slot : { ...slot, currency: "VND" };
    const row = { productId: out.product.id, ...s, minPax: s.minPax ?? null, maxPax: s.maxPax ?? null, cost: c.data, supplierId: null, note: "Tạo nhanh từ báo giá" };
    const pid = await insertRow(q, "product_price", row);
    price = { ...s, id: pid, productId: out.product.id, cost: c.data, note: row.note };
  });
  if (!out) return { error: "Không tạo được" };
  if (!out.existing) {
    await audit(user.id, "product", out.product.id, "create", { name: out.product.name, from: from.id, quick: true, cost: c.data });
    touch();
  }
  return { product: out.product, price, existing: out.existing };
}

/** Bỏ cờ "cần rà" sau khi Quản lý / Ops Manager kiểm tra lựa chọn tạo nhanh */
export async function markOptionReviewed(id: string): Promise<{ ok?: true; error?: string }> {
  const user = await requireUser();
  if (!canReviewOptions(user)) return { error: "Chỉ Ops Manager / Quản lý được rà danh mục" };
  const d = await dbWithCatalog();
  if (!d.products.some((x) => x.id === id)) return { error: "Không tìm thấy" };
  await updateRow((await sql()).query, "product", id, { needsReview: false });
  await audit(user.id, "product", id, "review", {});
  touch();
  return { ok: true };
}

/**
 * Sửa giá vốn danh mục ngay từ ô Đơn giá của bảng tick báo giá (docs/UX-PLAN.md 2.8): sửa đúng dòng giá chuẩn
 * đang áp dụng cho ngày + số khách của dòng báo giá (như lúc tính giá). Không có dòng giá áp dụng → báo, không tự tạo.
 * Báo giá khác không đổi (giá đã chép vào từng báo giá).
 */
export async function setCatalogCostFromQuote(input: { productId: string; date: string; pax: number; cost: number }): Promise<{ ok?: true; error?: string; season?: string }> {
  const user = await requireUser();
  const p = z.object({ productId: z.string().uuid(), date: ISO, pax: z.number().int().min(1).max(100_000), cost: z.number().min(0).max(1e12) }).safeParse(input);
  if (!p.success) return { error: "Dữ liệu không hợp lệ" };
  const d = await dbWithCatalog();
  const prod = d.products.find((x) => x.id === p.data.productId);
  if (!prod) return { error: "Không tìm thấy dịch vụ" };
  if (!canEditServiceOptions(user, prod)) return { error: prod.supplierId ? "Chỉ Ops Manager / Quản lý được sửa giá NCC" : "Chỉ Quản lý hoặc Admin được sửa giá chuẩn" };
  const row = priceFor(d.productPrices.filter((x) => x.productId === prod.id), prod.unit, p.data.date, p.data.pax);
  if (!row) return { error: `Chưa có dòng giá áp dụng ngày ${p.data.date.split("-").reverse().join("/")} (đang tính theo giá cũ hoặc chưa có) — nhập giá mới ở Dịch vụ & giá` };
  if (row.currency && row.currency !== "VND") return { error: "Dòng giá đang áp dụng ghi USD — sửa ở Dịch vụ & giá" };
  if (row.cost === p.data.cost) return { ok: true, season: row.season };
  await updateRow((await sql()).query, "product_price", row.id, { cost: p.data.cost });
  await audit(user.id, "product", prod.id, "price.update", { from: row.cost, to: p.data.cost, season: row.season, validFrom: row.validFrom, validTo: row.validTo, via: "quote" });
  touch();
  return { ok: true, season: row.season };
}
