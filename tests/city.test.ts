import { describe, expect, it } from "vitest";
import { cityOfText, matchCities, overnightOf, productInCity, productInRegion, suggestProductCities, type City } from "../src/lib/domain/city";

const C = (id: string, nameEn: string, nameVi: string, region: City["region"], aliases: string[] = []): City => ({ id, code: id, nameEn, nameVi, region, aliases, sort: 0, active: true });
const cities = [
  C("hn", "Hanoi", "Hà Nội", "NORTH", ["Ha Noi", "HN", "Noi Bai"]),
  C("hl", "Ha Long Bay", "Vịnh Hạ Long", "NORTH", ["Ha Long", "Halong"]),
  C("lh", "Lan Ha Bay", "Vịnh Lan Hạ", "NORTH", ["Lan Ha", "Cat Ba"]),
  C("sp", "Sapa", "Sa Pa", "NORTH", ["Fansipan", "Lao Cai"]),
  C("dn", "Da Nang", "Đà Nẵng", "CENTRAL", ["ĐN", "Ba Na"]),
  C("ha", "Hoi An", "Hội An", "CENTRAL", ["My Son"]),
];

describe("thành phố", () => {
  it("nhận thành phố trong tên sản phẩm (nguyên cụm từ, bỏ dấu)", () => {
    expect(matchCities("Xe riêng từ Hanoi- Sapa 2 ngày", cities)).toEqual(["hn", "sp"]);
    expect(matchCities("Xe đón sân bay HN về khách sạn", cities)).toEqual(["hn"]);
    expect(matchCities("Tour ghép tàu Lan Hạ 1 ngày", cities)).toEqual(["lh"]);
    expect(matchCities("Xe riêng Hạ Long 1 ngày", cities)).toEqual(["hl"]);
    expect(matchCities("Xe đón sb Đn về Hoian", cities)).toEqual(["dn"]); // "Hoian" viết liền không có trong cách viết
    expect(matchCities("Hanh trinh", cities)).toEqual([]);
    expect(suggestProductCities({ name: "Vé Mỹ Sơn", ruleNote: "Thành phố: Hội An" }, cities)).toEqual(["ha"]);
  });
  it("chữ cũ trùng đúng tên / cách viết", () => {
    expect(cityOfText("Ha Noi", cities)?.id).toBe("hn");
    expect(cityOfText(" hanoi ", cities)?.id).toBe("hn");
    expect(cityOfText("Hà Nội", cities)?.id).toBe("hn");
    expect(cityOfText("Hanoi Old Quarter", cities)).toBeUndefined();
    expect(cityOfText("", cities)).toBeUndefined();
  });
  it("lọc sản phẩm theo thành phố / miền", () => {
    const hn = cities[0];
    expect(productInCity({ region: "NORTH", cityIds: ["hn", "sp"] }, hn)).toBe(true);
    expect(productInCity({ region: "NORTH", cityIds: ["sp"] }, hn)).toBe(false);
    expect(productInCity({ region: "NORTH" }, hn)).toBe(true); // chưa gắn → theo miền
    expect(productInCity({ region: "CENTRAL" }, hn)).toBe(false);
    expect(productInCity({}, hn)).toBe(true); // dịch vụ chung
    expect(productInCity({ region: "CENTRAL", cityIds: ["dn"] }, undefined)).toBe(true);
    const reg = (id: string) => cities.find((c) => c.id === id)?.region;
    expect(productInRegion({ cityIds: ["sp"] }, "NORTH", reg)).toBe(true);
    expect(productInRegion({ cityIds: ["dn"] }, "NORTH", reg)).toBe(false);
  });
  it("nơi nghỉ đêm: ngày cuối không có", () => {
    expect(overnightOf(cities[0], 1, 3)).toBe("Hanoi");
    expect(overnightOf(cities[0], 3, 3)).toBeUndefined();
    expect(overnightOf(undefined, 1, 3)).toBeUndefined();
  });
});
