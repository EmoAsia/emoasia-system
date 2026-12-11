import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

/** Chạy toàn bộ migration trên Postgres nhúng và kiểm tra trigger cấp số booking (db/0137) */
let db: PGlite;
let salesId: string;

const add = async (code: string, start: string, extra: Record<string, string> = {}) => {
  const cols = ["code", "sales_id", "customer_name", "closed_at", "start_date", "end_date", ...Object.keys(extra)];
  const vals = [code, salesId, "K", "2026-11-01", start, start, ...Object.values(extra)];
  const ph = cols.map((_, i) => "$" + (i + 1)).join(", ");
  const r = await db.query<{ id: string; booking_no: string }>(`INSERT INTO app.booking (${cols.join(", ")}) VALUES (${ph}) RETURNING id, booking_no`, vals);
  return r.rows[0];
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
  const dir = path.join(__dirname, "..", "db");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  salesId = (await db.query<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('a@x', 'A', 'SALES') RETURNING id")).rows[0].id;
}, 60_000);

describe("booking_no do DB cấp", () => {
  it("theo năm khởi hành, tăng dần, đếm lại mỗi năm", async () => {
    expect((await add("C1", "2026-12-10")).booking_no).toBe("EA26-0001");
    expect((await add("C2", "2026-03-01")).booking_no).toBe("EA26-0002");
    expect((await add("C3", "2027-01-05")).booking_no).toBe("EA27-0001");
  });

  it("số truyền vào được giữ (chuẩn hoá chữ hoa); số tiếp theo nối sau", async () => {
    expect((await add("C4", "2026-05-01", { booking_no: " ea26-0050 " })).booking_no).toBe("EA26-0050");
    expect((await add("C5", "2026-05-01")).booking_no).toBe("EA26-0051");
  });

  it("không đổi khi sửa ngày đi hay cố ghi số khác", async () => {
    const b = await add("C6", "2026-08-01");
    await db.query("UPDATE app.booking SET start_date = '2028-01-01', end_date = '2028-01-01', booking_no = 'EA99-0001' WHERE id = $1", [b.id]);
    const after = (await db.query<{ booking_no: string }>("SELECT booking_no FROM app.booking WHERE id = $1", [b.id])).rows[0];
    expect(after.booking_no).toBe(b.booking_no);
  });

  it("số booking unique; code tour đang chạy không trùng (không phân biệt hoa thường)", async () => {
    await expect(add("C7", "2026-01-01", { booking_no: "EA26-0001" })).rejects.toThrow();
    await expect(add(" c1", "2026-01-01")).rejects.toThrow();
    await db.query("UPDATE app.booking SET status = 'CANCELLED' WHERE code = 'C1'");
    expect((await add("c1", "2026-01-01")).booking_no).toMatch(/^EA26-\d{4}$/);
  });
});
