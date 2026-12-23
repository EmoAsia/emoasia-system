import { describe, expect, it } from "vitest";
import type { Product, ProductPrice } from "@/lib/domain/catalog";
import { hasPriceClash, listPrice, priceFor } from "@/lib/domain/catalog";
import { seasonPrices } from "@/lib/domain/catalog-grid";
import { addDays } from "@/lib/domain/dates";
import { expiringPrices, extendPrices } from "@/lib/domain/price-expiry";

const P = (id: string, o: Partial<Product> = {}) => ({ id, category: "HOTEL", name: id, unit: "ROOM_NIGHT", active: true, ...o }) as Product;
const X = (productId: string, validFrom: string, validTo: string, o: Partial<ProductPrice> = {}) => ({ id: `${productId}${validFrom}`, productId, season: "NORMAL", dayType: "ALL", validFrom, validTo, cost: 1_000_000, currency: "VND", paxType: "ALL", ...o }) as ProductPrice;
const by = (xs: ProductPrice[]) => xs.reduce((m, x) => m.set(x.productId, [...(m.get(x.productId) ?? []), x]), new Map<string, ProductPrice[]>());
const T = "2026-12-23";
/** So danh sách dòng giá không kể thứ tự */
const sorted = (rows: unknown[][]) => rows.map((x) => x.join("|")).sort();

