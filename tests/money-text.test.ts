import { describe, expect, it } from "vitest";
import { formatThousands, formatUsdText, stripThousands, typeUsd } from "@/lib/domain/money-text";

describe("ô tiền có dấu chấm nghìn", () => {
  it("bỏ dấu phân cách nghìn khi gửi form", () => {
    expect(stripThousands("17.940.000")).toBe("17940000");
    expect(stripThousands(" 1 250 000 ")).toBe("1250000");
    expect(stripThousands("1,250,000")).toBe("1250000");
    expect(stripThousands("17940000")).toBe("17940000");
  });
  it("giữ số thập phân (USD) và giá trị không phải chuỗi", () => {
    expect(stripThousands("212.5")).toBe("212.5");
    expect(stripThousands("212.50")).toBe("212.50");
    expect(stripThousands(42)).toBe(42);
    expect(stripThousands(undefined)).toBe(undefined);
  });
  it("đọc cả kiểu Mỹ và kiểu Việt có số lẻ", () => {
    for (const x of ["1,250.50", "1.250,50", "1250,50", "1250.50"]) expect(stripThousands(x)).toBe("1250.50");
    expect(stripThousands("1.250")).toBe("1250");
    expect(stripThousands("12,345,678.9")).toBe("12345678.9");
    expect(stripThousands("-50,5")).toBe("-50.5");
    for (const x of ["abc", "1.2.3", "12,34.5.6"]) expect(Number(stripThousands(x))).toBeNaN();
  });
  it("gõ ô USD từng phím: chấm / phẩy đều là dấu thập phân, 2 số lẻ", () => {
    /** Gõ lần lượt từng phím ở cuối ô, trả về chữ đang hiện */
    const type = (keys: string, start = "") => [...keys].reduce((shown, k) => (k === "<" ? formatUsdText(typeUsd(shown.slice(0, -1), shown)) : formatUsdText(typeUsd(shown + k, shown))), start);
    expect(type("1250.50")).toBe("1,250.50");
    expect(type("1250,5")).toBe("1,250.5");
    expect(type("1250.509")).toBe("1,250.50");
    expect(type("1.250")).toBe("1,250");
    expect(type("1250<")).toBe("125");
    expect(type("1250<<<<")).toBe("");
    expect(type("1000000")).toBe("1,000,000");
    expect(type("0.75")).toBe("0.75");
    // Dán cả số
    for (const x of ["1,250.50", "1.250,50", "1250,50"]) expect(formatUsdText(typeUsd(x, ""))).toBe("1,250.50");
    // Xoá một đoạn giữa số
    expect(formatUsdText(typeUsd("1,0", "1,250"))).toBe("10");
  });
  it("hiện số có dấu chấm khi gõ", () => {
    expect(formatThousands("17940000")).toBe("17.940.000");
    expect(formatThousands("17.940.0001")).toBe("179.400.001");
    expect(formatThousands("")).toBe("");
    expect(formatThousands("abc")).toBe("");
  });
});
