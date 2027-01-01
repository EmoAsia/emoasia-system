import { describe, expect, it } from "vitest";
import type { Product } from "../src/lib/domain/catalog";
import type { QuoteDay, QuoteLine } from "../src/lib/domain/quote";
import { groupProducts } from "../src/lib/domain/quote-auto";
import {
  durationCode, durationLabel, insertDayTour, insertTourDaysAfter, isDayTour, linesFromTour, quoteFromTour, singleSupplementCost, singleSupplementSell, tourDayCount, tourLinesFromQuote, tourPriceGrid, type TourDay, type TourLine,
} from "../src/lib/domain/tour";

const T = (p: Partial<TourLine>): TourLine => ({ sort: 0, category: "TICKET", name: "Vé", unit: "TICKET", unitCost: 0, ...p });
const P = (p: Partial<Product>): Product => ({ id: "p", category: "TRANSPORT", name: "Xe", unit: "VEHICLE_TRIP", active: true, ...p });

describe("số ngày", () => {
  it("nhãn và số ngày lịch trình", () => {
    expect([0.5, 1, 5].map(tourDayCount)).toEqual([1, 1, 5]);
    expect([0.5, 1, 5].map(durationLabel)).toEqual(["½ ngày", "1 ngày", "5N4Đ"]);
    expect([0.5, 1, 5].map(durationCode)).toEqual(["Half day", "1D", "5D4N"]);
    expect(isDayTour({ durationDays: 0.5 })).toBe(true);
    expect(isDayTour({ durationDays: 2 })).toBe(false);
  });
});

