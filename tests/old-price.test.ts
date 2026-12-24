import { describe, expect, it } from "vitest";
import { catalogCostInfo, effectivePrice, pricedUntil, type ProductPrice } from "@/lib/domain/catalog";
import { slimPrices } from "@/lib/domain/catalog-slim";
import { addDays } from "@/lib/domain/dates";
import { isTet, sameDayYearsAgo } from "@/lib/domain/tet";

const X = (validFrom: string, validTo: string, o: Partial<ProductPrice> = {}) => ({ id: `${validFrom}${o.season ?? ""}${o.dayType ?? ""}${o.minPax ?? ""}`, productId: "a", season: "NORMAL", dayType: "ALL", validFrom, validTo, cost: 1_000_000, currency: "VND", paxType: "ALL", ...o }) as ProductPrice;
const at = (xs: ProductPrice[], d: string, pax?: number, oldPct?: number) => { const p = effectivePrice(xs, "ROOM_NIGHT", d, pax, { oldPct }); return p && [p.cost, p.oldYear]; };
const seasons = [X("2026-01-01", "2026-09-30"), X("2026-10-01", "2026-12-31", { season: "PEAK", cost: 2_000_000 })];

describe("chưa có giá mới → tự lấy giá cũ", () => {
  it("có giá cho ngày đó thì dùng, không nhãn", () => expect(at(seasons, "2026-05-10")).toEqual([1_000_000, undefined]));
  it("lấy cùng ngày năm trước (đúng mùa), không phải dòng cuối cùng", () => {
    expect(at(seasons, "2027-06-10")).toEqual([1_000_000, 2026]);
    expect(at(seasons, "2027-11-10")).toEqual([2_000_000, 2026]);
    expect(at(seasons, "2029-06-10")).toEqual([1_000_000, 2026]);
  });
  it("nhập giá mới là tự dùng giá mới, ngày khác vẫn giá cũ", () => {
    const xs = [...seasons, X("2027-01-01", "2027-06-30", { cost: 1_100_000 })];
    expect(at(xs, "2027-06-10")).toEqual([1_100_000, undefined]);
    expect(at(xs, "2027-08-10")).toEqual([1_000_000, 2026]);
  });
  it("năm trước không có ngày đó → giá gần nhất đã hết hạn; chưa từng có giá / giá chỉ có ở tương lai → trống", () => {
    expect(at([X("2026-04-01", "2026-06-30")], "2026-12-24")).toEqual([1_000_000, 2026]);
    expect(at([], "2027-01-10")).toBeUndefined();
    expect(at([X("2028-01-01", "2028-12-31")], "2027-01-10")).toBeUndefined();
  });
  it("cuối tuần theo ngày khách đi, không theo thứ của năm trước", () => {
    const xs = [X("2026-01-01", "2026-12-31", { dayType: "WEEKDAY" }), X("2026-01-01", "2026-12-31", { dayType: "WEEKEND", cost: 1_300_000 })];
    expect(at(xs, "2027-06-11")).toEqual([1_300_000, 2026]); // thứ Sáu
    expect(at(xs, "2027-06-15")).toEqual([1_000_000, 2026]);
  });
  it("bảng giá mới có rồi mà thiếu cỡ đoàn → không lấy giá cũ thay", () => {
    expect(at([X("2026-01-01", "2026-12-31"), X("2027-01-01", "2027-12-31", { minPax: 1, maxPax: 9 })], "2027-06-10", 20)).toBeUndefined();
  });
  it("cộng % mỗi năm; USD giữ số lẻ", () => {
    expect(at(seasons, "2027-06-10", undefined, 5)).toEqual([1_050_000, 2026]);
    expect(at(seasons, "2028-06-10", undefined, 5)).toEqual([1_103_000, 2026]);
    expect(at([X("2026-01-01", "2026-12-31", { cost: 45.5, currency: "USD" })], "2027-06-10", undefined, 5)).toEqual([47.78, 2026]);
  });
  it("giá NCC khác không lẫn vào giá chuẩn", () => expect(at([X("2026-01-01", "2026-12-31", { supplierId: "s" })], "2027-06-10")).toBeUndefined());
});

describe("Tết", () => {
  const xs = [X("2026-01-01", "2026-12-31"), X("2026-02-15", "2026-02-21", { season: "TET", cost: 3_000_000 })];
  it("giá Tết đi theo ngày Tết; ngày thường rơi vào Tết năm cũ không dính giá Tết", () => {
    expect(sameDayYearsAgo("2027-02-07", 1)).toBe("2026-02-18");
    expect(at(xs, "2027-02-07")).toEqual([3_000_000, 2026]);
    expect(at(xs, "2027-02-20")).toEqual([1_000_000, 2026]);
  });
  it("báo thiếu giá Tết khi đêm Tết không có giá Tết", () => {
    const info = (p: ProductPrice[], d: string) => catalogCostInfo(p, "ROOM_NIGHT", d, { usdRate: 25_000, nights: 2 });
    expect(isTet("2027-02-06") && !isTet("2027-02-20")).toBe(true);
    expect(info([xs[0]], "2027-02-06")).toEqual({ cost: 1_000_000, oldYear: 2026, noTet: true });
    expect(info(xs, "2027-02-06")).toEqual({ cost: 3_000_000, oldYear: 2026 });
    expect(info([xs[0]], "2027-03-15")).toEqual({ cost: 1_000_000, oldYear: 2026 });
  });
});

it("giá rút gọn gửi xuống trình duyệt cho kết quả y như đủ giá (ngẫu nhiên)", () => {
  let seed = 11; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const from = "2026-11-23", wrong: string[] = [];
  let dropped = 0;
  for (let k = 0; k < 150; k++) {
    const xs = Array.from({ length: 1 + rnd(7) }, (_, i) => { const f = addDays("2022-01-01", rnd(2000)); const g = rnd(5) === 0; return X(f, addDays(f, 10 + rnd(700)), { id: `x${i}`, cost: 1000 * (1 + rnd(900)), season: (["NORMAL", "NORMAL", "PEAK", "TET"] as const)[rnd(4)], dayType: (["ALL", "ALL", "ALL", "WEEKEND"] as const)[rnd(4)], ...(g ? { minPax: 1, maxPax: 5 } : {}) }); });
    const slim = slimPrices(xs, from);
    dropped += xs.length - slim.length;
    for (let i = 0; i < 1100; i += 9) { const d = addDays(from, i), pax = 2 + rnd(9); if (String(at(xs, d, pax)) !== String(at(slim, d, pax))) wrong.push(`${k} ${d}`); }
  }
  expect(wrong).toEqual([]);
  expect(dropped).toBeGreaterThan(50);
});

it("ngày cuối còn giá: nối các kỳ liền nhau, dừng ở chỗ hở", () => {
  expect(pricedUntil([...seasons, X("2027-01-01", "2027-06-30"), X("2027-08-01", "2027-12-31"), X("2027-07-01", "2027-07-31", { supplierId: "s" })], seasons[0])).toBe("2027-06-30");
});
