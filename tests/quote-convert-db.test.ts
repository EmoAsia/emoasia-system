import { beforeAll, describe, expect, it, vi } from "vitest";

/** Chốt booking với số khách / ngày khác báo giá: bản chính, Booking form, phiếu điều tour cùng tính cho chuyến thật */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { saveQuote } from "@/app/actions/quotes";
import { convertToBooking } from "@/app/actions/requests";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { quoteForTrip } from "@/lib/data/quote-source";
import { todayISO } from "@/lib/domain/dates";
import { sellingPrice } from "@/lib/domain/finance";
import { quoteForBooking } from "@/lib/quote-booking";
import { actAs } from "@/lib/session";
import { dbq, dbqCatalog } from "./db-quotes";

let admin = "";
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const id = async (t: string, p: unknown[] = []) => (await q<{ id: string }>(`${t} RETURNING id`, p))[0].id;
const P: Record<string, string> = {};
const product = async (key: string, cat: string, unit: string, o: { supplier?: string; seats?: number; perPax?: number } = {}) => {
  P[key] = await id("INSERT INTO app.product (category, name, unit, supplier_id, service_code, option_label, vehicle, vehicle_seats, per_pax, active) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, true)",
    [cat, o.seats ? "ZZ Đón" : `ZZ ${key}`, unit, o.supplier ?? null, o.seats ? "ZZ-DON" : null, o.seats ? `${o.seats} chỗ` : null, o.seats ?? null, o.perPax ?? null]);
};
const price = (key: string, cost: number, min?: number, max?: number) =>
  q("INSERT INTO app.product_price (product_id, season, valid_from, valid_to, day_type, cost, currency, pax_type, min_pax, max_pax) VALUES ($1, 'NORMAL', '2027-01-01', '2028-12-31', 'ALL', $2, 'VND', 'ALL', $3, $4)", [P[key], cost, min ?? null, max ?? null]);

