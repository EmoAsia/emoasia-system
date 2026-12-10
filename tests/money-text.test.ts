import { describe, expect, it } from "vitest";
import { formatThousands, stripThousands } from "@/lib/domain/money-text";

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
  it("hiện số có dấu chấm khi gõ", () => {
    expect(formatThousands("17940000")).toBe("17.940.000");
    expect(formatThousands("17.940.0001")).toBe("179.400.001");
    expect(formatThousands("")).toBe("");
    expect(formatThousands("abc")).toBe("");
  });
});
