import { describe, expect, it } from "vitest";
import type { Product } from "../src/lib/domain/catalog";
import type { QuoteLine } from "../src/lib/domain/quote";
import { groupProducts } from "../src/lib/domain/quote-auto";
import {
  durationCode, durationLabel, insertDayTour, isDayTour, linesFromTour, quoteFromTour, tourDayCount, tourLinesFromQuote, type TourDay, type TourLine,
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
  const opts = { pax: 6, rooms: 3, priceOf: (id: string) => prices[id], groupOf: (id: string) => byId.get(id) };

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
      ["Nước", null, 6, 4, 8],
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
      [{ dayNo: 1, title: "Hanoi City Tour", meals: "L", descriptionEn: "8:00 pick up…", route: "Hanoi" }],
      [T({ dayNo: 1, name: "Vé Văn Miếu" }), T({ dayNo: null, name: "Nước", category: "WATER", unit: "DAY" })],
      5,
      { pax: 2, rooms: 1 },
    );
    expect(r.day).toMatchObject({ dayNo: 2, title: "Hanoi City Tour", meals: "B/L", route: "Hanoi", descriptionEn: "Morning free.\n\n8:00 pick up…" });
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
      [L({}), L({ quantity: 2 }), L({ category: "WATER", unit: "DAY", quantity: 4, times: 5 }), L({ category: "GUIDE", unit: "DAY", quantity: 1, times: 3 })],
      { pax: 4, rooms: 2, days: 5, guideDays: 3 },
    );
    expect(out.map((l) => [l.quantity, l.times])).toEqual([[null, null], [2, null], [null, null], [null, 3]]);
  });
});
