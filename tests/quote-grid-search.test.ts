import { describe, expect, it } from "vitest";
import { autoRegions, matchSearch, quoteSortOf } from "@/lib/domain/tick-grid";
import { opsServicesFromQuote } from "@/lib/domain/quote-ops";

describe("ô tìm ở bảng tính giá", () => {
  it("không dấu, không cần đúng thứ tự, nhiều từ", () => {
    expect(matchSearch("deluxe hoa sen", "Khách sạn Hoa Sen Hà Nội", "Deluxe")).toBe(true);
    expect(matchSearch("dem phuong", "Phượng Hoàng", "Đêm")).toBe(true);
    expect(matchSearch("suite hoa sen", "Khách sạn Hoa Sen Hà Nội", "Deluxe")).toBe(false);
    expect(matchSearch("  ", "Gì cũng được")).toBe(true);
  });
  it("viết tắt chữ đầu (từ 3 chữ), kèm loại phòng", () => {
    expect(matchSearch("lcbh", "La Casa Boutique Hotel", "Superior")).toBe(true);
    expect(matchSearch("lcbh superior", "La Casa Boutique Hotel", "Superior")).toBe(true);
    expect(matchSearch("lx", "La Casa Boutique Hotel")).toBe(false);
  });
});

describe("miền tự bật", () => {
  it("theo nơi nghỉ + dịch vụ đã chọn, đúng thứ tự; chưa có gì thì 4 miền trong nước", () => {
    expect(autoRegions(["SOUTH", undefined], ["NORTH", "NORTH"])).toEqual(["NORTH", "SOUTH"]);
    expect(autoRegions([], [])).toEqual(["NORTH", "CENTRAL", "SOUTH", "PHU_QUOC"]);
  });
  it("thứ tự dịch vụ = số nhỏ nhất của các lựa chọn", () => {
    expect(quoteSortOf([{ product: {} }, { product: { quoteSort: 30 } }, { product: { quoteSort: 20 } }])).toBe(20);
    expect(quoteSortOf([{ product: {} }])).toBeUndefined();
  });
});

it("báo giá nửa phòng sang điều hành thành đủ phòng × đêm", () => {
  const [s] = opsServicesFromQuote([{ sort: 0, dayNo: 1, category: "HOTEL", name: "KS", unit: "ROOM_NIGHT", unitCost: 1_000_000, quantity: 1.5, times: 3 }], "2027-01-01", new Map(), new Map());
  expect(s.quantity).toBe(6);
});
