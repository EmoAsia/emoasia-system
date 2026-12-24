import { describe, expect, it } from "vitest";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { hasPriceClash, listPrice, priceFor } from "@/lib/domain/catalog";
import { seasonPrices } from "@/lib/domain/catalog-grid";
import { addDays } from "@/lib/domain/dates";
import { copyPlan } from "@/lib/domain/price-expiry";

const P = (id: string, o: Partial<Product> = {}) => ({ id, category: "HOTEL", name: id, unit: "ROOM_NIGHT", active: true, ...o }) as Product;
const X = (productId: string, validFrom: string, validTo: string, o: Partial<ProductPrice> = {}) => ({ id: `${productId}${validFrom}`, productId, season: "NORMAL", dayType: "ALL", validFrom, validTo, cost: 1_000_000, currency: "VND", paxType: "ALL", ...o }) as ProductPrice;
const by = (xs: ProductPrice[]) => xs.reduce((m, x) => m.set(x.productId, [...(m.get(x.productId) ?? []), x]), new Map<string, ProductPrice[]>());
const T = "2026-12-23";
/** So danh sách dòng giá không kể thứ tự */
const sorted = (rows: unknown[][]) => rows.map((x) => x.join("|")).sort();

/** Chép tới hết 2027, mặc định cho một dịch vụ "a" */
const plan = (xs: ProductPrice[], percent = 0, o: Partial<Parameters<typeof copyPlan>[2]> = {}, products = [P("a")]) => copyPlan(products, by(xs), { today: T, untilYear: 2027, percent, ...o });

