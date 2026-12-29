import { describe, expect, it } from "vitest";
import { autoProduct, suggestDays, type AutoDay } from "@/lib/domain/auto-days";
import type { Product, ProductCategory, Region, Unit } from "@/lib/domain/catalog";
import type { City } from "@/lib/domain/city";
import { guideDays } from "@/lib/domain/quote-auto";
import type { GridLine } from "@/lib/domain/tick-grid";

const city = (id: string, nameEn: string, nameVi: string, aliases: string[] = [], region: Region = "NORTH") => ({ id, code: id, nameEn, nameVi, aliases, region, sort: 0, active: true }) as City;
const cities = [city("HN", "Hanoi", "Hà Nội", ["Lăng Bác"]), city("NB", "Ninh Binh", "Ninh Bình", ["Hoa Lư", "Tràng An"]), city("HL", "Ha Long Bay", "Vịnh Hạ Long", ["Hạ Long", "Ha Long"]), city("SP", "Sapa", "Sa Pa", ["Cát Cát", "Fansipan", "Moana"]), city("DN", "Da Nang", "Đà Nẵng", ["Bà Nà"], "CENTRAL")];
// Bảng tính giá thật: 7 khách, Hà Nội 4 đêm, Sapa 2 đêm; Ninh Bình, Hạ Long đi trong ngày
const days: AutoDay[] = [
  { dayNo: 1, title: "Hanoi arrival - city tour", cityId: "HN", meals: "D" }, { dayNo: 2, title: "Ninh Binh day trip", cityId: "HN", meals: "B/L" },
  { dayNo: 3, title: "Ha Long Bay day cruise", cityId: "HN", meals: "B/L" }, { dayNo: 4, title: "Hanoi - Sapa - Cat Cat village", cityId: "SP", meals: "B/D" },
  { dayNo: 5, title: "Fansipan - Moana", cityId: "SP", meals: "B/L/D" }, { dayNo: 6, title: "Sapa - Hanoi", cityId: "HN", meals: "B" }, { dayNo: 7, title: "Departure", meals: "B" },
];
const P = (category: ProductCategory, name: string, o: Partial<Product> = {}) => autoProduct({ category, name, unit: "PAX" as Unit, region: "NORTH", ...o } as Product, cities);
const L = (category: ProductCategory, dayNo: number | null, name = "x", o: Partial<GridLine> = {}) => ({ key: `${category}${dayNo}${name}`, category, dayNo, name, unit: "PAX", unitCost: 1, quantity: 1, times: 1, sort: 0, ...o }) as GridLine;
const on = (p: ReturnType<typeof P>, others: GridLine[] = []) => suggestDays(p, days, others).days;

describe("tự chọn ngày khi danh mục chưa gắn thành phố", () => {
  it("vé, tour ghép: nhận ra nơi từ tên, kể cả nơi đi trong ngày không ngủ lại", () => {
    expect(on(P("TICKET", "Vé Lăng Bác"))).toEqual([1]);
    expect(on(P("TICKET", "Vé Hoa Lư"))).toEqual([2]);
    expect(on(P("JOIN_TOUR", "Tour ghép tàu Hạ Long 1 ngày (Đã bao gồm xe 2 chiều) · Symphony"))).toEqual([3]);
  });
  it("hai dịch vụ cùng ở Sapa: ngày có tiêu đề nhắc đúng điểm", () => {
    expect([on(P("TICKET", "Vé Cát Cát")), on(P("TICKET", "Fansipan")), on(P("TICKET", "Moana (bao gồm đồ uống)")), on(P("TRANSPORT", "Sapa: KS - ga cáp treo Fansipan - KS (2 chiều)", { cityIds: ["SP"] }))]).toEqual([[4], [5], [5], [5]]);
  });
  it("không đoán được thì để trống, không gán bừa", () => {
    expect(suggestDays(P("TICKET", "Vé múa rối nước"), days, [])).toEqual({ days: [], whole: false });
    expect(on(P("TICKET", "Bà Nà", { region: "CENTRAL" }))).toEqual([]);
  });
});

describe("guide, bữa ăn xét các dòng đã có", () => {
  const cars = [1, 2, 4, 5].map((d) => L("TRANSPORT", d, "Xe riêng", { unit: "VEHICLE_TRIP" }));
  const G = (name: string, o: Partial<Product> = {}) => P("GUIDE", name, { unit: "DAY", region: undefined, ...o });
  it("guide cả ngày: ngày có xe riêng, bỏ ngày tour ghép và ngày đã có guide", () => {
    expect(on(G("HDV Tiếng Anh full day thường"), [...cars, L("JOIN_TOUR", 3)])).toEqual([1, 2, 4, 5]);
    expect(on(G("HDV miền núi"), [...cars, ...[1, 2, 4, 5].map((d) => L("GUIDE", d, "HDV thường"))])).toEqual([]);
    expect(on(G("HDV Tiếng Anh full day thường"))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("guide bản địa ở Sapa, guide đón / tiễn, phụ thu guide", () => {
    expect(on(G("HDV Tiếng Anh bản địa trên Sapa", { region: "NORTH" }), cars)).toEqual([4, 5]);
    expect(on(G("HDV Tiếng Anh đón/tiễn bay"))).toEqual([1, 7]);
    expect(on(G("Phụ thu đón đêm cho guide"))).toEqual([]);
  });
  it("bữa ăn: ngày chương trình có bữa chính chưa ai lo", () => {
    const join = L("JOIN_TOUR", 3);
    expect(on(P("MEAL", "Bữa chính địa phương sapa", { unit: "MEAL" }), [join])).toEqual([4, 5]);
    expect(on(P("MEAL", "Bữa chính thành phố", { unit: "MEAL", region: undefined }), [join, L("MEAL", 4), L("MEAL", 5)])).toEqual([1, 2]);
    expect(on(P("MEAL", "Bữa sáng (Ngủ homestay)", { unit: "MEAL", region: undefined }))).toEqual([]);
  });
});

it("tips: ngày có 2 loại guide vẫn là 1 ngày, dòng nhiều ngày tính đủ", () => {
  const g = (dayNo: number | null, times = 1, name = "HDV") => ({ category: "GUIDE" as const, name, times, dayNo });
  expect(guideDays([g(1), g(1, 1, "HDV miền núi"), g(2)])).toBe(2);
  expect(guideDays([g(2, 3)])).toBe(3);
  expect(guideDays([g(1, 1, "HDV đón/tiễn bay"), g(1)])).toBe(1);
  expect(guideDays([g(null, 4)])).toBe(4);
});
