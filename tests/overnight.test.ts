import { describe, expect, it } from "vitest";
import { canonicalPlace, overnightWarnings, placeFromLine, staysForNight, usedPlaces } from "../src/lib/domain/overnight";

const H = (dayNo: number | null, times: number, name: string, category: "HOTEL" | "CRUISE" | "TICKET" = "HOTEL") => ({ category, unit: category === "TICKET" ? ("TICKET" as const) : ("ROOM_NIGHT" as const), dayNo, times, name });

describe("nơi nghỉ đêm", () => {
  it("tên nơi nghỉ bỏ hạng phòng", () => {
    expect(placeFromLine("Hoa Sen Hotel – Deluxe")).toBe("Hoa Sen Hotel");
    expect(placeFromLine("Ngoc Trai Cruise 2D1N · Cabin")).toBe("Ngoc Trai Cruise 2D1N");
    expect(placeFromLine("La Siesta - Premium")).toBe("La Siesta");
    expect(placeFromLine("Sapa Lodge")).toBe("Sapa Lodge");
  });
  it("dòng khách sạn nhiều đêm phủ các ngày kế tiếp; bỏ dòng không có ngày / không phải phòng đêm", () => {
    const lines = [H(1, 2, "Hoa Sen Hotel – Deluxe"), H(3, 1, "Ngoc Trai Cruise", "CRUISE"), H(null, 3, "KS chung"), H(1, 1, "Vé", "TICKET")];
    expect(staysForNight(1, lines)).toEqual([{ value: "Hoa Sen Hotel", label: "Hoa Sen Hotel – Deluxe · đêm 1/2" }]);
    expect(staysForNight(2, lines).map((x) => x.label)).toEqual(["Hoa Sen Hotel – Deluxe · đêm 2/2"]);
    expect(staysForNight(3, lines).map((x) => x.value)).toEqual(["Ngoc Trai Cruise"]);
    expect(staysForNight(4, lines)).toEqual([]);
  });
  it("nơi đã dùng: gom hoa / thường, nhiều trước, lấy cách viết phổ biến", () => {
    expect(usedPlaces(["Hanoi", "hanoi ", "Hanoi", "Sapa", "  ", undefined, "Ha Long Bay", "Ha Long Bay"])).toEqual(["Hanoi", "Ha Long Bay", "Sapa"]);
    expect(canonicalPlace("HANOI", ["Hanoi", "Sapa"])).toBe("Hanoi");
    expect(canonicalPlace(" Hue  City ", ["Hanoi"])).toBe("Hue City");
  });
  it("cảnh báo lệch (bỏ ngày cuối; không có khách sạn nào thì không cảnh báo)", () => {
    const days = [{ dayNo: 1, overnight: "Hanoi" }, { dayNo: 2 }, { dayNo: 3, overnight: "Sapa" }, { dayNo: 4, overnight: "x" }];
    expect(overnightWarnings(days, [])).toEqual([]);
    expect(overnightWarnings(days, [H(1, 2, "Hoa Sen")])).toEqual([
      "Ngày 2: có khách sạn nhưng chưa ghi nơi nghỉ đêm",
      "Ngày 3: có nơi nghỉ đêm nhưng không có dòng khách sạn phủ đêm đó",
    ]);
  });
});

describe("so khớp nơi nghỉ", () => {
  it("bỏ dấu cách / dấu / ký tự đặc biệt", async () => {
    const { placeKey } = await import("../src/lib/domain/overnight");
    expect(placeKey("Ha Noi")).toBe(placeKey("Hanoi"));
    expect(placeKey("Hà Nội")).toBe("hanoi");
    expect(placeKey("Ha Long Bay")).toBe(placeKey("Halong-Bay"));
    expect(canonicalPlace("ha noi", ["Hanoi"])).toBe("Hanoi");
  });
});
