"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { audit, db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { syncTransportCatalog, transportData } from "@/lib/data/transport";
import { REGIONS } from "@/lib/domain/catalog";
import { ROUTE_CODE_RE, ROUTE_KINDS, suggestRouteCode } from "@/lib/domain/transport";
import { canEditSupplierRates, canManageCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");
const errors = (e: z.ZodError) => ({ fieldErrors: Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message])) });
const opt = z.string().trim().max(2000).transform((v) => v || null);
const region = z.union([z.literal("").transform(() => null), z.enum(REGIONS)]);
const optNum = (max: number) => z.union([z.literal("").transform(() => null), z.coerce.number().min(0).max(max)]);
const tri = z.enum(["", "yes", "no"]).transform((v) => (v === "" ? null : v === "yes"));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");

const RouteSchema = z.object({
  code: z.string().trim().toUpperCase().max(40).transform((v) => v || ""),
  name: z.string().trim().min(1, "Nhập tên tuyến").max(200),
  nameEn: opt,
  region,
  kind: z.enum(ROUTE_KINDS),
  days: optNum(60),
  km: z.union([z.literal("").transform(() => null), z.coerce.number().positive("Km phải > 0").max(20_000)]),
  aliases: z.string().trim().max(2000).transform((v) => [...new Set(v.split(/[,\n;]/).map((x) => x.trim()).filter(Boolean))]),
  note: opt,
  sort: z.union([z.literal("").transform(() => 0), z.coerce.number().int().min(0).max(100_000)]),
  active: z.enum(["on"]).optional(),
});

/** Thêm / sửa tuyến xe (Quản lý / Quản trị) — sinh lại dịch vụ xe */
export async function saveRoute(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageCatalog(user)) return { error: "Chỉ Quản lý hoặc Admin được sửa tuyến xe" };
  const p = RouteSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const v = { ...p.data, code: p.data.code || suggestRouteCode(p.data.name), active: p.data.active === "on", cityIds: form.getAll("cityIds").map(String).filter(Boolean) };
  if (!ROUTE_CODE_RE.test(v.code)) return { fieldErrors: { code: "Mã 2–40 ký tự: chữ in, số, dấu -" } };
  const { routes } = await transportData();
  if (routes.some((r) => r.id !== id && r.code.toUpperCase() === v.code)) return { fieldErrors: { code: "Mã đã dùng cho tuyến khác" } };
  const s = await sql();
  const rid = await s.tx(async (q) => {
    let rid = id;
    if (id) {
      if (!routes.some((r) => r.id === id)) throw new Error("Không tìm thấy tuyến");
      await updateRow(q, "transport_route", id, { ...v, updatedAt: new Date().toISOString() });
    } else rid = await insertRow(q, "transport_route", v);
    await syncTransportCatalog(q);
    return rid!;
  });
  await audit(user.id, "transport_route", rid, id ? "update" : "create", { code: v.code, km: v.km });
  touch();
  return { ok: true };
}

const TariffSchema = z.object({
  supplierId: z.string().uuid("Chọn nhà xe"),
  name: z.string().trim().min(1, "Nhập tên biểu giá").max(200),
  region,
  validFrom: date,
  validTo: date,
  preferred: z.enum(["on"]).optional(),
  vatIncluded: tri,
  tollIncluded: tri,
  overnightIncluded: tri,
  overnightFee: optNum(1e9),
  overtimeFeeHour: optNum(1e9),
  nightFee: optNum(1e9),
  holidayPct: optNum(200),
  mountainPct: optNum(200),
  note: opt,
  active: z.enum(["on"]).optional(),
});

/** Thêm / sửa thông tin biểu giá (Ops Manager / Quản lý / Quản trị); thêm mới → mở trang biểu giá */
export async function saveTariff(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canEditSupplierRates(user)) return { error: "Chỉ Ops Manager, Quản lý hoặc Admin được sửa biểu giá xe" };
  const p = TariffSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  if (p.data.validTo < p.data.validFrom) return { fieldErrors: { validTo: "Ngày kết thúc trước ngày bắt đầu" } };
  if (!(await db()).suppliers.some((s) => s.id === p.data.supplierId)) return { fieldErrors: { supplierId: "Không tìm thấy nhà xe" } };
  const v = { ...p.data, preferred: p.data.preferred === "on", active: p.data.active === "on" };
  const { tariffs } = await transportData();
  if (id && !tariffs.some((t) => t.id === id)) return { error: "Không tìm thấy biểu giá" };
  const s = await sql();
  const tid = await s.tx(async (q) => {
    // 1 nhà xe ưu tiên / miền: bỏ ưu tiên biểu giá khác cùng miền
    if (v.preferred && v.active) {
      await q("UPDATE app.transport_tariff SET preferred = false WHERE preferred AND coalesce(region, '') = coalesce($1, '') AND id IS DISTINCT FROM $2", [v.region, id ?? null]);
    }
    let tid = id;
    if (id) await updateRow(q, "transport_tariff", id, { ...v, updatedAt: new Date().toISOString() });
    else tid = await insertRow(q, "transport_tariff", v);
    await syncTransportCatalog(q);
    return tid!;
  });
  await audit(user.id, "transport_tariff", tid, id ? "update" : "create", { name: v.name, preferred: v.preferred, active: v.active });
  touch();
  if (!id) redirect(`/transport/tariffs/${tid}`);
  return { ok: true };
}

