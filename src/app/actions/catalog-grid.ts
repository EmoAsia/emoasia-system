"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { citiesData } from "@/lib/data/cities";
import { lockPrices, priceLog } from "@/lib/data/price-write";
import { audit, dbWithCatalog } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { DAY_TYPES, PAX_TYPES, SEASONS, priceFor, suggestProductCode, suggestServiceCode, type Product } from "@/lib/domain/catalog";
import { foldText as fold, optionName, seatsFromLabel, serviceBaseName, serviceOptions, slotKey, slotOf, type PriceSlot } from "@/lib/domain/catalog-grid";
import { asksCabinUnit, chosenPerPax, roomUnit } from "@/lib/domain/cabin-price";
import { lowPrice, priceEditError } from "@/lib/domain/price-edit";
import { canEditServiceOptions } from "@/lib/rbac";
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
    const denied = priceEditError(user, p, null) ?? (e.cost === null ? undefined : lowPrice(e.cost, e.slot.currency));
    if (denied) return { error: denied };
    if (e.slot.currency === "USD" && !p!.supplierId) return { error: "Giá chuẩn ghi VND; USD chỉ dùng cho dịch vụ thuộc 1 NCC" };
  }
  const logs: [string, string, Record<string, unknown>][] = [];
  await (await sql()).tx(async (q) => {
    const std = (await lockPrices(q, [...new Set(parsed.data.flatMap((e) => serviceOptions(d.products, byId.get(e.productId)!).map((x) => x.id)))])).filter((x) => !x.supplierId);
    const find = (productId: string, key: string) => std.filter((x) => x.productId === productId && slotKey(slotOf(x)) === key);
    for (const e of parsed.data) {
      const slot = e.slot as PriceSlot;
      const key = slotKey(slotOf({ ...slot, minPax: slot.minPax, maxPax: slot.maxPax }));
      // Ô trùng giá: ghi / xoá ô là áp cho cả các dòng trùng, không thì dòng kia vẫn được dùng để báo giá
      const [old, ...twins] = find(e.productId, key);
      for (const x of twins) {
        await q("DELETE FROM app.product_price WHERE id = $1", [x.id]);
        logs.push([e.productId, "price.delete", { cost: x.cost, ...priceLog(x), via: "grid" }]);
      }
      if (old && e.cost === null) {
        await q("DELETE FROM app.product_price WHERE id = $1", [old.id]);
        logs.push([e.productId, "price.delete", { cost: old.cost, ...priceLog(old), via: "grid" }]);
      } else if (old && e.cost !== null && old.cost !== e.cost) {
        await updateRow(q, "product_price", old.id, { cost: e.cost });
        logs.push([e.productId, "price.update", { from: old.cost, to: e.cost, ...priceLog(old), via: "grid" }]);
      } else if (!old && e.cost !== null) {
        const sibling = serviceOptions(d.products, byId.get(e.productId)!).map((x) => x.id);
        const tpl = std.find((x) => sibling.includes(x.productId) && slotKey(slotOf(x)) === key);
        await insertRow(q, "product_price", {
          productId: e.productId, ...slot, minPax: slot.minPax ?? null, maxPax: slot.maxPax ?? null, cost: e.cost, supplierId: null,
          note: tpl?.note ?? null, contractId: tpl?.contractId ?? null, vatIncluded: tpl?.vatIncluded ?? null,
        });
        logs.push([e.productId, "price.create", { cost: e.cost, ...priceLog(slot), via: "grid" }]);
      }
    }
  });
  for (const [pid, action, detail] of logs) await audit(user.id, "product", pid, action, detail);
  if (logs.length) touch();
  return { ok: true, changed: logs.length };
}

const ColumnSchema = z.object({
  supplierId: z.string().uuid(),
  category: z.enum(["HOTEL", "CRUISE"]),
  from: SlotSchema,
  /** Đổi mùa / ngày của cột · chép sang cột mới (+%) · xoá cột */
  op: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("move"), to: SlotSchema }),
    z.object({ kind: z.literal("copy"), to: SlotSchema, percent: z.number().min(-50, "Từ −50 đến 100").max(100, "Từ −50 đến 100") }),
    z.object({ kind: z.literal("delete") }),
  ]),
});

