import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/** Xe GĐ2: cao tốc, lưu đêm, miền núi, lễ tết, dịch vụ phụ phí (db/0149) */
let db: PGlite;
const one = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows[0];
const id = async (q: string, p: unknown[] = []) => (await one<{ id: string }>(q + " RETURNING id", p)).id;
const veh: Record<string, string> = {};
let sup: string, t: string, rSapa: string, rApt: string;

const prices = async (route: string, vcode: string, supplier: string | null) =>
  (await db.query<{ cost: string; season: string; vf: string; vt: string; note: string }>(
    `SELECT pp.cost, pp.season, to_char(pp.valid_from, 'YYYY-MM-DD') vf, to_char(pp.valid_to, 'YYYY-MM-DD') vt, pp.note
     FROM app.product_price pp JOIN app.product p ON p.id = pp.product_id
     WHERE p.transport_route_id = $1 AND p.vehicle_type_id = $2 AND pp.supplier_id IS NOT DISTINCT FROM $3 ORDER BY pp.season DESC, pp.valid_from`,
    [route, veh[vcode], supplier],
  )).rows.map((x) => ({ cost: Number(x.cost), season: x.season, from: x.vf, to: x.vt, note: x.note }));

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  for (const r of (await db.query<{ id: string; code: string }>("SELECT id, code FROM app.vehicle_type")).rows) veh[r.code] = r.id;
  await db.query("UPDATE app.transport_holiday SET active = false");
  await db.query("INSERT INTO app.transport_holiday (name, date_from, date_to, kind) VALUES ('Tết', '2027-02-04', '2027-02-11', 'TET')");
  sup = await id("INSERT INTO app.supplier (name, code) VALUES ('Nhà xe K', 'NX-K')");
  rSapa = await id("INSERT INTO app.transport_route (code, name, region, km, kind, days, mountain) VALUES ('HN-SP-HN-3D', 'HN - Sapa - HN 3 ngày', 'NORTH', 1000, 'MULTI_DAY', 3, true)");
  rApt = await id("INSERT INTO app.transport_route (code, name, region, km, kind) VALUES ('HN-APT', 'Đón sân bay', 'NORTH', 100, 'TRANSFER')");
  const seg = await id("INSERT INTO app.toll_segment (code, name, price_c1, price_c2, price_c3) VALUES ('HN-LC', 'Nội Bài - Lào Cai', 360000, 540000, 712000)");
  await db.query("INSERT INTO app.transport_route_toll VALUES ($1, $2, 2)", [rSapa, seg]);
  t = await id(`INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to, preferred, toll_included, overnight_included,
    overnight_fee, night_fee, holiday_pct, mountain_pct) VALUES ($1, 'K 2027', 'NORTH', '2027-01-01', '2027-12-31', true, false, false, 300000, 200000, 20, 15)`, [sup]);
  await db.query("INSERT INTO app.transport_tariff_rate VALUES ($1, $2, 6400), ($1, $3, 6800)", [t, veh.V7, veh.V16]);
  await db.query("INSERT INTO app.transport_tariff_price VALUES ($1, $2, $3, 600000)", [t, rApt, veh.V16]);
  await db.query("SELECT app.sync_transport_catalog()");
}, 60_000);

describe("phụ phí xe tính sẵn vào giá danh mục", () => {
  it("theo km: + miền núi %, + cao tốc theo hạng xe × lượt, + lưu đêm × (số ngày − 1)", async () => {
    // 1000 × 6800 = 6.800.000; miền núi 15% = 1.020.000; cao tốc hạng 2 × 2 = 1.080.000; lưu đêm 2 × 300.000 = 600.000
    const [normal] = (await prices(rSapa, "V16", sup)).filter((p) => p.season === "NORMAL");
    expect(normal.cost).toBe(6_800_000 + 1_020_000 + 1_080_000 + 600_000);
    expect(normal.note).toBe("1000 km × 6800đ/km + miền núi 1020000 + cao tốc 1080000 + lưu đêm 2 đêm 600000");
    const [v7] = (await prices(rSapa, "V7", sup)).filter((p) => p.season === "NORMAL");
    expect(v7.cost).toBe(6_400_000 + 960_000 + 720_000 + 600_000);
  });

  it("lễ tết: dòng giá mùa Tết trong khoảng ngày lễ, + % trên phần xe (không tính cao tốc / lưu đêm)", async () => {
    const tet = (await prices(rSapa, "V16", sup)).find((p) => p.season === "TET")!;
    expect(tet).toMatchObject({ from: "2027-02-04", to: "2027-02-11" });
    expect(tet.cost).toBe(9_500_000 + Math.round((6_800_000 + 1_020_000) * 0.2));
    expect((await prices(rSapa, "V16", null)).map((p) => p.season)).toEqual(["TET", "NORMAL"]);
  });

  it("giá trọn: không cộng phụ phí (coi như đã gồm), vẫn có giá lễ tết", async () => {
    const ps = await prices(rApt, "V16", sup);
    expect(ps.find((p) => p.season === "NORMAL")?.cost).toBe(600_000);
    expect(ps.find((p) => p.season === "TET")?.cost).toBe(720_000);
  });

  it("nhà xe đã gồm cao tốc / lưu đêm → không cộng", async () => {
    await db.query("UPDATE app.transport_tariff SET toll_included = true, overnight_included = true WHERE id = $1", [t]);
    await db.query("SELECT app.sync_transport_catalog()");
    const [normal] = (await prices(rSapa, "V16", sup)).filter((p) => p.season === "NORMAL");
    expect(normal.cost).toBe(6_800_000 + 1_020_000);
  });

  it("dịch vụ phụ phí theo miền từ biểu giá (đón / tiễn đêm, lưu đêm lái xe)", async () => {
    const fees = (await db.query<{ code: string; name: string; service_code: string; cost: string; preferred: boolean }>(
      `SELECT p.code, p.name, p.service_code, pp.cost, sp.preferred FROM app.product p
       JOIN app.product_price pp ON pp.product_id = p.id AND pp.supplier_id IS NULL
       LEFT JOIN app.supplier_product sp ON sp.product_id = p.id
       WHERE p.transport_fee IS NOT NULL AND p.active ORDER BY p.code`)).rows;
    expect(fees.map((f) => [f.service_code, f.name, Number(f.cost), f.preferred])).toEqual([
      ["TRN-FEE-NORTH-NIGHT", "Phụ phí đón / tiễn đêm (1 lượt) · miền Bắc", 200000, true],
      ["TRN-FEE-NORTH-OVERNIGHT", "Phụ phí lưu đêm lái xe (1 đêm) · miền Bắc", 300000, true],
    ]);
  });
});