/** Request + báo giá 2 khách đã chốt; cỡ nhóm 4 khách tự tính */
async function quote(name: string) {
  const sales = (await db()).users.find((u) => u.role === "SALES" && u.active)!.id;
  const r = await id("INSERT INTO app.request (customer_name, source, sales_id, code, received_at, travel_start, pax, status) VALUES ($1, 'Website', $2, $3, current_date, '2027-03-10', 2, 'QUOTED')", [name, sales, `ZZ-${name}`]);
  const x = await id("INSERT INTO app.quote (request_id, revision, status, start_date, adults, children, rooms, margin_land, margin_flight, margin_overseas, usd_rate, currency, pricing_mode) VALUES ($1, 1, 'DRAFT', '2027-03-10', 2, 0, 1, 17, 8, 10, 25500, 'USD', 'CATALOG')", [r]);
  await q("INSERT INTO app.quote_day (quote_id, day_no) VALUES ($1, 1), ($1, 2), ($1, 3)", [x]);
  const line = (key: string, cat: string, unit: string, cost: number, quantity: number, o: Record<string, unknown> = {}) => ({ dayNo: 1, sort: 0, productId: P[key], category: cat, name: key.startsWith("xe") ? `ZZ Đón · ${key.slice(2)} chỗ` : `ZZ ${key}`, unit, unitCost: cost, quantity, times: 1, ...o });
  const u = (await db()).quotes.find((y) => y.id === x)!;
  const saved = await as(() => saveQuote(x, {
    updatedAt: u.updatedAt, startDate: "2027-03-10", adults: 2, children: 0, rooms: 1, marginLand: 17, marginFlight: 8, marginOverseas: 10, usdRate: 25_500, currency: "USD",
    days: [{ dayNo: 1 }, { dayNo: 2 }, { dayNo: 3 }], paxTiers: [{ pax: 4, price: 0, auto: true }],
    lines: [
      line("phong", "HOTEL", "ROOM_NIGHT", 1_350_000, 1, { times: 2 }), line("tau", "CRUISE", "PAX", 5_000_000, 1, { perPax: 2 }),
      line("ghep", "JOIN_TOUR", "PAX", 990_000, 2), line("xe7", "TRANSPORT", "VEHICLE_TRIP", 500_000, 1),
      // Không gửi costManual (kết nối AI): khác giá danh mục → server hiểu là sửa tay
      line("ve", "TICKET", "TICKET", 80_000, 2),
    ],
  } as never));
  expect(saved.error).toBeUndefined();
  await q("UPDATE app.quote SET status = 'ACCEPTED' WHERE id = $1", [x]);
  return { r, x };
}
const convert = async (r: string, x: string, o: { adults: number; startDate: string; endDate: string; pick: (p: ReturnType<typeof quoteForBooking>) => { landTourVN: number; landTourIntl: number; airfare: number } }) => {
  const d = await dbq(), src = d.quotes.find((y) => y.id === x)!;
  const p = o.pick(quoteForBooking(src, d.quoteDays.filter((y) => y.quoteId === x), d.quoteLines.filter((y) => y.quoteId === x)));
  const usd = (n: number) => String(n / 25_500);
  const f = new FormData();
  for (const [k, v] of Object.entries({
    quoteId: x, code: `ZZCV${o.adults}${o.startDate}`, customerName: "ZZ", startDate: o.startDate, endDate: o.endDate, closedAt: todayISO(), adults: String(o.adults), children: "0",
    currency: "USD", fxRate: "25500", landTourVN: usd(p.landTourVN), landTourIntl: usd(p.landTourIntl), airfare: usd(p.airfare), nationality: "",
  })) f.set(k, v);
  const res = await as(() => convertToBooking(r, {}, f)).catch((e: Error) => { if (!e.message.includes("REDIRECT")) throw e; return undefined; });
  expect(res).toBeUndefined();
  const after = await dbq();
  const b = after.bookings.find((y) => y.requestId === r)!;
  const main = after.quotes.find((y) => y.id === b.acceptedQuoteId)!;
  return { b, main, lines: after.quoteLines.filter((l) => l.quoteId === main.id), services: after.services.filter((s) => s.bookingId === b.id) };
};

beforeAll(async () => {
  admin = (await db()).users.find((u) => u.role === "ADMIN")!.id;
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
  const s = await id("INSERT INTO app.supplier (name) VALUES ('ZZ NCC')");
  await product("phong", "HOTEL", "ROOM_NIGHT", { supplier: s });
  await product("tau", "CRUISE", "PAX", { supplier: s, perPax: 2 });
  await product("ghep", "JOIN_TOUR", "PAX");
  await product("xe7", "TRANSPORT", "VEHICLE_TRIP", { seats: 7 });
  await product("xe16", "TRANSPORT", "VEHICLE_TRIP", { seats: 16 });
  await product("ve", "TICKET", "TICKET");
  await price("phong", 1_350_000); await price("tau", 5_000_000);
  await price("ghep", 990_000, 1, 2); await price("ghep", 850_000, 3);
  await price("xe7", 500_000); await price("xe16", 650_000); await price("ve", 100_000);
}, 120_000);
vi.setConfig({ testTimeout: 30_000 });