/** Sửa cả cột khung giá của một khách sạn / tàu trong một lần (đổi ngày cao điểm không phải mở từng phòng) */
export async function editPriceColumn(input: z.input<typeof ColumnSchema>): Promise<{ ok?: true; error?: string; changed?: number }> {
  const user = await requireUser();
  const p = ColumnSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const { supplierId, category, from, op } = p.data;
  const denied = priceEditError(user, { supplierId }, null);
  if (denied) return { error: denied };
  const d = await dbWithCatalog();
  const ids = d.products.filter((x) => x.supplierId === supplierId && x.category === category).map((x) => x.id);
  if (!ids.length) return { error: "NCC chưa có dịch vụ" };
  const fromKey = slotKey(from as PriceSlot), toKey = op.kind === "delete" ? "" : slotKey(op.to as PriceSlot);
  if (toKey === fromKey) return { error: "Khung giá mới giống khung cũ" };
  const logs: [string, string, Record<string, unknown>][] = [];
  const err = await (await sql()).tx(async (q) => {
    const std = (await lockPrices(q, ids)).filter((x) => !x.supplierId), rows = std.filter((x) => slotKey(slotOf(x)) === fromKey);
    if (!rows.length) return "Cột giá này vừa được người khác sửa. Tải lại trang để xem";
    const taken = new Set(std.filter((x) => slotKey(slotOf(x)) === toKey).map((x) => x.productId));
    if (op.kind === "move" && rows.some((x) => taken.has(x.productId))) return "Đã có cột giá đúng khung này";
    if (op.kind === "copy" && op.to.currency !== from.currency) return "Chép giá phải cùng tiền tệ";
    for (const x of rows) {
      if (op.kind === "delete") {
        await q("DELETE FROM app.product_price WHERE id = $1", [x.id]);
        logs.push([x.productId, "price.delete", { cost: x.cost, ...priceLog(x), via: "column" }]);
      } else if (op.kind === "move") {
        await updateRow(q, "product_price", x.id, { season: op.to.season, validFrom: op.to.validFrom, validTo: op.to.validTo, dayType: op.to.dayType });
        logs.push([x.productId, "price.move", { cost: x.cost, ...priceLog({ ...x, ...op.to }), was: priceLog(x) }]);
      } else if (!taken.has(x.productId)) {
        const cost = !op.percent ? x.cost : x.currency === "USD" ? Math.round(x.cost * (100 + op.percent)) / 100 : Math.round((x.cost * (100 + op.percent)) / 100_000) * 1000;
        await insertRow(q, "product_price", {
          productId: x.productId, ...(op.to as PriceSlot), minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, cost, supplierId: null, note: x.note ?? null, contractId: null, vatIncluded: x.vatIncluded ?? null,
        });
        taken.add(x.productId); // ô trùng giá: chỉ chép giá đang dùng (dòng cao hơn đứng trước)
        logs.push([x.productId, "price.create", { cost, ...priceLog(op.to as PriceSlot), via: "column" }]);
      }
    }
    return undefined;
  });
  if (err) return { error: err };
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
    vehicleSeats: seats ?? null, vehicle: seats && from.vehicle ? `${seats} chỗ` : null, km: from.km ?? null, perPax: chosenPerPax(from) ?? null, descriptionEn: from.descriptionEn ?? null,
    active: true,
  };
  const id = await insertRow(q, "product", v);
  for (const l of links.filter((x) => x.productId === from.id && x.active)) {
    await insertRow(q, "supplier_product", { supplierId: l.supplierId, productId: id, preferred: l.preferred, active: true });
  }
  return { product: { ...v, id, region: from.region, supplierId: from.supplierId, km: from.km, vehicleSeats: seats, vehicle: v.vehicle ?? undefined, perPax: chosenPerPax(from), descriptionEn: from.descriptionEn } as Product, existing: false };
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
    out = await createOption(q, d.products, d.supplierProducts, from, label.data);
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

