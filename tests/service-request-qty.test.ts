import { describe, expect, it } from "vitest";
import { hotelNights, requestQuantity, requestQuantityText, requestUnits } from "@/lib/domain/ops";

describe("số lượng yêu cầu dịch vụ", () => {
  it("khách sạn = số phòng × số đêm", () => {
    expect(hotelNights("2027-03-10", "2027-03-13")).toBe(3);
    expect(requestQuantity("HOTEL", 2, "2027-03-10", "2027-03-13")).toBe(6);
    expect(requestQuantityText("HOTEL", 6, "2027-03-10", "2027-03-13")).toBe("2 phòng × 3 đêm");
  });
  it("thiếu / sai check-out → 1 đêm", () => {
    expect(requestQuantity("HOTEL", 3, "2027-03-10")).toBe(3);
    expect(requestQuantity("HOTEL", 3, "2027-03-10", "2027-03-09")).toBe(3);
  });
  it("sửa yêu cầu: số phòng tính ngược", () => {
    expect(requestUnits("HOTEL", 6, "2027-03-10", "2027-03-13")).toBe(2);
    expect(requestUnits("HOTEL", 1, "2027-03-10", "2027-03-13")).toBe(1);
  });
  it("loại khác = số nhập; tối thiểu 1", () => {
    expect(requestQuantity("JOIN_TOUR", 4)).toBe(4);
    expect(requestQuantity("TRANSPORT", 0)).toBe(1);
    expect(requestQuantityText("JOIN_TOUR", 4)).toBe("4 khách");
    expect(requestQuantityText("GUIDE", 2)).toBe("2 ngày");
    expect(requestQuantityText("MEAL", 7)).toBe("7 suất");
    expect(requestQuantityText("VISA", 3)).toBe("3 khách");
  });
});