describe("chốt booking từ báo giá", () => {
  it("chốt ở cỡ nhóm 4 khách: phòng, cabin, khách, loại xe, giá vốn theo 4 khách; giá bản chính = giá đã chốt", async () => {
    const { r, x } = await quote("nhom");
    const c = await convert(r, x, { adults: 4, startDate: "2027-03-10", endDate: "2027-03-12", pick: (p) => p.tiers![0] });
    const by = (n: string) => c.lines.find((l) => l.name.includes(n))!;
    expect([by("phong").quantity, by("tau").quantity, by("ghep").quantity, by("ghep").unitCost, by("Đón").name, by("Đón").unitCost]).toEqual([2, 2, 4, 850_000, "ZZ Đón · 16 chỗ", 650_000]);
    // Vé giá sửa tay: số lượng theo 4 khách, giá giữ nguyên
    expect([by("ve").quantity, by("ve").unitCost, by("ve").costManual]).toEqual([4, 80_000, true]);
    const cost = 1_350_000 * 2 * 2 + 5_000_000 * 2 + 850_000 * 4 + 650_000 + 80_000 * 4;
    expect([c.main.totalCost, c.main.adults, c.main.rooms]).toEqual([cost, 4, 2]);
    expect(c.services.reduce((t, s) => t + s.unitPrice * s.quantity, 0)).toBe(cost);
    // Không có cảnh báo "Giá bán khác RV chính" ngay sau khi chốt
    expect(sellingPrice(c.b)).toBe(c.main.totalPrice);
    expect(c.main.paxTiers).toEqual([]);
    // Bản của request là lịch sử chào giá: giữ nguyên 2 khách
    expect((await db()).quotes.find((y) => y.id === x)).toMatchObject({ adults: 2, status: "ACCEPTED" });
  });
  it("đúng số khách và ngày của báo giá: chép nguyên", async () => {
    const { r, x } = await quote("nguyen");
    const c = await convert(r, x, { adults: 2, startDate: "2027-03-10", endDate: "2027-03-12", pick: (p) => p });
    expect(c.main.totalCost).toBe(1_350_000 * 2 + 5_000_000 + 990_000 * 2 + 500_000 + 80_000 * 2);
    expect(sellingPrice(c.b)).toBe(c.main.totalPrice);
  });
  it("3 khách (báo giá không có cỡ này), giá thoả thuận: vốn tính lại, giá khách thấy ở link = giá đã chốt, % lãi là lãi thật", async () => {
    const { r, x } = await quote("thoathuan");
    const c = await convert(r, x, { adults: 3, startDate: "2027-03-20", endDate: "2027-03-22", pick: () => ({ landTourVN: 3 * 250 * 25_500, landTourIntl: 0, airfare: 0 }) });
    expect([c.main.pricePerPaxUsd, c.main.startDate, c.main.adults]).toEqual([250, "2027-03-20", 3]);
    expect(sellingPrice(c.b)).toBe(c.main.totalPrice);
    expect(c.main.totalCost).toBe(1_350_000 * 1.5 * 2 + 5_000_000 * 1.5 + 850_000 * 3 + 500_000 + 80_000 * 3);
    expect(c.main.marginLand).toBeCloseTo((1 - c.main.totalCost / c.main.totalPrice) * 100, 1);
  });
  it("chốt thấp hơn vốn: bản chính giữ giá tính lại để booking cảnh báo lệch giá", async () => {
    const { r, x } = await quote("duoivon");
    const c = await convert(r, x, { adults: 3, startDate: "2027-03-21", endDate: "2027-03-23", pick: () => ({ landTourVN: 3 * 100 * 25_500, landTourIntl: 0, airfare: 0 }) });
    expect(c.main.pricePerPaxUsd).toBeGreaterThan(100);
  });
  it("bản giá tay cũ: đơn giá đã thoả thuận × số khách mới, ngày và số khách theo chuyến thật", async () => {
    const { x } = await quote("giatay");
    const d = await dbqCatalog(), src = d.quotes.find((y) => y.id === x)!;
    const manual = { ...src, pricingMode: "MANUAL" as const, priceLines: [{ category: "LAND_VN" as const, price: 500, per: "PAX" as const, quantity: 2 }, { category: "OTHER" as const, price: 100, per: "GROUP" as const, quantity: 1 }] };
    const r = quoteForTrip(d, manual, { adults: 3, children: 0, startDate: "2027-03-12" });
    expect(r.quote).toMatchObject({ adults: 3, startDate: "2027-03-12", totalPrice: (3 * 500 + 100) * 25_500 });
    expect(r.quote.priceLines!.map((l) => l.quantity)).toEqual([3, 1]);
  });
});
