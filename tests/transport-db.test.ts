import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Biểu giá nhà xe → dịch vụ xe + giá (db/0148, app.sync_transport_catalog) */
let db: PGlite;
const one = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows[0];
const id = async (q: string, p: unknown[] = []) => (await one<{ id: string }>(q + " RETURNING id", p)).id;
const veh: Record<string, string> = {};
let supA: string, supB: string, tA: string, tB: string, rX: string, rY: string, rZ: string;

const sync = () => one<{ r: { products: number; prices: number } }>("SELECT app.sync_transport_catalog() AS r");
const price = async (route: string, vcode: string, supplier: string | null) =>
  (await db.query<{ cost: string; note: string }>(
    `SELECT pp.cost, pp.note FROM app.product_price pp JOIN app.product p ON p.id = pp.product_id
     WHERE p.transport_route_id = $1 AND p.vehicle_type_id = $2 AND pp.supplier_id IS NOT DISTINCT FROM $3`,
    [route, veh[vcode], supplier],
  )).rows.map((x) => ({ cost: Number(x.cost), note: x.note }));

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  for (const r of (await db.query<{ id: string; code: string }>("SELECT id, code FROM app.vehicle_type")).rows) veh[r.code] = r.id;
  supA = await id("INSERT INTO app.supplier (name, code) VALUES ('Nhà xe A', 'NX-A')");
  supB = await id("INSERT INTO app.supplier (name, code) VALUES ('Nhà xe B', 'NX-B')");
  rX = await id("INSERT INTO app.transport_route (code, name, region, km, kind) VALUES ('HN-APT', 'Đón sân bay HN', 'NORTH', 100, 'TRANSFER')");
  rY = await id("INSERT INTO app.transport_route (code, name, region, km) VALUES ('HN-NB-HN', 'Hà Nội - Ninh Bình - Hà Nội', 'NORTH', 280)");
  rZ = await id("INSERT INTO app.transport_route (code, name, region, km) VALUES ('DN-BANA', 'Đà Nẵng - Bà Nà', 'CENTRAL', 100)");
  tA = await id("INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to, preferred) VALUES ($1, 'A 2027', 'NORTH', '2027-01-01', '2027-12-31', true)", [supA]);
  tB = await id("INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to) VALUES ($1, 'B 2027', 'NORTH', '2027-01-01', '2027-12-31')", [supB]);
  await db.query("INSERT INTO app.transport_tariff_rate VALUES ($1, $2, 6400), ($1, $3, 6800)", [tA, veh.V7, veh.V16]);
  await db.query("INSERT INTO app.transport_tariff_rate VALUES ($1, $2, 7000)", [tB, veh.V16]);
  await db.query("INSERT INTO app.transport_tariff_km VALUES ($1, $2, 300)", [tB, rY]);
  await db.query("INSERT INTO app.transport_tariff_price VALUES ($1, $2, $3, 600000)", [tB, rX, veh.V16]);
}, 60_000);