const GridSchema = z.object({
  updatedAt: z.string(),
  rates: z.array(z.object({ vehicleTypeId: z.string().uuid(), perKm: z.number().positive().max(1e7) })).max(50),
  kms: z.array(z.object({ routeId: z.string().uuid(), km: z.number().positive().max(20_000) })).max(5000),
  prices: z.array(z.object({ routeId: z.string().uuid(), vehicleTypeId: z.string().uuid(), price: z.number().min(0).max(1e11) })).max(20_000),
});
export type TariffGridInput = z.input<typeof GridSchema>;

/** Lưu đơn giá/km + km riêng + giá trọn của 1 biểu giá (thay toàn bộ), rồi sinh lại giá danh mục */
export async function saveTariffGrid(tariffId: string, input: TariffGridInput): Promise<{ error?: string; ok?: boolean; updatedAt?: string; synced?: { products: number; prices: number } }> {
  const user = await requireUser();
  if (!canEditSupplierRates(user)) return { error: "Chỉ Ops Manager, Quản lý hoặc Admin được sửa biểu giá xe" };
  const p = GridSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const { tariffs } = await transportData();
  const t = tariffs.find((x) => x.id === tariffId);
  if (!t) return { error: "Không tìm thấy biểu giá" };
  if (t.updatedAt !== p.data.updatedAt) return { error: "Biểu giá vừa được người khác lưu. Tải lại trang để xem bản mới nhất." };
  const v = p.data;
  const s = await sql();
  const synced = await s.tx(async (q) => {
    await q("DELETE FROM app.transport_tariff_rate WHERE tariff_id = $1", [tariffId]);
    await q("DELETE FROM app.transport_tariff_km WHERE tariff_id = $1", [tariffId]);
    await q("DELETE FROM app.transport_tariff_price WHERE tariff_id = $1", [tariffId]);
    if (v.rates.length)
      await q("INSERT INTO app.transport_tariff_rate (tariff_id, vehicle_type_id, per_km) SELECT $1, x.v, x.p FROM unnest($2::uuid[], $3::numeric[]) AS x(v, p)",
        [tariffId, v.rates.map((r) => r.vehicleTypeId), v.rates.map((r) => r.perKm)]);
    if (v.kms.length)
      await q("INSERT INTO app.transport_tariff_km (tariff_id, route_id, km) SELECT $1, x.r, x.k FROM unnest($2::uuid[], $3::numeric[]) AS x(r, k)",
        [tariffId, v.kms.map((r) => r.routeId), v.kms.map((r) => r.km)]);
    if (v.prices.length)
      await q("INSERT INTO app.transport_tariff_price (tariff_id, route_id, vehicle_type_id, price) SELECT $1, x.r, x.v, x.p FROM unnest($2::uuid[], $3::uuid[], $4::numeric[]) AS x(r, v, p)",
        [tariffId, v.prices.map((r) => r.routeId), v.prices.map((r) => r.vehicleTypeId), v.prices.map((r) => r.price)]);
    await q("UPDATE app.transport_tariff SET updated_at = CURRENT_TIMESTAMP WHERE id = $1", [tariffId]);
    return syncTransportCatalog(q);
  });
  await audit(user.id, "transport_tariff", tariffId, "update_grid", { rates: v.rates.length, kms: v.kms.length, prices: v.prices.length });
  touch();
  const fresh = await s.query<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.transport_tariff WHERE id = $1`, [tariffId]);
  return { ok: true, updatedAt: fresh[0]?.u, synced: synced ? { products: synced.products, prices: synced.prices } : undefined };
}

/** Sinh lại dịch vụ xe + giá từ biểu giá (sau khi nạp dữ liệu bằng SQL / sửa tay) */
export async function resyncTransport(): Promise<{ error?: string; products?: number; prices?: number }> {
  const user = await requireUser();
  if (!canEditSupplierRates(user)) return { error: "Không có quyền" };
  const s = await sql();
  const r = await s.tx((q) => syncTransportCatalog(q));
  await audit(user.id, "transport_tariff", undefined, "resync", r ?? {});
  touch();
  return { products: r?.products, prices: r?.prices };
}