describe("chép giá sang kỳ sau", () => {
  it("bỏ dịch vụ ngưng, xe theo tuyến, đã đủ giá; chép cả tab thì bỏ giá hết hạn từ lâu, chép từng nơi thì vẫn chép", () => {
    const products = [P("het"), P("con"), P("ngung", { active: false }), P("xe", { transportRouteId: "r" } as Partial<Product>), P("cu")];
    const xs = [X("het", "2026-01-01", "2026-12-31"), X("con", "2026-01-01", "2027-12-31"), X("ngung", "2026-01-01", "2026-12-31"), X("xe", "2026-01-01", "2026-12-31"), X("cu", "2023-01-01", "2023-12-31")];
    const ids = (r: boolean) => [...new Set(plan(xs, 0, { recentOnly: r }, products).rows.map((x) => x.productId))];
    expect(ids(true)).toEqual(["het"]);
    expect(ids(false)).toEqual(["het", "cu"]);
  });

  it("giữ đúng mùa, tăng %; giá Tết dời theo ngày Tết; dòng dài nhiều năm không đè giá mới hơn", () => {
    const { rows } = plan([
      X("a", "2024-01-01", "2024-12-31", { cost: 700_000 }), X("a", "2025-01-01", "2026-12-31"), X("a", "2026-04-01", "2026-06-30", { season: "PEAK", cost: 1_500_000 }),
      X("a", "2026-02-14", "2026-02-20", { season: "TET", cost: 2_000_000 }), X("a", "2026-01-01", "2026-12-31", { cost: 45.5, currency: "USD", dayType: "WEEKEND" }),
    ], 5);
    expect(sorted(rows.map((x) => [x.season, x.dayType, x.validFrom, x.validTo, x.cost]))).toEqual(sorted([
      ["NORMAL", "ALL", "2027-01-01", "2027-12-31", 1_050_000], ["PEAK", "ALL", "2027-04-01", "2027-06-30", 1_575_000], ["NORMAL", "WEEKEND", "2027-01-01", "2027-12-31", 47.78],
      ["TET", "ALL", "2027-02-03", "2027-02-09", 2_100_000],
    ]));
  });

  it("chép tới 2 năm sau: tăng % cộng dồn từng năm; giá NCC chép riêng, giữ đúng NCC", () => {
    const { rows, services } = plan([X("a", "2026-01-01", "2026-12-31"), X("a", "2026-01-01", "2026-12-31", { id: "n", supplierId: "s", cost: 800_000 })], 10, { untilYear: 2028 });
    expect(services).toBe(1);
    expect(sorted(rows.map((x) => [x.supplierId ?? "", x.validFrom.slice(0, 4), x.cost]))).toEqual(sorted([["", "2027", 1_100_000], ["", "2028", 1_210_000], ["s", "2027", 880_000], ["s", "2028", 968_000]]));
    expect(rows.every((x) => x.validTo <= "2028-12-31")).toBe(true);
  });

  it("tăng 0% giữ đúng giá, không làm tròn; ngày thường / cuối tuần đều được chép", () => {
    expect(plan([X("a", "2026-01-01", "2026-12-31", { cost: 12_500 })]).rows[0].cost).toBe(12_500);
    expect(plan([X("a", "2026-03-01", "2026-12-31", { dayType: "WEEKDAY" }), X("a", "2026-05-01", "2026-12-31", { dayType: "WEEKEND" })]).rows.map((x) => x.validFrom)).toEqual(["2027-01-01", "2027-01-01"]);
  });

  it("đã nhập trước giá Tết 2027 → chỉ điền hai bên, không để hở", () => {
    expect(plan([X("a", "2026-01-01", "2026-12-31"), X("a", "2027-02-04", "2027-02-14", { season: "TET", cost: 3_000_000 })]).rows.map((x) => [x.validFrom, x.validTo])).toEqual([["2027-01-01", "2027-02-03"], ["2027-02-15", "2027-12-31"]]);
  });

  it("ngẫu nhiên: mọi ngày 2027 có giá, không đè giá đã nhập, giá = giá cùng ngày năm trước khi có", () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const day = (i: number) => addDays("2026-01-01", i);
    const wrong: string[] = [];
    for (let k = 0; k < 100; k++) {
      const own: ProductPrice[] = [];
      for (let i = 0; i < 1 + rnd(5); i++) { const f = rnd(330); own.push(X("a", day(f), day(Math.min(364, f + 20 + rnd(300))), { id: `n${i}`, season: rnd(3) ? "NORMAL" : "PEAK", cost: 1000 * (1 + rnd(900)) })); }
      own.push(X("a", day(200 + rnd(150)), "2026-12-31", { id: "cuoi", cost: 1000 * (1 + rnd(900)) }));
      const later = rnd(2) ? [X("a", day(400 + rnd(100)), day(520 + rnd(60)), { id: "sau", cost: 77 })] : [];
      const next = plan([...own, ...later]).rows.map((x, i) => ({ ...x, id: `new${i}` })) as ProductPrice[];
      for (let i = 365; i < 730; i++) {
        const d = day(i), hit = priceFor([...own, ...later, ...next], "PAX", d);
        if (later.some((x) => x.validFrom <= d && d <= x.validTo)) { if (hit?.cost !== 77) wrong.push(`${k} ${d}: đè giá đã nhập`); continue; }
        const before = priceFor(own, "PAX", day(i - 365));
        if (!hit || (before && hit.cost !== before.cost)) wrong.push(`${k} ${d}: ${hit?.cost} ≠ ${before?.cost}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("hai giá cùng mùa, cùng ngày bắt đầu (giá giường phụ nhập lẫn giá cabin)", () => {
  const low = X("a", "2026-01-01", "2026-12-31", { id: "z", cost: 900_000 }), high = X("a", "2026-01-01", "2026-12-31", { id: "b", cost: 2_500_000 });
  it("luôn lấy giá cao hơn, không tuỳ thứ tự đọc; mọi nơi hiện cùng một số", () => {
    for (const xs of [[low, high], [high, low]]) {
      expect(priceFor(xs, "ROOM_NIGHT", T)?.cost).toBe(2_500_000);
      expect(listPrice(xs, "ROOM_NIGHT", T)?.cost).toBe(2_500_000);
      expect(seasonPrices(xs, T).NORMAL.main?.cost).toBe(2_500_000);
      expect(plan(xs).rows.map((x) => x.cost)).toEqual([2_500_000]);
    }
  });
  it("báo cần rà; giá mới thay giá cũ (khác ngày bắt đầu), khác cỡ đoàn, giá NCC, giá đã hết hạn thì không", () => {
    expect(hasPriceClash([low, high], T)).toBe(true);
    expect(hasPriceClash([low, { ...high, validFrom: "2026-06-01" }], T)).toBe(false);
    expect(hasPriceClash([{ ...low, minPax: 1, maxPax: 2 }, { ...high, minPax: 3, maxPax: 9 }], T)).toBe(false);
    expect(hasPriceClash([low, { ...high, supplierId: "s" }], T)).toBe(false);
    expect(hasPriceClash([low, high], "2027-01-01")).toBe(false);
  });
});

it("giá USD và VND trùng ngày: so theo VND", () => {
  const usd = X("a", "2026-01-01", "2026-12-31", { id: "u", cost: 150, currency: "USD" }), vnd = X("a", "2026-01-01", "2026-12-31", { id: "v", cost: 3_000_000 });
  for (const xs of [[usd, vnd], [vnd, usd]]) expect(priceFor(xs, "PAX", T)?.id).toBe("u");
});