describe("đồng bộ biểu giá nhà xe → danh mục", () => {
  it("sinh dịch vụ tuyến × loại xe có giá; tuyến khác miền không tính theo km", async () => {
    await sync();
    const ps = (await db.query<{ code: string; service_code: string; option_label: string; vehicle_seats: number | null; active: boolean }>(
      "SELECT code, service_code, option_label, vehicle_seats, active FROM app.product WHERE transport_route_id IS NOT NULL ORDER BY code")).rows;
    expect(ps.map((p) => p.code)).toEqual(["TRN-HN-APT-V16", "TRN-HN-APT-V7", "TRN-HN-NB-HN-V16", "TRN-HN-NB-HN-V7"]);
    expect(ps[0]).toMatchObject({ service_code: "HN-APT", option_label: "16 chỗ", vehicle_seats: 16, active: true });
  });

  it("giá NCC: km × đơn giá, km riêng của nhà xe, giá trọn ưu tiên hơn km", async () => {
    expect(await price(rX, "V7", supA)).toEqual([{ cost: 640000, note: "100 km × 6400đ/km" }]);
    expect(await price(rY, "V16", supB)).toEqual([{ cost: 2100000, note: "300 km × 7000đ/km" }]);
    expect(await price(rX, "V16", supB)).toEqual([{ cost: 600000, note: "Giá trọn" }]);
  });

  it("giá chuẩn = nhà xe ưu tiên của miền, kể cả khi đắt hơn", async () => {
    expect(await price(rX, "V16", null)).toEqual([{ cost: 680000, note: "Nhà xe ưu tiên: Nhà xe A · 100 km × 6800đ/km" }]);
    const pref = await one<{ name: string }>(
      `SELECT s.name FROM app.supplier_product sp JOIN app.supplier s ON s.id = sp.supplier_id JOIN app.product p ON p.id = sp.product_id
       WHERE p.code = 'TRN-HN-APT-V16' AND sp.preferred`);
    expect(pref?.name).toBe("Nhà xe A");
  });

  it("không có nhà xe ưu tiên → giá thấp nhất; sửa đơn giá thì mọi tuyến cập nhật", async () => {
    await db.query("UPDATE app.transport_tariff SET preferred = false WHERE id = $1", [tA]);
    await db.query("UPDATE app.transport_tariff_rate SET per_km = 5000 WHERE tariff_id = $1 AND vehicle_type_id = $2", [tA, veh.V16]);
    await sync();
    expect(await price(rX, "V16", null)).toEqual([{ cost: 500000, note: "Giá thấp nhất: Nhà xe A · 100 km × 5000đ/km" }]);
    expect(await price(rY, "V16", supA)).toEqual([{ cost: 1400000, note: "280 km × 5000đ/km" }]);
  });

  it("ngưng biểu giá → dịch vụ không còn giá chuyển Ngưng, giá cũ bị xoá", async () => {
    await db.query("UPDATE app.transport_tariff SET active = false WHERE id = $1", [tA]);
    await sync();
    const v7 = await one<{ active: boolean }>("SELECT active FROM app.product WHERE code = 'TRN-HN-APT-V7'");
    expect(v7.active).toBe(false);
    expect(await price(rX, "V7", supA)).toEqual([]);
    expect(await price(rX, "V16", null)).toEqual([{ cost: 600000, note: "Giá thấp nhất: Nhà xe B · Giá trọn" }]);
    expect(rZ).toBeTruthy();
  });

  it("2 nhà xe cùng giá thấp nhất → chỉ 1 dòng giá chuẩn", async () => {
    await db.query("UPDATE app.transport_tariff SET active = true WHERE id = $1", [tA]);
    await db.query("INSERT INTO app.transport_tariff_price VALUES ($1, $2, $3, 600000)", [tA, rX, veh.V16]);
    await sync();
    expect(await price(rX, "V16", null)).toHaveLength(1);
  });
});

