import { beforeAll, describe, expect, it, vi } from "vitest";

/** Giá xe: số gõ kiểu Việt, tuyến chưa có đơn giá miền, đổi cách tính, biểu giá nhiều kỳ, giá tự sinh không sửa tay (rà 12/2026) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { deletePrice, savePrice, saveProduct } from "@/app/actions/catalog";
import { setCatalogCostFromQuote, setGridPrices } from "@/app/actions/catalog-grid";
import { linkSupplierProduct, setPreferredSupplier, setYearCost, unlinkSupplierProduct } from "@/app/actions/rates";
import { copyTariff, saveRoute, saveTariff, saveTariffGrid, saveTollSegment, saveTransportStd } from "@/app/actions/transport";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
let admin = "", v7 = "", v16 = "";
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const id = async (t: string, p: unknown[] = []) => (await q<{ id: string }>(`${t} RETURNING id`, p))[0].id;
const tariffForm = (supplierId: string, o: Record<string, string> = {}) => fd({ supplierId, name: "Bảng giá 2027", region: "PHU_QUOC", validFrom: "2027-01-01", validTo: "2027-12-31", vatIncluded: "no", tollIncluded: "", overnightIncluded: "", overnightFee: "350.000", overtimeFeeHour: "80k", nightFee: "", holidayPct: "30", mountainPct: "7,5", note: "", active: "on", preferred: "on", ...o });
const make = async (form: FormData) => { try { return await as(() => saveTariff(undefined, {}, form)); } catch (e) { return String(e).match(/tariff=([\w-]+)/)![1]; } };
const route = (name: string, o: Record<string, string> = {}) => fd({ code: "", name, nameEn: "", region: "PHU_QUOC", kind: "DAY", days: "", km: "25,5", maxSeats: "", aliases: "", note: "", active: "on", ...o });
const routeId = async (name: string) => (await q<{ id: string }>("SELECT id FROM app.transport_route WHERE name = $1", [name]))[0].id;
const stdOf = async (rid: string) => Object.fromEntries((await q<{ code: string; cost: number }>(
  `SELECT v.code, pp.cost::float8 AS cost FROM app.product p JOIN app.vehicle_type v ON v.id = p.vehicle_type_id JOIN app.product_price pp ON pp.product_id = p.id AND pp.std_auto WHERE p.transport_route_id = $1 AND p.active`, [rid])).map((r) => [r.code, r.cost]));

beforeAll(async () => {
  admin = (await db()).users.find((u) => u.role === "ADMIN")!.id;
  const vs = await q<{ id: string; code: string }>("SELECT id, code FROM app.vehicle_type");
  v7 = vs.find((v) => v.code === "V7")!.id; v16 = vs.find((v) => v.code === "V16")!.id;
}, 120_000);

describe("số trong biểu giá đọc kiểu Việt", () => {
  it("phụ phí 350.000, 80k, 7,5%; gõ thiếu số 0 thì báo ở ô", async () => {
    const s = await id("INSERT INTO app.supplier (name) VALUES ('ZZ Xe A')");
    const t = await make(tariffForm(s));
    expect((await q("SELECT overnight_fee::float8 a, overtime_fee_hour::float8 b, mountain_pct::float8 c, holiday_pct::float8 d, night_fee e FROM app.transport_tariff WHERE id = $1", [t as string]))[0]).toEqual({ a: 350_000, b: 80_000, c: 7.5, d: 30, e: null });
    expect(await as(() => saveTariff(t as string, {}, tariffForm(s, { overnightFee: "350" })))).toEqual({ fieldErrors: { overnightFee: expect.stringContaining("350.000") } });
    expect(await as(() => saveTollSegment(undefined, {}, fd({ code: "ZZ-CT", name: "ZZ cao tốc", region: "", km: "80,5", priceC1: "35.000", priceC2: "", priceC3: "1,2tr", note: "", sort: "", active: "on" })))).toEqual({ ok: true });
    expect((await q("SELECT km::float8 km, price_c1::int c1, price_c2::int c2, price_c3::int c3 FROM app.toll_segment WHERE code = 'ZZ-CT'"))[0]).toEqual({ km: 80.5, c1: 35_000, c2: 0, c3: 1_200_000 });
  });
});

describe("định mức tuyến", () => {
  it("miền chưa có đơn giá/km: gõ thẳng giá trọn được; Đổi sang giá trọn khi chưa có giá thì báo, không nói Đã lưu", async () => {
    await q("DELETE FROM app.transport_std_rate WHERE region = 'PHU_QUOC'");
    expect(await as(() => saveRoute(undefined, {}, route("ZZ Bãi Sao")))).toEqual({ ok: true });
    const rid = await routeId("ZZ Bãi Sao");
    expect(Number((await q<{ km: string }>("SELECT km FROM app.transport_route WHERE id = $1", [rid]))[0].km)).toBe(25.5);
    expect(await as(() => saveTransportStd({ kind: "toFixed", routeId: rid }))).toEqual({ error: expect.stringContaining("chưa có giá") });
    expect(await as(() => saveTransportStd({ kind: "price", routeId: rid, vehicleTypeId: v7, value: 700_000 }))).toEqual({ ok: true });
    expect(await stdOf(rid)).toEqual({ V7: 700_000 });
    expect(await as(() => saveTransportStd({ kind: "price", routeId: rid, vehicleTypeId: v7, value: 700 }))).toHaveProperty("error");
    expect(await as(() => saveTransportStd({ kind: "rate", region: "PHU_QUOC", vehicleTypeId: v7, value: 20_000 }))).toEqual({ ok: true });
    expect(await as(() => saveTransportStd({ kind: "byKm", routeId: rid }))).toEqual({ ok: true });
    expect(await stdOf(rid)).toEqual({ V7: 510_000 });
  });
  it("Thứ tự ở bảng tính giá sửa ở tuyến: ghi cho mọi loại xe, trống = không hiện sẵn", async () => {
    const rid = await routeId("ZZ Bãi Sao"), sorts = async () => (await q<{ s: number | null }>("SELECT DISTINCT quote_sort AS s FROM app.product WHERE transport_route_id = $1", [rid])).map((r) => r.s);
    expect((await sorts())[0]).toBeGreaterThan(0);
    await as(() => saveRoute(rid, {}, route("ZZ Bãi Sao", { quoteSort: "" })));
    expect(await sorts()).toEqual([null]);
    await as(() => saveRoute(rid, {}, route("ZZ Bãi Sao", { quoteSort: "35" })));
    expect(await sorts()).toEqual([35]);
  });
});

describe("biểu giá nhiều kỳ", () => {
  it("bảng giá năm sau của nhà xe ưu tiên không làm mất ưu tiên năm nay; nhà xe khác được chọn thì mất; mỗi dịch vụ vẫn 1 nhà xe ưu tiên", async () => {
    const [a, b] = [await id("INSERT INTO app.supplier (name) VALUES ('ZZ Xe B')"), await id("INSERT INTO app.supplier (name) VALUES ('ZZ Xe C')")];
    const t1 = await make(tariffForm(a, { name: "Bảng giá 2027" })) as string;
    const rid = await routeId("ZZ Bãi Sao"), at = async (t: string) => (await q<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.transport_tariff WHERE id = $1`, [t]))[0].u;
    const stamp = await at(t1);
    expect(await as(() => saveTariffGrid(t1, { updatedAt: stamp, rates: [{ vehicleTypeId: v7, perKm: 21_000 }], kms: [{ routeId: rid, km: 30.5 }], prices: [{ routeId: rid, vehicleTypeId: v16, price: 955_000 }] }))).toMatchObject({ ok: true });
    // Người thứ hai bấm Lưu với mốc cũ
    expect(await as(() => saveTariffGrid(t1, { updatedAt: stamp, rates: [], kms: [], prices: [] }))).toEqual({ error: expect.stringContaining("người khác lưu") });
    expect(await as(() => copyTariff(t1, {}, fd({ name: "Trùng", validFrom: "2027-06-01", validTo: "2028-12-31", percent: "0" })))).toEqual({ error: expect.stringContaining("Trùng thời gian") });
    await expect(as(() => copyTariff(t1, {}, fd({ name: "Bảng giá 2028", validFrom: "2028-01-01", validTo: "2028-12-31", percent: "10" })))).rejects.toThrow(/REDIRECT/);
    const pref = async () => (await q<{ name: string }>("SELECT name FROM app.transport_tariff WHERE region = 'PHU_QUOC' AND preferred ORDER BY name")).map((r) => r.name);
    expect(await pref()).toEqual(["Bảng giá 2027", "Bảng giá 2028"]);
    const t2 = (await q<{ id: string }>("SELECT id FROM app.transport_tariff WHERE name = 'Bảng giá 2028'"))[0].id;
    expect((await q("SELECT r.per_km::int r, k.km::float8 k, p.price::int p, t.overnight_fee::int f FROM app.transport_tariff t JOIN app.transport_tariff_rate r ON r.tariff_id = t.id JOIN app.transport_tariff_km k ON k.tariff_id = t.id JOIN app.transport_tariff_price p ON p.tariff_id = t.id WHERE t.id = $1", [t2]))[0]).toEqual({ r: 23_100, k: 30.5, p: 1_051_000, f: 350_000 });
    await make(tariffForm(b, { name: "C 2027" }));
    expect(await pref()).toEqual(["C 2027"]);
    expect(await q("SELECT product_id FROM app.supplier_product WHERE preferred AND active GROUP BY 1 HAVING count(*) > 1")).toEqual([]);
  });
});

describe("giá xe tự sinh không sửa tay được ở đường nào", () => {
  it("xoá / sửa giá, gắn NCC, NCC ưu tiên đều bị từ chối; Sửa dịch vụ chỉ nhận phần tiếng Anh", async () => {
    const [x] = await q<{ pid: string; price: string; link: string; sup: string }>(
      `SELECT p.id AS pid, pp.id AS price, sp.id AS link, sp.supplier_id AS sup FROM app.product p JOIN app.product_price pp ON pp.product_id = p.id AND pp.std_auto JOIN app.supplier_product sp ON sp.product_id = p.id WHERE p.transport_route_id IS NOT NULL AND p.active LIMIT 1`);
    const slot = { season: "PEAK" as const, validFrom: "2027-01-01", validTo: "2027-01-31", dayType: "ALL" as const, paxType: "ALL" as const, currency: "VND" as const };
    const no = { error: expect.any(String) };
    expect(await as(() => deletePrice(x.pid, x.price))).toEqual(no);
    expect(await as(() => savePrice(x.pid, x.price, {}, fd({ season: "NORMAL", dayType: "ALL", validFrom: "2027-01-01", validTo: "2027-12-31", minPax: "", maxPax: "", note: "", cost: "900.000" })))).toEqual(no);
    expect(await as(() => setGridPrices([{ productId: x.pid, slot, cost: 900_000 }]))).toEqual(no);
    expect(await as(() => setCatalogCostFromQuote({ productId: x.pid, date: "2027-03-01", pax: 4, cost: 900_000 }))).toEqual(no);
    expect(await as(() => setYearCost({ productId: x.pid, supplierId: x.sup, cost: 900_000 }))).toEqual(no);
    expect(await as(() => linkSupplierProduct({ supplierId: x.sup, productId: x.pid, preferred: true }))).toEqual(no);
    expect(await as(() => setPreferredSupplier(x.link, true))).toEqual(no);
    expect(await as(() => unlinkSupplierProduct(x.link))).toEqual(no);
    const was = (await q("SELECT name, active, rule_note, quote_sort FROM app.product WHERE id = $1", [x.pid]))[0];
    expect(await as(() => saveProduct(x.pid, {}, fd({ nameEn: "Private car", descriptionEn: "", ruleNote: "tay", name: "Tên khác" })))).toMatchObject({ ok: true });
    expect((await q("SELECT name, active, rule_note, quote_sort FROM app.product WHERE id = $1", [x.pid]))[0]).toEqual(was);
  });
});

describe("hai người lưu cùng lúc", () => {
  it("giá xe tự sinh không nhân đôi; lưu biểu giá cùng một mốc thì chỉ một người được", async () => {
    const [r] = await q<{ id: string }>("SELECT id FROM app.transport_route WHERE active AND km IS NOT NULL ORDER BY code LIMIT 1");
    await as(() => Promise.all([220, 221, 222, 223].map((km) => saveTransportStd({ kind: "km", routeId: r.id, value: km }))));
    expect(await q("SELECT product_id FROM app.product_price WHERE std_auto GROUP BY product_id HAVING count(*) > 1")).toEqual([]);
    const [t] = await q<{ id: string; u: string }>(`SELECT id, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.transport_tariff WHERE active LIMIT 1`);
    const save = () => saveTariffGrid(t.id, { updatedAt: t.u, rates: [{ vehicleTypeId: v7, perKm: 9_000 }], kms: [], prices: [] });
    const out = await as(() => Promise.all([save(), save(), save()]));
    expect(out.filter((x) => x.ok)).toHaveLength(1);
    expect(out.filter((x) => x.error?.includes("người khác"))).toHaveLength(2);
  });
});
