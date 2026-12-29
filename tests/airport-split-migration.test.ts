import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/** db/0209: tuyến đón/tiễn gộp → 2 tuyến, giá giữ nguyên, dòng tour mẫu chia đúng chiều */
let db: PGlite;
const rows = async <T = Record<string, unknown>>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows;
const id = async (q: string, p: unknown[] = []) => (await rows<{ id: string }>(q + " RETURNING id", p))[0].id;
const dir = path.join(__dirname, "..", "db"), FILE = "0209_airport_in_out.sql";
const run = (f: string) => db.exec(fs.readFileSync(path.join(dir, f), "utf8"));

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql") && x < FILE).sort()) await run(f);
  const v16 = (await rows<{ id: string }>("SELECT id FROM app.vehicle_type WHERE code = 'V16'"))[0].id;
  const city = async (n: string) => (await rows<{ id: string }>("SELECT id FROM app.city WHERE name_en = $1", [n]))[0].id;
  const [DN, HA, SG] = [await city("Da Nang"), await city("Hoi An"), await city("Ho Chi Minh City")];
  const route = (code: string, name: string, km: number | null, al: string[]) => id("INSERT INTO app.transport_route (code, name, region, km, kind, aliases) VALUES ($1, $2, 'CENTRAL', $3, 'TRANSFER', $4)", [code, name, km, al]);
  const dn = await route("DN-APT", "Đón/tiễn sân bay Đà Nẵng ↔ KS Đà Nẵng", null, ["Xe đón sân bay ĐN về ĐN", "Xe tiễn sân bay ĐN về ĐN", "Đón /Tiễn Sân bay ĐN"]);
  const ha = await route("DN-APT-HA", "Đón/tiễn sân bay Đà Nẵng ↔ KS Hội An", 55, []);
  await db.query("INSERT INTO app.transport_std_price (route_id, vehicle_type_id, price) VALUES ($1, $2, 250000)", [dn, v16]);
  await db.query("INSERT INTO app.transport_std_rate (region, vehicle_type_id, per_km) VALUES ('CENTRAL', $1, 9800) ON CONFLICT (region, vehicle_type_id) DO UPDATE SET per_km = 9800", [v16]);
  const sup = await id("INSERT INTO app.supplier (name, code) VALUES ('Nhà xe A', 'NX-A')");
  const t = await id("INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to) VALUES ($1, 'A', 'CENTRAL', '2027-01-01', '2027-12-31')", [sup]);
  await db.query("INSERT INTO app.transport_tariff_price VALUES ($1, $2, $3, 230000)", [t, dn, v16]);
  await db.exec("SELECT app.sync_transport_catalog()");
  await db.query("UPDATE app.product SET quote_sort = 480 WHERE transport_route_id = $1", [dn]);
  const p = async (r: string) => (await rows<{ id: string }>("SELECT id FROM app.product WHERE transport_route_id = $1 AND vehicle_type_id = $2", [r, v16]))[0].id;
  // Đà Nẵng (1) – Hội An (2, 3) – Đà Nẵng (4) – bay vào Sài Gòn (5) – về (6)
  const tour = await id("INSERT INTO app.tour_product (code, name) VALUES ('T1', 'Tour thử')");
  for (const [i, c] of [DN, HA, HA, DN, SG, null].entries()) await db.query("INSERT INTO app.tour_product_day (tour_product_id, day_no, city_id) VALUES ($1, $2, $3)", [tour, i + 1, c]);
  const line = async (r: string, n: string, d: number) => db.query("INSERT INTO app.tour_product_line (tour_product_id, day_no, product_id, category, name, unit) VALUES ($1, $2, $3, 'TRANSPORT', $4, 'VEHICLE_TRIP')", [tour, d, await p(r), n]);
  await line(dn, "Đón/tiễn sân bay Đà Nẵng ↔ KS Đà Nẵng · 16 chỗ", 1);
  await line(dn, "Đón/tiễn sân bay Đà Nẵng ↔ KS Đà Nẵng · 16 chỗ", 5);
  await line(ha, "Đón/tiễn sân bay Đà Nẵng ↔ KS Hội An · 16 chỗ", 2);
  await line(ha, "Đón/tiễn sân bay Đà Nẵng ↔ KS Hội An · 16 chỗ", 4);
  for (let i = 0; i < 2; i++) await run(FILE);
}, 60_000);

describe("db/0209: tách đón / tiễn sân bay", () => {
  it("mỗi chiều 1 tuyến, tên khác theo chiều", async () => {
    expect(await rows("SELECT code, name, aliases FROM app.transport_route WHERE code LIKE 'DN-APT%' ORDER BY code")).toEqual([
      { code: "DN-APT", name: "Đón sân bay Đà Nẵng → KS Đà Nẵng", aliases: ["Xe đón sân bay ĐN về ĐN", "Đón /Tiễn Sân bay ĐN"] },
      { code: "DN-APT-HA", name: "Đón sân bay Đà Nẵng → KS Hội An", aliases: [] },
      { code: "DN-APT-HA-OUT", name: "Tiễn KS Hội An → sân bay Đà Nẵng", aliases: [] },
      { code: "DN-APT-OUT", name: "Tiễn KS Đà Nẵng → sân bay Đà Nẵng", aliases: ["Xe tiễn sân bay ĐN về ĐN"] },
    ]);
  });
  it("giá định mức và giá nhà xe 2 chiều bằng nhau; dòng Tiễn đứng sau dòng Đón", async () => {
    const price = (code: string) => rows("SELECT x.cost::int AS c, x.supplier_id IS NOT NULL AS ncc, p.vehicle FROM app.product_price x JOIN app.product p ON p.id = x.product_id JOIN app.transport_route r ON r.id = p.transport_route_id WHERE r.code = $1 ORDER BY 3, 2, 1", [code]);
    const dn = await price("DN-APT");
    expect(dn).toEqual([{ c: 250000, ncc: false, vehicle: "16 chỗ" }, { c: 230000, ncc: true, vehicle: "16 chỗ" }]);
    expect(await price("DN-APT-OUT")).toEqual(dn);
    expect(await price("DN-APT-HA-OUT")).toEqual(await price("DN-APT-HA"));
    expect(await rows("SELECT DISTINCT service_code AS c, quote_sort AS s FROM app.product WHERE service_code IN ('DN-APT', 'DN-APT-OUT') ORDER BY 2")).toEqual([{ c: "DN-APT", s: 480 }, { c: "DN-APT-OUT", s: 485 }]);
  });
  it("tour mẫu: ngày bay đi / rời Hội An = tiễn, ngày tới = đón", async () => {
    expect(await rows("SELECT l.day_no AS d, l.name, p.service_code AS c FROM app.tour_product_line l JOIN app.product p ON p.id = l.product_id ORDER BY 1")).toEqual([
      { d: 1, name: "Đón sân bay Đà Nẵng → KS Đà Nẵng · 16 chỗ", c: "DN-APT" },
      { d: 2, name: "Đón sân bay Đà Nẵng → KS Hội An · 16 chỗ", c: "DN-APT-HA" },
      { d: 4, name: "Tiễn KS Hội An → sân bay Đà Nẵng · 16 chỗ", c: "DN-APT-HA-OUT" },
      { d: 5, name: "Tiễn KS Đà Nẵng → sân bay Đà Nẵng · 16 chỗ", c: "DN-APT-OUT" },
    ]);
  });
});
