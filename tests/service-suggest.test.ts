import { describe, expect, it } from "vitest";
import { linesForDays, readServicePlan, serviceAiInput } from "../src/lib/domain/service-suggest";

describe("serviceAiInput", () => {
  it("chương trình từng ngày + dịch vụ đã chọn + danh mục mã ngắn, không lộ id", () => {
    const { text, refs } = serviceAiInput({
      adults: 2, children: 1,
      days: [
        { dayNo: 1, title: "Arrive Hanoi", city: "Hà Nội", meals: "D", content: "Pick up at Noi Bai airport, transfer to hotel." },
        { dayNo: 2, title: "Hanoi – Ha Long", city: "Hạ Long", dest: ["Hà Nội", "Hạ Long"] },
        { dayNo: 3, title: "Depart" },
      ],
      current: [{ dayNo: 1, name: "Noi Bai transfer" }, { dayNo: null, name: "Water" }],
      catalog: [
        { id: "uuid-cruise", category: "CRUISE", name: "Ha Long cruise – Deluxe", cities: ["Hạ Long"] },
        { id: "uuid-tips", category: "TIPS", name: "Tips" },
      ],
    });
    expect(refs.get("P1")).toBe("uuid-cruise");
    expect(text).toContain("Day 1: Arrive Hanoi\n  Overnight: Hà Nội\n  Meals: D\n  Content: Pick up at Noi Bai airport, transfer to hotel.");
    expect(text).toContain("Day 2: Hanoi – Ha Long\n  Overnight: Hạ Long\n  Visits: Hà Nội, Hạ Long");
    expect(text).toContain("Day 3: Depart\n  Overnight: (none — last day or not set)");
    expect(text).toContain("<already_selected>\nDay 1: Noi Bai transfer\nWhole trip: Water\n</already_selected>");
    expect(text).toMatch(/P1 \| .+ \| Ha Long cruise – Deluxe \| Hạ Long/);
    expect(text).not.toContain("uuid");
  });
});

describe("readServicePlan", () => {
  const refs = new Map([["P1", "a"], ["P2", "b"], ["P3", "c"]]);
  it("mã → id, ngày ngoài chương trình bỏ, gộp dịch vụ lặp, cả tour = []", () => {
    const r = readServicePlan({
      services: [
        { product: "P1", days: [2, 9], reason: "Ngày 2: ngủ đêm trên tàu" },
        { product: "P9", days: [1], reason: null },
        { product: "P2", days: [], reason: "Cả tour" },
        { product: "P1", days: [3], reason: null },
        { product: "P3", days: [12], reason: null },
      ],
      missing: [{ day: 2, item: "Kayak ticket" }, { day: 99, item: "Show" }, { day: null, item: " " }],
    }, refs, 4);
    expect(r.picks).toEqual([
      { productId: "a", days: [2, 3], reason: "Ngày 2: ngủ đêm trên tàu" },
      { productId: "b", days: [], reason: "Cả tour" },
    ]);
    expect(r.missing).toEqual([{ day: 2, item: "Kayak ticket" }, { item: "Show" }]);
  });
});

describe("linesForDays", () => {
  it("khách sạn: mỗi chuỗi đêm liền nhau 1 dòng", () => {
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [3, 1, 2, 5])).toEqual([{ dayNo: 1, times: 3 }, { dayNo: 5, times: 1 }]);
  });
  it("khách sạn: bỏ đêm của ngày cuối (chương trình 5 ngày = tối đa 4 đêm)", () => {
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [1, 2, 3, 4, 5], 5)).toEqual([{ dayNo: 1, times: 4 }]);
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [5], 5)).toEqual([]);
  });
  it("dịch vụ theo ngày: mỗi ngày 1 dòng; không ngày = cả tour", () => {
    expect(linesForDays({ category: "TICKET", unit: "PAX" }, [2, 4])).toEqual([{ dayNo: 2 }, { dayNo: 4 }]);
    expect(linesForDays({ category: "TIPS", unit: "PAX" }, [])).toEqual([{ dayNo: null }]);
  });
  it("tàu trọn chuyến 2 đêm: ngày 3–5 tính 1 lần ở ngày lên tàu", () => {
    expect(linesForDays({ category: "CRUISE", unit: "PAX", name: "Lan Ha cruise 3D2N" }, [3, 4, 5])).toEqual([{ dayNo: 3 }]);
  });
});