describe("định mức xe cho bảng tính giá (db/0158 + 0159)", () => {
  it("giá chuẩn = km × đơn giá miền; giá trọn / đơn giá riêng của tuyến ưu tiên hơn; giá nhà xe giữ nguyên", async () => {
    await db.query("INSERT INTO app.transport_std_rate VALUES ('CENTRAL', $1, 5000), ('CENTRAL', $2, 6000), ('CENTRAL', $3, 7000)", [veh.V7, veh.V16, veh.V29]);
    await db.query("INSERT INTO app.transport_std_price (route_id, vehicle_type_id, per_km) VALUES ($1, $2, 4000)", [rZ, veh.V7]);
    const rF = await id("INSERT INTO app.transport_route (code, name, region, max_seats) VALUES ('SP-CATCAT', 'Cát Cát', 'NORTH', 16)");
    await db.query("INSERT INTO app.transport_std_price (route_id, vehicle_type_id, price) VALUES ($1, $2, 100000), ($1, $3, 200000), ($1, $4, 300000)", [rF, veh.V7, veh.V16, veh.V29]);
    const before = await price(rX, "V7", supA);
    await sync();
    expect((await price(rZ, "V16", null))[0]).toMatchObject({ cost: 600000, note: "Định mức: 100 km × 6000đ/km" });
    expect((await price(rZ, "V7", null))[0].cost).toBe(400000);
    expect((await price(rF, "V16", null))[0].cost).toBe(200000);
    // quá số chỗ tối đa → không có dịch vụ
    expect(await price(rF, "V29", null)).toEqual([]);
    expect(await price(rX, "V7", supA)).toEqual(before);
  });
  it("chạy lại không nhân đôi giá", async () => {
    await sync();
    expect(await price(rZ, "V16", null)).toHaveLength(1);
  });
  it("chưa có định mức: biểu rẻ nhất hết hạn thì khoảng sau lấy biểu còn hiệu lực, không mất giá", async () => {
    const r = await id("INSERT INTO app.transport_route (code, name, region, km) VALUES ('PQ-TEST', 'Tuyến Phú Quốc', 'PHU_QUOC', 100)");
    const t = (from: string, to: string, name: string) => id("INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to, night_fee) VALUES ($1, $2, 'PHU_QUOC', $3, $4, $5)", [supA, name, from, to, name === "cũ" ? 100000 : 150000]);
    const old = await t("2025-01-01", "2026-06-30", "cũ"), now = await t("2026-01-01", "2027-12-31", "mới");
    await db.query("INSERT INTO app.transport_tariff_rate VALUES ($1, $3, 9000), ($2, $3, 10000)", [old, now, veh.V7]);
    await sync();
    const spans = async (where: string, p: unknown[]) => (await db.query<{ f: string; t: string; cost: string }>(
      `SELECT to_char(pp.valid_from, 'YYYY-MM-DD') f, to_char(pp.valid_to, 'YYYY-MM-DD') t, pp.cost FROM app.product_price pp JOIN app.product p ON p.id = pp.product_id WHERE pp.supplier_id IS NULL AND ${where} ORDER BY 1`, p)).rows.map((x) => [x.f, x.t, Number(x.cost)]);
    expect(await spans("p.transport_route_id = $1 AND p.vehicle_type_id = $2", [r, veh.V7])).toEqual([["2025-01-01", "2026-06-30", 900000], ["2026-07-01", "2027-12-31", 1000000]]);
    expect(await spans("p.transport_fee = 'NIGHT' AND p.region = 'PHU_QUOC'", [])).toEqual([["2025-01-01", "2026-06-30", 100000], ["2026-07-01", "2027-12-31", 150000]]);
  });
  it("nhập sheet Xe: sửa km, tạo tuyến giá trọn → có giá ngay và hiện ở bảng tính giá", async () => {
    vi.mock("server-only", () => ({}));
    const { writeRoutes } = await import("@/lib/import/catalog-template-write");
    const q = (async (text: string, params?: unknown[]) => (await db.query(text, params)).rows) as import("@/lib/data/sql").Query;
    await writeRoutes(q, [{ id: rZ, name: "Đà Nẵng - Bà Nà", km: 120, prices: [] }, { name: "Tuyến mẫu mới", region: "NORTH", maxSeats: 16, prices: [{ vehicleTypeId: veh.V16, price: 210000 }] }], ["TUYEN-MAU-MOI"]);
    expect((await price(rZ, "V16", null))[0].cost).toBe(720000);
    const r = await one<{ id: string; code: string }>("SELECT id, code FROM app.transport_route WHERE name = 'Tuyến mẫu mới'");
    expect(r.code).toBe("TUYEN-MAU-MOI-2");
    expect((await price(r.id, "V16", null))[0].cost).toBe(210000);
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM app.product WHERE transport_route_id = $1 AND quote_sort IS NULL", [r.id])).n).toBe(0);
  });
});
