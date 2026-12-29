import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** Gói danh mục trình duyệt giữ lại: đủ dịch vụ + giá như server tính, mã đổi khi danh mục đổi */
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f })); // mỗi lần gọi = 1 request mới
import type { CatalogPack } from "@/lib/catalog-pack-client";
import { catalogPackGzip, catalogPackKey, retiredProducts } from "@/lib/data/catalog-pack";
import { catalogData } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { effectivePrice } from "@/lib/domain/catalog";
import { unpackRows } from "@/lib/pack-rows";

const open = async () => { const p = JSON.parse(gunzipSync(await catalogPackGzip(await catalogPackKey())).toString()) as CatalogPack; return { products: unpackRows(p.products), prices: unpackRows(p.prices) }; };
beforeAll(async () => { await sql(); }, 60_000);

describe("gói danh mục", () => {
  it("đủ dịch vụ đang dùng; giá mọi ngày giống server; không lộ giá riêng NCC", async () => {
    const [cat, p] = [await catalogData(), await open()];
    const active = cat.products.filter((x) => x.active);
    expect(p.products.map((x) => x.id)).toEqual(active.map((x) => x.id));
    expect(p.prices.length).toBeGreaterThan(50);
    expect(p.prices.filter((x) => x.supplierId)).toEqual([]);
    const y = new Date().getUTCFullYear(), days = [`${y - 1}-06-01`, `${y}-02-10`, `${y}-09-02`, `${y + 1}-07-04`, `${y + 2}-01-01`];
    const cost = (xs: typeof p.prices, id: string, u: (typeof active)[number]["unit"]) => days.flatMap((d) => [2, 12].map((n) => { const e = effectivePrice(xs.filter((x) => x.productId === id), u, d, n); return e && [e.cost, e.currency ?? "VND", e.oldYear]; }));
    for (const x of active) expect(cost(p.prices, x.id, x.unit), x.name).toEqual(cost(cat.productPrices, x.id, x.unit));
  });
  it("sửa giá → mã mới, gói mới; ngưng dịch vụ → ra khỏi gói nhưng gửi kèm bản còn dùng", async () => {
    const k = await catalogPackKey(), { query } = await sql(), x = (await open()).prices[0];
    expect(await catalogPackKey()).toBe(k);
    await query("UPDATE app.product_price SET cost = 123456 WHERE id = $1", [x.id]);
    expect(await catalogPackKey()).not.toBe(k);
    expect((await open()).prices.find((z) => z.id === x.id)?.cost).toBe(123456);
    await query("UPDATE app.product SET active = false WHERE id = $1", [x.productId]);
    expect((await open()).products.some((z) => z.id === x.productId)).toBe(false);
    const off = await retiredProducts(new Set([x.productId]));
    expect(off.products.map((z) => z.id)).toEqual([x.productId]);
    expect(off.prices.some((z) => z.id === x.id)).toBe(true);
  });
  it("đổi hạng sao NCC → mã mới", async () => {
    const k = await catalogPackKey();
    await (await sql()).query("UPDATE app.supplier SET star = 2 WHERE id = (SELECT id FROM app.supplier LIMIT 1)");
    expect(await catalogPackKey()).not.toBe(k);
  });
});