describe("dịch vụ từ tour", () => {
  const products = [
    P({ id: "x7", name: "Xe Ninh Bình", vehicle: "7 chỗ" }),
    P({ id: "x16", name: "Xe Ninh Bình", vehicle: "16 chỗ" }),
    P({ id: "xL", name: "Xe Ninh Bình", vehicle: "Limousine 9" }),
  ];
  const groups = groupProducts(products);
  const byId = new Map(groups.flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const prices: Record<string, number> = { x7: 1_000, x16: 1_600, xL: 3_000, tk: 200 };
  const opts = { pax: 6, rooms: 3, costOf: (l: { productId?: string | null }) => prices[l.productId ?? ""], groupOf: (id: string) => byId.get(id) };

  it("số lượng NULL tự tính, số đặt sẵn giữ nguyên; giá theo danh mục", () => {
    const out = linesFromTour(
      [
        T({ productId: "tk", dayNo: 1, unitCost: 150 }),
        T({ dayNo: 2, quantity: 2, unitCost: 99, name: "Vé tự nhập" }),
        T({ category: "WATER", unit: "DAY", name: "Nước", unitCost: 8 }),
        T({ category: "GUIDE", unit: "DAY", name: "HDV full day", dayNo: 1, times: 2, unitCost: 800 }),
        T({ category: "TIPS", unit: "DAY", name: "Tips", unitCost: 75 }),
      ],
      4,
      opts,
    );
    expect(out.map((l) => [l.name, l.dayNo, l.quantity, l.times, l.unitCost])).toEqual([
      ["Vé", 1, 6, 1, 200],
      ["HDV full day", 1, 1, 2, 800],
      ["Vé tự nhập", 2, 2, 1, 99],
      ["Nước", null, 6, 2, 8],
      ["Tips", null, 6, 2, 75],
    ]);
  });
  it("xe theo số chỗ đổi theo số khách, Limousine giữ nguyên", () => {
    const out = linesFromTour([T({ category: "TRANSPORT", unit: "VEHICLE_TRIP", productId: "x7", name: "Xe Ninh Bình · 7 chỗ" }), T({ category: "TRANSPORT", unit: "VEHICLE_TRIP", productId: "xL", name: "Limo" })], 1, opts);
    expect(out.map((l) => [l.productId, l.name, l.unitCost])).toEqual([["x16", "Xe Ninh Bình · 16 chỗ", 1_600], ["xL", "Limo", 3_000]]);
  });
  it("báo giá từ tour: đủ số ngày, bỏ dịch vụ ngoài số ngày, khối nội dung giữ thứ tự", () => {
    const days: TourDay[] = [{ dayNo: 1, title: "Hanoi arrival", meals: "D" }, { dayNo: 3, title: "Departure" }];
    const q = quoteFromTour({ durationDays: 3 }, days, [T({ dayNo: 4 }), T({ dayNo: 3 })], [{ kind: "EXCLUDED", title: "B", bodyEn: "b", sort: 2 }, { kind: "INCLUDED", title: "A", bodyEn: "a", sort: 1 }], opts);
    expect(q.days.map((d) => d.title)).toEqual(["Hanoi arrival", undefined, "Departure"]);
    expect(q.lines).toHaveLength(1);
    expect(q.blocks.map((b) => [b.title, b.sort])).toEqual([["A", 0], ["B", 1]]);
  });
});

describe("chèn tour ngày", () => {
  it("điền chỗ trống, gộp bữa, nối mô tả, dịch vụ vào đúng ngày", () => {
    const r = insertDayTour(
      { dayNo: 2, title: "", meals: "B", descriptionEn: "Morning free." },
      { name: "Hanoi City Tour" },
      [{ dayNo: 1, title: "Hanoi City Tour", meals: "L", descriptionEn: "8:00 pick up…" }],
      [T({ dayNo: 1, name: "Vé Văn Miếu" }), T({ dayNo: null, name: "Nước", category: "WATER", unit: "DAY" })],
      5,
      { pax: 2, rooms: 1 },
    );
    expect(r.day).toMatchObject({ dayNo: 2, title: "Hanoi City Tour", meals: "B/L", descriptionEn: "Morning free.\n\n8:00 pick up…" });
    expect(r.lines.map((l) => [l.name, l.dayNo, l.quantity])).toEqual([["Vé Văn Miếu", 2, 2], ["Nước", 2, 2]]);
  });
  it("giữ tiêu đề đã có", () => {
    const r = insertDayTour({ dayNo: 1, title: "Arrival" }, { name: "X" }, [], [], 1, { pax: 2, rooms: 1 });
    expect(r.day.title).toBe("Arrival");
  });
});

describe("lưu báo giá thành tour", () => {
  it("số đúng tự tính → NULL, số sửa tay giữ", () => {
    const L = (p: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TICKET", name: "x", unit: "TICKET", unitCost: 5, quantity: 4, times: 1, ...p });
    const out = tourLinesFromQuote(
      [L({}), L({ quantity: 2 }), L({ category: "WATER", unit: "DAY", quantity: 4, times: 3 }), L({ category: "GUIDE", unit: "DAY", quantity: 1, times: 3 })],
      { pax: 4, rooms: 2, days: 5, guideDays: 3 },
    );
    expect(out.map((l) => [l.quantity, l.times])).toEqual([[null, null], [2, null], [null, null], [null, 3]]);
  });
});

describe("tour: 1 đơn vị / N khách", () => {
  it("lưu perPax, số lượng để NULL; dùng lại tính theo số khách mới", () => {
    const saved = tourLinesFromQuote([{ sort: 0, category: "TICKET", name: "Thuyền", unit: "TICKET", unitCost: 1, quantity: 2, times: 1, perPax: 3 }], { pax: 6, rooms: 3, days: 1, guideDays: 0 });
    expect(saved[0]).toMatchObject({ quantity: null, perPax: 3 });
    expect(linesFromTour(saved, 1, { pax: 10, rooms: 5 })[0]).toMatchObject({ quantity: 4, perPax: 3 });
  });
});

describe("giá từ & phụ thu phòng đơn", () => {
  it("phụ thu phòng đơn = giá phòng ÷ 2 × số đêm, cộng % lãi trên vốn", () => {
    const hotels = [
      { category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, unitCost: 1_000_000, times: 2 },
      { category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, unitCost: 800_000, times: 1 },
      { category: "TICKET" as const, unit: "TICKET" as const, unitCost: 999, times: 1 },
    ];
    expect(singleSupplementCost(hotels)).toBe(1_400_000);
    // Cùng đêm hai hạng phòng + giường phụ: khách ở một mình chỉ trả một phòng
    const r = (name: string, unitCost: number, quantity: number, dayNo = 1) => ({ category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, name, unitCost, quantity, dayNo, times: 3 });
    expect(singleSupplementCost([r("Deluxe", 1_800_000, 1), r("Family", 3_000_000, 1), r("Giường phụ", 600_000, 1)])).toBe(2_700_000);
    expect(singleSupplementCost([r("Giường phụ", 600_000, 1), r("Deluxe", 1_800_000, 1), r("Hanoi", 1_000_000, 2, 4)])).toBe(4_200_000);
    expect(singleSupplementSell(1_400_000, 17)).toBe(1_638_000);
    expect(singleSupplementSell(0, 17)).toBe(0);
  });
  it("bảng giá theo cỡ đoàn: xe chia đều, giá / khách giảm khi đoàn lớn", () => {
    const lines: TourLine[] = [
      T({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Xe", unitCost: 1_200_000, dayNo: 1 }),
      T({ category: "HOTEL", unit: "ROOM_NIGHT", name: "KS", unitCost: 1_000_000, times: 1, dayNo: 1 }),
      T({ name: "Vé", dayNo: 1 }), // chưa có giá
    ];
    const g = tourPriceGrid(lines, 2, { paxList: [2, 4], margins: () => ({ marginLand: 25, marginFlight: 8, marginOverseas: 10 }), usdRate: 25_000 });
    // 2 khách: (1.2tr + 1 phòng × 1tr) / 0.8 / 2 = 1.375.000; 4 khách: (1.2tr + 2tr) / 0.8 / 4 = 1.000.000
    expect(g.map((r) => [r.pax, r.pricePerPax, r.pricePerPaxUsd, r.missing])).toEqual([[2, 1_375_000, 55, 1], [4, 1_000_000, 40, 1]]);
    expect(g[0].singleSupplement).toBe(625_000);
  });
});

describe("nhiều miền", () => {
  it("chuẩn hoá thứ tự, bỏ trùng; lấy miền từ dịch vụ; nhãn ngắn", async () => {
    const { normRegions, regionsOfLines, regionsLabel } = await import("../src/lib/domain/tour");
    expect(normRegions(["SOUTH", "NORTH", "SOUTH", "XX", null])).toEqual(["NORTH", "SOUTH"]);
    const reg: Record<string, "NORTH" | "CENTRAL"> = { a: "CENTRAL", b: "NORTH" };
    expect(regionsOfLines([{ productId: "a" }, { productId: null }, { productId: "b" }, { productId: "zz" }], (id) => reg[id])).toEqual(["NORTH", "CENTRAL"]);
    expect(regionsLabel(["NORTH", "CENTRAL"])).toBe("Bắc · Trung");
    expect(regionsLabel(["PHU_QUOC"])).toBe("Phú Quốc");
  });
});

describe("điểm đến khi chép / chèn tour", () => {
  it("chép cityId; chèn tour ngày chỉ điền khi ngày chưa có", () => {
    const q = quoteFromTour({ durationDays: 2 }, [{ dayNo: 1, cityId: "hn", overnight: "Hanoi" }], [], [], { pax: 2, rooms: 1 });
    expect(q.days.map((d) => d.cityId)).toEqual(["hn", undefined]);
    const a = insertDayTour<QuoteDay>({ dayNo: 2 }, { name: "X" }, [{ dayNo: 1, cityId: "nb" }], [], 3, { pax: 2, rooms: 1 });
    expect(a.day.cityId).toBe("nb");
    const b = insertDayTour<QuoteDay>({ dayNo: 2, cityId: "hn" }, { name: "X" }, [{ dayNo: 1, cityId: "nb", overnight: "Ninh Binh" }], [], 3, { pax: 2, rooms: 1 });
    expect(b.day).toMatchObject({ cityId: "hn" });
    expect(b.day.overnight).toBeUndefined();
  });
});

describe("chèn ngày từ tour mẫu", () => {
  const tourDays: TourDay[] = [
    { dayNo: 1, title: "Hanoi Arrival", cityId: "hn" },
    { dayNo: 2, title: "Ha Long Cruise", meals: "B/L/D", cityId: "hl", overnight: "Ha Long Bay" },
    { dayNo: 3, title: "Back to Hanoi", cityId: "hn" },
  ];
  const tourLines: TourLine[] = [
    T({ dayNo: 1, name: "Đón sân bay" }),
    T({ dayNo: 2, name: "Tàu Hạ Long", category: "CRUISE", unit: "PAX" }),
    T({ dayNo: 3, name: "Xe về HN" }),
    T({ dayNo: null, name: "Nước", category: "WATER", unit: "DAY" }),
  ];
  it("chèn ngày 2–3 sau ngày 1: ngày / dịch vụ sau dồn xuống, dịch vụ chung của tour không chép", () => {
    const days: QuoteDay[] = [{ dayNo: 1, title: "A" }, { dayNo: 2, title: "B" }];
    const lines = [{ dayNo: 1, name: "x" }, { dayNo: 2, name: "y" }, { dayNo: null, name: "z" }];
    const r = insertTourDaysAfter(days, lines, 1, tourDays, tourLines, [3, 2], { pax: 4, rooms: 2 });
    expect(r.added).toBe(2);
    expect(r.days.map((d) => [d.dayNo, d.title, d.cityId])).toEqual([[1, "A", undefined], [2, "Ha Long Cruise", "hl"], [3, "Back to Hanoi", "hn"], [4, "B", undefined]]);
    expect(r.lines.map((l) => [(l as { name: string }).name, l.dayNo])).toEqual([["x", 1], ["y", 4], ["z", null], ["Tàu Hạ Long", 2], ["Xe về HN", 3]]);
    expect((r.lines.find((l) => (l as { name: string }).name === "Tàu Hạ Long") as QuoteLine).quantity).toBe(4);
  });
  it("chèn lên đầu (after = 0)", () => {
    const r = insertTourDaysAfter([{ dayNo: 1, title: "A" }], [], 0, tourDays, tourLines, [1], { pax: 2, rooms: 1 });
    expect(r.days.map((d) => d.title)).toEqual(["Hanoi Arrival", "A"]);
  });
  it("gộp 1 ngày bất kỳ vào ngày đang có", () => {
    const r = insertDayTour<QuoteDay>({ dayNo: 5, meals: "B" }, { name: "N" }, tourDays, tourLines, 6, { pax: 2, rooms: 1 }, 2);
    expect(r.day).toMatchObject({ title: "Ha Long Cruise", meals: "B/L/D", cityId: "hl" });
    expect(r.lines.map((l) => [l.name, l.dayNo])).toEqual([["Tàu Hạ Long", 5]]);
  });
});