/** Đơn vị giá của tàu trọn chuyến: 1 = giá / khách, 2–4… = giá cả cabin cho bấy nhiêu khách */
export async function setCabinUnit(productId: string, perPax: number): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!Number.isInteger(perPax) || perPax < 1 || perPax > 10) return { error: "Đơn vị giá không hợp lệ" };
  const p = (await dbWithCatalog()).products.find((x) => x.id === productId);
  const denied = priceEditError(user, p, null);
  if (denied) return { error: denied };
  if (p!.category !== "CRUISE" || p!.unit !== "PAX") return { error: "Chỉ chọn được cho tàu tính giá trọn chuyến" };
  await updateRow((await sql()).query, "product", productId, { perPax, updatedAt: new Date() });
  await audit(user.id, "product", productId, "update", { name: p!.name, perPax, was: chosenPerPax(p!) ?? null });
  touch();
  return {};
}

const RoomsSchema = z.object({
  supplierId: z.string().uuid(),
  category: z.enum(["HOTEL", "CRUISE"]),
  slots: z.array(SlotSchema).min(1).max(60),
  /** Tàu trọn chuyến: 1 = giá / khách, 2… = giá / cabin */
  perPax: z.number().int().min(1).max(10).optional(),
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
  for (const r of v.rows) for (const [i, c] of r.costs.entries()) { const low = c === null ? undefined : lowPrice(c, v.slots[i]?.currency); if (low) return { error: `${r.label}: ${low}` }; }
  const [d, cities] = await Promise.all([dbWithCatalog(), citiesData()]);
  const s = d.suppliers.find((x) => x.id === v.supplierId);
  if (!s) return { error: "Không tìm thấy NCC" };
  const rooms = d.products.filter((x) => x.supplierId === s.id && x.category === v.category);
  const like = rooms.find((x) => x.active) ?? rooms[0];
  const city = s.cityId ? cities.find((c) => c.id === s.cityId) : undefined;
  const base = like ? serviceBaseName(like.name, like.optionLabel) : s.name;
  const serviceCode = like?.serviceCode ?? suggestServiceCode(v.category, s.name, d.products.map((x) => x.serviceCode ?? ""));
  const codes = d.products.map((x) => x.code ?? "");
  const unit = roomUnit(v.category, like), fresh = { ...unit, perPax: v.perPax && unit.unit === "PAX" ? v.perPax : unit.perPax };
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
      if (hit && v.perPax && asksCabinUnit(hit) && chosenPerPax(hit) !== v.perPax) await updateRow(q, "product", hit.id, { perPax: v.perPax });
      if (!id) {
        const code = suggestProductCode(serviceCode, r.label, undefined, codes);
        codes.push(code);
        id = await insertRow(q, "product", {
          category: v.category, region: like?.region ?? city?.region ?? null, ...fresh, supplierId: s.id, cityIds: like?.cityIds?.length ? like.cityIds : city ? [city.id] : [],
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
  const denied = priceEditError(user, prod, null) ?? lowPrice(p.data.cost);
  if (denied) return { error: denied };
  const row = priceFor(d.productPrices.filter((x) => x.productId === prod.id), prod.unit, p.data.date, p.data.pax);
  if (!row) return { error: `Chưa có dòng giá áp dụng ngày ${p.data.date.split("-").reverse().join("/")} (đang tính theo giá cũ hoặc chưa có) — nhập giá mới ở Dịch vụ & giá` };
  if (row.currency && row.currency !== "VND") return { error: "Dòng giá đang áp dụng ghi USD — sửa ở Dịch vụ & giá" };
  if (row.cost === p.data.cost) return { ok: true, season: row.season };
  await updateRow((await sql()).query, "product_price", row.id, { cost: p.data.cost });
  await audit(user.id, "product", prod.id, "price.update", { from: row.cost, to: p.data.cost, ...priceLog(row), via: "quote" });
  touch();
  return { ok: true, season: row.season };
}
