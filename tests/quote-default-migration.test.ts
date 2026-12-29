import fs from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/data/sql";
vi.mock("server-only", () => ({}));

// db/0208 chạy trên danh mục đã nhập từ sheet: dựng vài dòng cùng mã như thật rồi chạy lại file
describe("db/0208: dịch vụ tick sẵn + dòng sheet còn thiếu", () => {
  let q: Awaited<ReturnType<typeof sql>>["query"];
  beforeAll(async () => {
    q = (await sql()).query;
    await q(`INSERT INTO app.product (code, category, region, name, unit, quote_sort) VALUES
      ('WAT-0001', 'WATER', NULL, '2 chai ngày', 'DAY', 2020), ('TKT-0128', 'TICKET', 'PHU_QUOC', 'Vé Cáp Treo Hòn Thơm 2 Chiều + Cầu Hôn', 'TICKET', 2010), ('TKT-0129', 'TICKET', 'PHU_QUOC', 'Vé Kiss of The Sea', 'TICKET', NULL)`);
    await q(`INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, currency, cost) SELECT id, 'NORMAL', '2026-01-01', '2026-12-31', 'ALL', 'VND', 510000 FROM app.product WHERE code = 'TKT-0129'`);
    const parts = fs.readFileSync("db/0208_quote_default_products.sql", "utf8").replace(/^--.*$/gm, "").split(/;\s*$/m).map((x) => x.trim()).filter(Boolean);
    for (let i = 0; i < 2; i++) for (const p of parts) await q(p); // chạy 2 lần: không nhân đôi
  }, 60_000);

  it("thêm đúng dịch vụ, đúng giá, một lần", async () => {
    const rows = await q("SELECT p.code, p.quote_default AS d, p.quote_sort AS s, x.cost::int AS cost, x.valid_from::text AS f, x.valid_to::text AS t FROM app.product p JOIN app.product_price x ON x.product_id = p.id WHERE p.code IN ('SUR-0001', 'TKT-0128B', 'TKT-0129') ORDER BY 1, 5");
    expect(rows).toEqual([
      { code: "SUR-0001", d: true, s: 2060, cost: 40000, f: "2026-09-21", t: "2027-12-31" },
      { code: "TKT-0128B", d: false, s: 2011, cost: 970000, f: "2026-09-21", t: "2027-12-31" },
      { code: "TKT-0129", d: false, s: 2012, cost: 510000, f: "2026-01-01", t: "2026-09-20" },
      { code: "TKT-0129", d: false, s: 2012, cost: 625000, f: "2026-09-21", t: "2027-12-31" },
    ]);
  });
  it("nước tick sẵn; cáp treo ghi rõ không buffet", async () => {
    expect(await q("SELECT quote_default AS d FROM app.product WHERE code = 'WAT-0001'")).toEqual([{ d: true }]);
    expect(await q("SELECT name FROM app.product WHERE code LIKE 'TKT-0128%' ORDER BY code")).toEqual([{ name: "Vé Cáp Treo Sun World Hòn Thơm Nature Park 2 Chiều + Cầu Hôn - không buffet" }, { name: "Vé Cáp Treo Sun World Hòn Thơm Nature Park 2 Chiều + Cầu Hôn - gồm buffet" }]);
  });
});