describe("dịch vụ sắp hết giá", () => {
  it("chỉ dịch vụ đang bán, kỳ sau không có giá mùa nào; bỏ giá NCC, giá theo mùa còn hạn, xe theo tuyến, giá đã hết từ lâu", () => {
    const products = [P("het"), P("con"), P("ngung", { active: false }), P("ncc"), P("xe", { transportRouteId: "r" } as Partial<Product>), P("cu"), P("chiCaoDiem"), P("theoMua"), P("hetLau")];
    const m = by([
      X("het", "2026-01-01", "2026-12-31"), X("con", "2026-01-01", "2026-12-31"), X("con", "2027-01-01", "2027-12-31"), X("theoMua", "2026-05-01", "2026-09-30"), X("theoMua", "2026-10-01", "2027-04-30", { season: "PEAK" }), X("hetLau", "2026-01-01", "2026-06-30"), X("ngung", "2026-01-01", "2026-12-31"),
      X("ncc", "2026-01-01", "2026-12-31"), X("ncc", "2027-01-01", "2027-12-31", { supplierId: "s" }), X("xe", "2026-01-01", "2026-12-31"), X("cu", "2023-01-01", "2023-12-31"),
      X("chiCaoDiem", "2026-01-01", "2026-12-31"), X("chiCaoDiem", "2027-04-01", "2027-04-30", { season: "PEAK" }),
    ]);
    expect([...expiringPrices(products, m, T)]).toEqual([["het", "2026-12-31"], ["ncc", "2026-12-31"], ["chiCaoDiem", "2026-12-31"]]);
  });

  it("chép 12 tháng cuối sang năm sau; dòng dài nhiều năm không đè giá đang dùng; Tết không chép", () => {
    const m = by([
      X("a", "2024-01-01", "2024-12-31", { cost: 700_000 }), X("a", "2025-01-01", "2026-12-31"), X("a", "2026-04-01", "2026-06-30", { season: "PEAK", cost: 1_500_000 }),
      X("a", "2026-02-14", "2026-02-20", { season: "TET", cost: 2_000_000 }), X("a", "2026-01-01", "2026-12-31", { cost: 45.5, currency: "USD", dayType: "WEEKEND" }),
    ]);
    const { rows, tet } = extendPrices(new Map([["a", "2026-12-31"]]), m, 5);
    expect(tet).toBe(1);
    expect(sorted(rows.map((x) => [x.season, x.dayType, x.validFrom, x.validTo, x.cost]))).toEqual(sorted([
      ["NORMAL", "ALL", "2027-01-01", "2027-12-31", 1_050_000], ["PEAK", "ALL", "2027-04-01", "2027-06-30", 1_575_000], ["NORMAL", "WEEKEND", "2027-01-01", "2027-12-31", 47.78],
    ]));
  });

  const spans = (xs: ProductPrice[], pct = 0) => extendPrices(new Map([["a", "2026-12-31"]]), by(xs), pct).rows.map((x) => [x.season, x.dayType, x.validFrom, x.validTo, x.cost]);

  it("đã nhập giá cao điểm kỳ sau → không đè lên những ngày đó, cũng không chép nó sang năm sau nữa", () => {
    expect(spans([X("a", "2026-01-01", "2026-12-31"), X("a", "2026-04-25", "2026-05-05", { season: "PEAK" }), X("a", "2027-04-20", "2027-05-03", { season: "PEAK", cost: 1_900_000 })], 5).map(String))
      .toEqual(expect.arrayContaining([["NORMAL", "ALL", "2027-01-01", "2027-04-19", 1_050_000], ["NORMAL", "ALL", "2027-05-04", "2027-12-31", 1_050_000], ["PEAK", "ALL", "2027-05-04", "2027-05-05", 1_050_000]].map(String)));
  });

  it("ngày thường / cuối tuần bắt đầu khác ngày → cả hai đều không hở; đã có giá mọi ngày thì giá cuối tuần giữ ngày bắt đầu", () => {
    expect(spans([X("a", "2026-03-01", "2026-12-31", { dayType: "WEEKDAY" }), X("a", "2026-05-01", "2026-12-31", { dayType: "WEEKEND" })]).map((x) => x[2])).toEqual(["2027-01-01", "2027-01-01"]);
    expect(spans([X("a", "2026-01-01", "2026-12-31"), X("a", "2026-05-01", "2026-12-31", { dayType: "WEEKEND" })]).map((x) => x[2])).toEqual(["2027-01-01", "2027-05-01"]);
  });

  it("tăng 0% giữ đúng giá, không làm tròn", () => {
    expect(spans([X("a", "2026-01-01", "2026-12-31", { cost: 12_500 })])[0][4]).toBe(12_500);
  });

  it("giá theo mùa: giữ đúng mùa; đã nhập một phần kỳ sau thì chỉ điền ngày trống", () => {
    const own = [X("a", "2026-05-01", "2026-09-30"), X("a", "2025-10-01", "2026-04-30", { season: "PEAK", cost: 2_000_000 }), X("a", "2026-10-01", "2026-12-31", { season: "PEAK", cost: 2_200_000 }), X("a", "2027-04-01", "2027-05-31", { cost: 1_100_000 })];
    const rows = spans(own);
    expect(rows.map((x) => [x[0], x[2], x[3], x[4]]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
      ["PEAK", "2027-01-01", "2027-03-31", 2_000_000], ["NORMAL", "2027-06-01", "2027-09-30", 1_000_000], ["PEAK", "2027-10-01", "2027-12-31", 2_200_000],
    ]);
  });

  it("ngẫu nhiên: mọi ngày kỳ sau có đúng một giá thắng, không đụng ngày đã có giá, giá = giá cùng ngày năm trước khi năm trước có", () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const days = Array.from({ length: 730 }, (_, i) => addDays("2026-01-01", i)); const day = (i: number) => days[i];
    const wrong: string[] = [];
    for (let k = 0; k < 150; k++) {
      const own: ProductPrice[] = [];
      for (let i = 0; i < 1 + rnd(5); i++) { const f = rnd(330); own.push(X("a", day(f), day(Math.min(364, f + 20 + rnd(300))), { id: `n${i}`, season: rnd(3) ? "NORMAL" : "PEAK", cost: 1000 * (1 + rnd(900)) })); }
      own.push(X("a", day(200 + rnd(150)), "2026-12-31", { id: "cuoi", cost: 1000 * (1 + rnd(900)) }));
      const later = rnd(2) ? [X("a", day(400 + rnd(100)), day(520 + rnd(60)), { id: "sau", cost: 77 })] : [];
      const next = extendPrices(new Map([["a", "2026-12-31"]]), by([...own, ...later]), 0).rows.map((x, i) => ({ ...x, id: `new${i}` })) as ProductPrice[];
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
      expect(extendPrices(new Map([["a", "2026-12-31"]]), by(xs), 0).rows.map((x) => x.cost)).toEqual([2_500_000]);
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

it("đã nhập trước giá Tết 2027: khoảng 1/1 – trước Tết vẫn được báo và chép, không để hở", () => {
  const xs = [X("a", "2026-01-01", "2026-12-31"), X("a", "2027-02-04", "2027-02-14", { season: "TET", cost: 3_000_000 })];
  const due = expiringPrices([P("a")], by(xs), T);
  expect([...due]).toEqual([["a", "2026-12-31"]]);
  const { rows } = extendPrices(due, by(xs), 0);
  expect(rows.map((x) => [x.validFrom, x.validTo])).toEqual([["2027-01-01", "2027-02-03"], ["2027-02-15", "2027-12-31"]]);
});

it("giá USD và VND trùng ngày: so theo VND", () => {
  const usd = X("a", "2026-01-01", "2026-12-31", { id: "u", cost: 150, currency: "USD" }), vnd = X("a", "2026-01-01", "2026-12-31", { id: "v", cost: 3_000_000 });
  for (const xs of [[usd, vnd], [vnd, usd]]) expect(priceFor(xs, "PAX", T)?.id).toBe("u");
});
