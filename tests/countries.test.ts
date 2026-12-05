import { describe, expect, it } from "vitest";
import { COUNTRIES, countryMatchScore, normalizeNationality } from "@/lib/domain/countries";

describe("quốc tịch", () => {
  it("danh sách không trùng tên / mã", () => {
    expect(new Set(COUNTRIES.map((c) => c.name)).size).toBe(COUNTRIES.length);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(COUNTRIES.length);
  });
  it("chữ tự do → tên chuẩn (tiếng Anh, tiếng Việt, cách gọi khác, demonym)", () => {
    expect(normalizeNationality("Úc")).toBe("Australia");
    expect(normalizeNationality(" australian ")).toBe("Australia");
    expect(normalizeNationality("USA")).toBe("United States");
    expect(normalizeNationality("Mỹ")).toBe("United States");
    expect(normalizeNationality("Hoa Kỳ")).toBe("United States");
    expect(normalizeNationality("UK")).toBe("United Kingdom");
    expect(normalizeNationality("British")).toBe("United Kingdom");
    expect(normalizeNationality("Filipino")).toBe("Philippines");
    expect(normalizeNationality("han quoc")).toBe("South Korea");
    expect(normalizeNationality("Đức")).toBe("Germany");
    expect(normalizeNationality("French citizen")).toBe("France");
    expect(normalizeNationality("Viet Nam")).toBe("Vietnam");
  });
  it("không nhận ra / mã 2 chữ dễ nhầm → undefined", () => {
    expect(normalizeNationality("NA")).toBeUndefined();
    expect(normalizeNationality("N/A")).toBeUndefined();
    expect(normalizeNationality("Mixed")).toBeUndefined();
    expect(normalizeNationality("")).toBeUndefined();
  });
});

describe("tìm trong ô chọn", () => {
  const rank = (q: string) => COUNTRIES.map((c) => ({ c: c.name, s: countryMatchScore(c, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c);
  it("trùng hẳn / bắt đầu bằng lên đầu", () => {
    expect(rank("uc")[0]).toBe("Australia");
    expect(rank("phi")[0]).toBe("Philippines");
    expect(rank("usa")[0]).toBe("United States");
    expect(rank("han quoc")[0]).toBe("South Korea");
  });
});
