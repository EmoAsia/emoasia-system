import { describe, expect, it } from "vitest";
import { includedFromLines, isAutoIncluded } from "@/lib/domain/program";

describe("includedFromLines", () => {
  it("gom khách sạn theo đêm, bữa theo chương trình, nhóm dịch vụ", () => {
    const r = includedFromLines(
      [
        { dayNo: 1, category: "HOTEL", name: "Hoa Sen Hotel – Deluxe", unit: "ROOM_NIGHT", times: 2, quantity: 1 },
        { dayNo: 1, category: "TRANSPORT", name: "Airport pickup", unit: "VEHICLE_TRIP", times: 1, quantity: 1 },
        { dayNo: 3, category: "CRUISE", name: "Pearl Cruise – Cabin", unit: "ROOM_NIGHT", times: 1, quantity: 1 },
        { dayNo: null, category: "WATER", name: "Water", unit: "PAX", times: 4, quantity: 2 },
      ],
      [{ meals: "D" }, { meals: "B/L" }, { meals: "B/L/D" }],
    );
    expect(r.map((x) => x.title)).toEqual(["Accommodation", "Cruise", "Private transport", "Meals", "Water"]);
    expect(r[0].bodyEn).toBe("2 nights at Hoa Sen Hotel");
    expect(r[3].bodyEn).toBe("2 breakfasts, 2 lunches, 2 dinners");
  });
  it("nhận ra đoạn tự sinh theo tiêu đề", () => {
    expect(isAutoIncluded({ kind: "INCLUDED", title: "Meals" })).toBe(true);
    expect(isAutoIncluded({ kind: "INCLUDED", title: "Welcome dinner" })).toBe(false);
    expect(isAutoIncluded({ kind: "EXCLUDED", title: "Meals" })).toBe(false);
  });
});
