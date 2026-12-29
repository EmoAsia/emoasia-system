import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/** db/0210: ngưng biểu giá nhà xe, báo giá chỉ còn định mức; bật lại được */
let db: PGlite;
const rows = async <T = Record<string, unknown>>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows;
const id = async (q: string, p: unknown[] = []) => (await rows<{ id: string }>(q + " RETURNING id", p))[0].id;
const dir = path.join(__dirname, "..", "db"), FILE = "0210_pause_supplier_tariffs.sql";
const run = (f: string) => db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
const prices = () => rows("SELECT r.code AS r, p.vehicle AS v, x.cost::int AS c, x.supplier_id IS NOT NULL AS ncc, p.quote_sort AS s FROM app.product p JOIN app.product_price x ON x.product_id = p.id JOIN app.transport_route r ON r.id = p.transport_route_id WHERE p.active AND x.season = 'NORMAL' ORDER BY 1, 3, 2");

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql") && x < FILE).sort()) await run(f);
  const veh = Object.fromEntries((await rows<{ id: string; code: string }>("SELECT id, code FROM app.vehicle_type")).map((v) => [v.code, v.id]));
  await db.exec("DELETE FROM app.transport_std_rate");
  for (const [v, c] of [["V7", 9000], ["V16", 9800]] as const) await db.query("INSERT INTO app.transport_std_rate (region, vehicle_type_id, per_km) VALUES ('CENTRAL', $1, $2)", [veh[v], c]);
  const route = (code: string, km: number | null) => id("INSERT INTO app.transport_route (code, name, region, km) VALUES ($1, $1, 'CENTRAL', $2)", [code, km]);
  const [apt, only, day] = [await route("DN-APT", 100), await route("ONLY-NX", null), await route("DAY", 550)];
  await route("BO", null);
  const sup = await id("INSERT INTO app.supplier (name, code) VALUES ('Nhà xe A', 'NX-A')");
  const t = await id("INSERT INTO app.transport_tariff (supplier_id, name, region, valid_from, valid_to, night_fee) VALUES ($1, 'A', 'CENTRAL', '2026-01-01', '2027-12-31', 50000)", [sup]);
  for (const [r, v, c] of [[apt, "V4", 500000], [only, "V16", 500000], [day, "V16S", 6258750]] as const) await db.query("INSERT INTO app.transport_tariff_price VALUES ($1, $2, $3, $4)", [t, r, veh[v], c]);
  await db.exec("SELECT app.sync_transport_catalog()");
  await db.exec("UPDATE app.product SET quote_sort = 600 WHERE transport_fee = 'NIGHT'");
  const tour = await id("INSERT INTO app.tour_product (code, name) VALUES ('T1', 'Tour thử')");
  for (const [r, v] of [[only, "V16"], [day, "V16S"]] as const) await db.query("INSERT INTO app.tour_product_line (tour_product_id, day_no, product_id, category, name, unit) SELECT $1, 1, id, 'TRANSPORT', name, 'VEHICLE_TRIP' FROM app.product WHERE transport_route_id = $2 AND vehicle_type_id = $3", [tour, r, veh[v]]);
  for (let i = 0; i < 2; i++) await run(FILE);
}, 60_000);

describe("db/0210: báo giá chỉ dùng định mức", () => {
  it("hết giá nhà xe; dịch vụ tour mẫu đang dùng giữ giá; loại xe khác của tuyến vẫn tính km; phụ thu đêm theo sheet", async () => {
    const xs = await prices();
    expect(xs.filter((x) => x.r !== "DN-NIGHT")).toEqual([
      { r: "DAY", v: "7 chỗ", c: 4950000, ncc: false, s: null }, { r: "DAY", v: "16 chỗ", c: 5390000, ncc: false, s: null }, { r: "DAY", v: "Solati 16 ghế", c: 6259000, ncc: false, s: null },
      { r: "DN-APT", v: "7 chỗ", c: 900000, ncc: false, s: null }, { r: "DN-APT", v: "16 chỗ", c: 980000, ncc: false, s: null },
      { r: "ONLY-NX", v: "16 chỗ", c: 500000, ncc: false, s: null },
    ]);
    expect(xs.filter((x) => x.r === "DN-NIGHT").map((x) => [x.v, x.c, x.s])).toEqual([["16 chỗ", 600000, 600], ["7 chỗ", 600000, 600]]);
    expect(await rows("SELECT count(*)::int AS n FROM app.product_price WHERE tariff_id IS NOT NULL")).toEqual([{ n: 0 }]);
    expect(await rows("SELECT active, quote_sort FROM app.product WHERE transport_fee = 'NIGHT'")).toEqual([{ active: false, quote_sort: null }]);
  });
  it("biểu giá còn nguyên: bật lại là có giá nhà xe", async () => {
    await db.exec("UPDATE app.transport_tariff SET active = true WHERE id IN (SELECT jsonb_array_elements_text(detail->'ids')::uuid FROM app.audit_log WHERE action = 'pause_all'); SELECT app.sync_transport_catalog()");
    expect((await prices()).filter((x) => x.ncc).map((x) => [x.r, x.v, x.c])).toEqual([["DAY", "Solati 16 ghế", 6258750], ["DN-APT", "4 chỗ", 500000], ["ONLY-NX", "16 chỗ", 500000]]);
  });
});
