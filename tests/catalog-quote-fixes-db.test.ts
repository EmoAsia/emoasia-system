import { beforeAll, describe, expect, it, vi } from "vitest";

/** Lỗi báo giá / danh mục tìm được khi rà 12/2026 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { todayISO } from "@/lib/domain/dates";
import { copyPrices, savePrice, saveProduct } from "@/app/actions/catalog";
import { setYearCost } from "@/app/actions/rates";
import { addRooms, editPriceColumn, setGridPrices } from "@/app/actions/catalog-grid";
import { createQuote, saveQuote } from "@/app/actions/quotes";
import { catalogData, db } from "@/lib/data/repo";
import { toursData } from "@/lib/data/tours";
import { sql } from "@/lib/data/sql";
import { listPrice, type Product, type ProductPrice, type Supplier } from "@/lib/domain/catalog";
import { quoteTotals } from "@/lib/domain/quote";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";
import { insertDayTour, type TourLine } from "@/lib/domain/tour";
import { exportSimpleRows, expandSimple } from "@/lib/import/catalog-simple";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

let admin = "";
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const id = async (t: string, p: unknown[] = []) => (await q<{ id: string }>(`${t} RETURNING id`, p))[0].id;
const priceForm = (o: Record<string, string>) => fd({ season: "NORMAL", dayType: "ALL", validFrom: "2026-01-01", validTo: "2026-12-31", minPax: "", maxPax: "", note: "", vatIncluded: "", ...o });

beforeAll(async () => {
  admin = (await db()).users.find((u) => u.role === "ADMIN")!.id;
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
}, 120_000);

vi.setConfig({ testTimeout: 30_000 }); // mỗi bước là 1 server action thật trên PGlite

describe("giá danh mục", () => {
  it("giá xe sinh từ định mức: không chép sang năm, không thêm giá chuẩn tay", async () => {
    const route = await id("INSERT INTO app.transport_route (code, name, region, km) VALUES ('ZZ-RT', 'Tuyến thử', 'NORTH', 100)");
    const veh = (await q<{ id: string }>("SELECT id FROM app.vehicle_type LIMIT 1"))[0].id;
    const p = await id("INSERT INTO app.product (category, name, unit, transport_route_id, vehicle_type_id, active) VALUES ('TRANSPORT', 'Tuyến thử · 7 chỗ', 'VEHICLE_TRIP', $1, $2, true)", [route, veh]);
    await q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type, std_auto) VALUES ($1, 'NORMAL', '2025-01-01', '2029-12-31', 'ALL', 1000000, 'VND', 'ALL', true)", [p]);
    const n = async () => (await q("SELECT 1 FROM app.product_price WHERE product_id = $1", [p])).length;
    expect(await as(() => copyPrices({ scope: { productId: p }, percent: 5, untilYear: 2027 }))).toHaveProperty("error");
    await as(() => copyPrices({ scope: { cats: ["TRANSPORT"] }, percent: 5, untilYear: 2027 }));
    expect((await as(() => savePrice(p, undefined, {}, priceForm({ cost: "900000" }))))?.error).toContain("định mức");
    expect(await n()).toBe(1);
  });

  it("giá phòng USD có số lẻ giữ nguyên 45.5", async () => {
    const s = await id("INSERT INTO app.supplier (name) VALUES ('ZZ Hotel')");
    const p = await id("INSERT INTO app.product (category, name, unit, supplier_id, active) VALUES ('HOTEL', 'ZZ Hotel — Deluxe', 'ROOM_NIGHT', $1, true)", [s]);
    expect(await as(() => savePrice(p, undefined, {}, priceForm({ cost: "45.5", currency: "USD" })))).toMatchObject({ ok: true });
    expect(Number((await q("SELECT cost FROM app.product_price WHERE product_id = $1", [p]))[0].cost)).toBe(45.5);
  });

  it("sửa giá ở danh sách: đúng dòng đang hiện, không đụng dòng cao điểm / cuối tuần", async () => {
    const p = await id("INSERT INTO app.product (category, name, unit, active) VALUES ('TICKET', 'ZZ Vé', 'TICKET', true)");
    const add = (season: string, day: string, cost: number) => q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type) VALUES ($1, $2, current_date - 30, current_date + 30, $3, $4, 'VND', 'ALL')", [p, season, day, cost]);
    await add("NORMAL", "ALL", 100_000); await add("NORMAL", "WEEKEND", 130_000); await add("PEAK", "ALL", 150_000);
    const mine = (await catalogData()).productPrices.filter((x) => x.productId === p);
    // Thứ Tư, thứ Bảy đều hiện giá Thường
    expect(["2026-12-23", "2026-12-26"].map((d) => listPrice(mine.map((x) => ({ ...x, validFrom: "2026-01-01", validTo: "2027-12-31" })), "TICKET", d)?.cost)).toEqual([100_000, 100_000]);
    expect(await as(() => setYearCost({ productId: p, cost: 110_000 }))).toMatchObject({ ok: true });
    expect((await q("SELECT cost FROM app.product_price WHERE product_id = $1 ORDER BY cost", [p])).map((x) => Number(x.cost))).toEqual([110_000, 130_000, 150_000]);
  });

  it("cabin ghi giá / cabin: danh mục tự hiểu 1 giá / 2 khách, tour mẫu theo; chọn tay 'Khách' thì theo người dùng", async () => {
    const mk = async (name: string, note: string) => { const p = await id("INSERT INTO app.product (category, name, unit, active) VALUES ('CRUISE', $1, 'PAX', true)", [name]); await q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type, note) VALUES ($1, 'NORMAL', '2026-01-01', '2028-12-31', 'ALL', 10000000, 'VND', 'ALL', $2)", [p, note]); return p; };
    const a = await mk("ZZ Tàu A", "giá / cabin"), b = await mk("ZZ Tàu B", "giá / khách");
    const tour = (await q<{ id: string }>("SELECT id FROM app.tour_product LIMIT 1"))[0].id;
    await q("INSERT INTO app.tour_product_line (tour_product_id, day_no, sort, category, name, unit, product_id) VALUES ($1, 1, 99, 'CRUISE', 'ZZ Tàu A', 'PAX', $2)", [tour, a]);
    const per = async (x: string) => (await catalogData()).products.find((p) => p.id === x)?.perPax;
    expect([await per(a), await per(b)]).toEqual([2, undefined]);
    expect((await toursData()).lines.find((l) => l.productId === a)?.perPax).toBe(2);
    await q("UPDATE app.product SET per_pax = 1 WHERE id = $1", [a]);
    expect(await per(a)).toBe(1);
  });

  it("chép giá sang kỳ sau cho dịch vụ sắp hết giá; bấm lần hai không nhân đôi", async () => {
    const p = await id("INSERT INTO app.product (category, name, unit, active) VALUES ('VISA', 'ZZ Visa', 'PAX', true)");
    await q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type) VALUES ($1, 'NORMAL', current_date - 300, current_date + 8, 'ALL', 100000, 'VND', 'ALL')", [p]);
    const year = Number(todayISO().slice(0, 4)), run = (scope: Parameters<typeof copyPrices>[0]["scope"]) => as(() => copyPrices({ scope, percent: 10, untilYear: year + 1 }));
    expect(await as(() => copyPrices({ scope: { productId: p }, percent: 10, untilYear: year + 9 }))).toHaveProperty("error");
    expect(await run({ cats: ["VISA"] })).toMatchObject({ services: 1 });
    const rows = await q<{ from_ok: boolean; cost: number; note: string }>("SELECT valid_from = current_date + 9 AS from_ok, cost, note FROM app.product_price WHERE product_id = $1 ORDER BY valid_from DESC", [p]);
    expect(rows.length).toBeGreaterThan(1);
    const first = rows.find((x) => x.from_ok)!;
    expect([Number(first.cost), first.note]).toEqual([110_000, "Tạm chép từ kỳ trước +10%"]);
    expect(await run({ productId: p })).toHaveProperty("error");
  });

  it("thêm lại hạng phòng đã ngưng → dùng lại được", async () => {
    const s = await id("INSERT INTO app.supplier (name, types) VALUES ('ZZ Resort', '{HOTEL}')");
    const slot = { season: "NORMAL", validFrom: "2026-01-01", validTo: "2026-12-31", dayType: "ALL", paxType: "ALL", currency: "VND" };
    const add = (cost: number) => as(() => addRooms({ supplierId: s, category: "HOTEL", slots: [slot], rows: [{ label: "Suite", costs: [cost] }] } as never));
    expect(await add(1_000_000)).toMatchObject({ added: 1 });
    await q("UPDATE app.product SET active = false WHERE supplier_id = $1", [s]);
    expect(await add(1_200_000)).not.toHaveProperty("error");
    expect((await q("SELECT active FROM app.product WHERE supplier_id = $1", [s])).map((x) => x.active)).toEqual([true]);
  });
});

describe("lưới giá hạng phòng của NCC", () => {
  const slot = (o: object = {}) => ({ season: "NORMAL" as const, validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL" as const, paxType: "ALL" as const, currency: "VND" as const, ...o });
  const hotel = async (name: string, rooms: string[], code = name) => {
    const s = await id("INSERT INTO app.supplier (name) VALUES ($1)", [name]);
    return { s, r: await Promise.all(rooms.map((x, i) => id("INSERT INTO app.product (category, name, option_label, unit, supplier_id, service_code, active, quote_sort) VALUES ('HOTEL', $1, $2, 'ROOM_NIGHT', $3, $4, true, $5)", [`${name} — ${x}`, x, s, code.toUpperCase().replace(/ /g, "-"), (i + 1) * 10]))) };
  };
  const add = (p: string, cost: number, o: object = {}) => { const x = slot(o); return q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ALL')", [p, x.season, x.validFrom, x.validTo, x.dayType, cost, x.currency]); };
  const costs = async (p: string) => (await q<{ x: string }>("SELECT season || ' ' || valid_from || ' ' || valid_to || ' ' || cost::int AS x FROM app.product_price WHERE product_id = $1 ORDER BY 1", [p])).map((r) => r.x);

  it("đổi ngày cả cột một lần, chép cột +%, không nhân đôi khung đã có, xoá cột", async () => {
    const { s, r: [a, b] } = await hotel("ZZ Cột", ["A", "B"]);
    const peak = slot({ season: "PEAK", validFrom: "2027-12-20" });
    await add(a, 1_000_000); await add(a, 1_500_000, peak); await add(b, 1_800_000, peak);
    const col = (from: object, op: object) => as(() => editPriceColumn({ supplierId: s, category: "HOTEL", from: from as never, op: op as never }));
    const to = slot({ season: "PEAK", validFrom: "2027-12-18", validTo: "2028-01-05" });
    expect(await col(peak, { kind: "move", to })).toEqual({ ok: true, changed: 2 });
    expect(await costs(b)).toEqual(["PEAK 2027-12-18 2028-01-05 1800000"]);
    expect(await col(peak, { kind: "move", to })).toHaveProperty("error"); // người khác vừa đổi
    expect(await col(slot(), { kind: "copy", to: slot({ validFrom: "2028-01-01", validTo: "2028-12-31" }), percent: 10 })).toEqual({ ok: true, changed: 1 });
    expect(await col(slot(), { kind: "move", to: slot({ validFrom: "2028-01-01", validTo: "2028-12-31" }) })).toHaveProperty("error");
    expect(await costs(a)).toEqual(["NORMAL 2027-01-01 2027-12-31 1000000", "NORMAL 2028-01-01 2028-12-31 1100000", "PEAK 2027-12-18 2028-01-05 1500000"]);
    expect(await col(to, { kind: "delete" })).toEqual({ ok: true, changed: 2 });
    expect(await costs(b)).toEqual([]);
  });
  it("ô trùng giá: giữ đúng số vừa ghi, bỏ dòng còn lại", async () => {
    const { r: [a] } = await hotel("ZZ Trùng", ["A"]);
    await add(a, 2_100_000); await add(a, 7_400_000);
    expect(await as(() => setGridPrices([{ productId: a, slot: slot(), cost: 7_400_000 }]))).toMatchObject({ ok: true });
    expect(await costs(a)).toEqual(["NORMAL 2027-01-01 2027-12-31 7400000"]);
    expect(await as(() => setGridPrices([{ productId: a, slot: slot(), cost: 950 }]))).toHaveProperty("error");
  });
  it("lưu một hạng phòng không đổi thứ tự phòng khác, không kéo phòng khách sạn khác chung mã sang NCC này", async () => {
    const x = await hotel("ZZ Chung A", ["Deluxe", "Suite"], "ZZ Chung"), y = await hotel("ZZ Chung B", ["Family"], "ZZ Chung");
    expect(await as(() => saveProduct(x.r[0], {}, fd({ category: "HOTEL", region: "NORTH", name: "ZZ Chung A", unit: "ROOM_NIGHT", supplierId: x.s, ruleNote: "", descriptionEn: "", active: "on", optionLabel: "Deluxe" })))).toMatchObject({ ok: true });
    const at = async (p: string) => (await q("SELECT name, supplier_id, region, quote_sort FROM app.product WHERE id = $1", [p]))[0];
    expect(await at(x.r[1])).toEqual({ name: "ZZ Chung A — Suite", supplier_id: x.s, region: "NORTH", quote_sort: 20 });
    expect(await at(y.r[0])).toEqual({ name: "ZZ Chung B — Family", supplier_id: y.s, region: null, quote_sort: 10 });
  });
});

describe("xuất → nhập lại danh mục", () => {
  const p = { id: "a", code: "TKT-A", serviceCode: "TKT-A", category: "TICKET", name: "Vé A", unit: "TICKET", active: true, cityIds: [] } as unknown as Product;
  const row = (rid: string, o: Partial<ProductPrice>) => ({ id: rid, productId: "a", season: "NORMAL", dayType: "ALL", validFrom: "2026-01-01", validTo: "2026-12-31", cost: 100_000, currency: "VND", paxType: "ALL", ...o }) as ProductPrice;
  const ex = (prices: ProductPrice[]) => ({ suppliers: [], products: [p], prices, links: [], contacts: [], contracts: [], cities: [], banks: [] }) as never;
  const rc = { routes: [], rates: [], prices: [], vehicles: [] } as never;
  const sheet = (rows: Record<string, unknown>[]) => ({ SERVICES: { headers: Object.keys(rows[0]), rows: rows.map((r, i) => ({ __row: String(i + 2), ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)])) })) } }) as never;

  it("nhập lại sau ngày đổi khung giá: không ghi giá cũ lên khung mới; sửa thì vào đúng khung đã xuất", () => {
    const e = ex([row("1", {}), row("2", { validFrom: "2027-01-01", validTo: "2027-12-31", cost: 120_000 })]);
    const rows = exportSimpleRows(e, rc, "2026-12-23").SERVICES;
    const again = expandSimple(sheet(rows), {}, e, rc, "2027-01-04");
    expect([again.issues, again.book.RATES]).toEqual([[], undefined]);
    const edited = expandSimple(sheet([{ ...rows[0], "giá vốn": 105_000 }]), {}, e, rc, "2027-01-04");
    expect(edited.book.RATES!.rows.map((r) => [r.valid_from, r.cost])).toEqual([["2026-01-01", "105000"], ["2027-01-01", "120000"]]);
  });
  it("xuất đúng ngày cao điểm vẫn ghi giá Thường; dịch vụ miễn phí (0) nhập lại được", () => {
    const e = ex([row("1", { cost: 0 }), row("2", { season: "PEAK", validFrom: "2026-12-20", cost: 200_000 })]);
    const rows = exportSimpleRows(e, rc, "2026-12-23").SERVICES;
    expect(rows[0]["giá vốn"]).toBe(0);
    const again = expandSimple(sheet(rows), {}, e, rc, "2026-12-23");
    expect([again.issues, again.book.RATES]).toEqual([[], undefined]);
  });
});

describe("báo giá", () => {
  it("bản danh mục chép từ bản giá tay: tổng tính lại theo dịch vụ, không giữ giá tay", async () => {
    const d = await dbq();
    const src = d.quotes.find((x) => x.bookingId && (x.pricingMode ?? "CATALOG") === "CATALOG" && d.quoteLines.some((l) => l.quoteId === x.id && l.unitCost > 0))!;
    const own = { bookingId: src.bookingId };
    const newest = async () => (await db()).quotes.filter((x) => x.bookingId === src.bookingId).sort((a, b) => b.revision - a.revision)[0];
    const create = async (from: string, mode: "MANUAL" | "CATALOG") => { try { await as(() => createQuote(own as never, from, mode)); } catch (e) { if (!String(e).includes("REDIRECT")) throw e; } return newest(); };
    const m = await create(src.id, "MANUAL");
    await q("UPDATE app.quote SET total_price = 99900000, price_per_pax = 25000000, price_per_pax_usd = 999 WHERE id = $1", [m.id]);
    const c = await create(m.id, "CATALOG");
    const t = quoteTotals(c, (await dbq()).quoteLines.filter((l) => l.quoteId === c.id));
    expect(c.pricePerPaxUsd).not.toBe(999);
    expect([c.totalCost, c.totalPrice, c.pricePerPaxUsd]).toEqual([t.totalCost, t.totalPrice, t.pricePerPaxUsd]);
    void saveQuote;
  });

  it("gộp tour 1 ngày vào báo giá 5 ngày: nước / tips tính 1 ngày", () => {
    const line = (o: Partial<TourLine>): TourLine => ({ sort: 0, dayNo: null, category: "TICKET", name: "x", unit: "PAX", unitCost: 10, ...o }) as TourLine;
    const r = insertDayTour({ dayNo: 3 }, { name: "T" }, [{ dayNo: 1 }], [line({ name: "Nước uống", category: "OTHER" as never, unit: "PAX" }), line({ name: "Tips cho guide", category: "OTHER" as never })], 5, { pax: 2, rooms: 1 });
    expect(r.lines.map((l) => [l.dayNo, l.times])).toEqual([[3, 1], [3, 1]]);
  });

  it("chốt sang phiếu điều tour: xe đi khác km gốc thì giá NCC cũng theo km của dòng", () => {
    const p = { id: "x", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", km: 100, active: true } as Product;
    const s = { id: "s", name: "Nhà xe", active: true, status: "ACTIVE" } as unknown as Supplier;
    const [o] = opsServicesFromQuote([{ dayNo: 1, sort: 0, productId: "x", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", unitCost: 2_000_000, quantity: 1, times: 1, km: 200 }], "2027-01-10", new Map([["x", p]]), new Map([["s", s]]),
      { links: [{ id: "l", productId: "x", supplierId: "s", preferred: true, active: true }] as never, prices: [{ id: "1", productId: "x", supplierId: "s", season: "NORMAL", dayType: "ALL", validFrom: "2027-01-01", validTo: "2027-12-31", cost: 900_000, currency: "VND", paxType: "ALL" }] as never, usdRate: 25_000 });
    expect(o.unitPrice).toBe(1_800_000);
  });
});

describe("lưu báo giá cùng lúc", () => {
  const draft = async () => { const d = await db(); return d.quotes.find((x) => x.status === "DRAFT" && (x.pricingMode ?? "CATALOG") === "CATALOG")!; };
  const input = async (title: string) => {
    const x = await draft(), d = await dbq();
    return { ...x, title, startDate: x.startDate ?? "", note: x.note ?? "", days: d.quoteDays.filter((y) => y.quoteId === x.id), lines: d.quoteLines.filter((y) => y.quoteId === x.id) } as never;
  };

  it("hai người cùng lưu một mốc → một bản được ghi, bản kia được báo tải lại", async () => {
    const x = await draft(), a = await input("Bản A"), b = await input("Bản B");
    const rs = await as(() => Promise.all([saveQuote(x.id, a), saveQuote(x.id, b)]));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.find((r) => !r.ok)?.error).toMatch(/người khác lưu/);
  });
});
