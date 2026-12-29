import { describe, expect, it } from "vitest";
import { linesForDays, pickNewLines, serviceAiInput, type SuggestLine } from "../src/lib/domain/service-suggest";

describe("serviceAiInput", () => {
  const base = { adults: 2, children: 1, infants: 0, current: [], sheet: { rules: ["r"] } };
  it("bảng giá, chương trình, yêu cầu của khách; dịch vụ đã chọn gộp theo tên", () => {
    const text = serviceAiInput({
      ...base, startDate: "2027-03-01", request: " hotel 4* ",
      days: [
        { dayNo: 1, title: "Arrive Hanoi", city: "Hanoi", meals: "D", content: "Pick up at Noi Bai airport." },
        { dayNo: 2, title: "Hanoi – Ha Long", city: "Ha Long", dest: ["Hanoi"] },
        { dayNo: 3, title: "Depart", city: "Hanoi" },
      ],
      current: [{ dayNo: 1, name: "Car" }, { dayNo: 3, name: "Car" }, { dayNo: null, name: "Water" }],
    });
    expect(text).toContain('<price_sheet>\n{"rules":["r"]}\n</price_sheet>');
    expect(text).toContain('travellers="2 adults, 1 children, 0 infants" arrival="2027-03-01"');
    expect(text).toContain("Day 1: Arrive Hanoi\nOvernight: Hanoi\nMeals: D\nPick up at Noi Bai airport.");
    // ngày cuối có thành phố (nơi kết thúc) nhưng không có đêm nghỉ
    expect(text).toContain("Day 3: Depart\n</program>");
    expect(text).toContain("<customer_request>\nhotel 4*\n</customer_request>");
    expect(text).toContain("Car: day 1, 3\nWater: whole trip");
  });
  it("nội dung ngày dài không bị cắt mất phần buổi chiều; không có yêu cầu thì bỏ khối đó", () => {
    const content = `${"Morning visit. ".repeat(80)}Afternoon: Trang An boat trip.`;
    const text = serviceAiInput({ ...base, days: [{ dayNo: 1, content }] });
    expect(text).toContain("Trang An boat trip");
    expect(text).not.toContain("customer_request");
  });
});

describe("pickNewLines", () => {
  const L = (x: Partial<SuggestLine>): SuggestLine => ({ productId: "a", dayNo: 1, category: "TICKET", name: "Vé", unit: "TICKET", unitCost: 100, quantity: 2, times: 1, perPax: null, km: null, ...x });
  it("chỉ lấy dòng mới, gộp theo dịch vụ, cộng vốn, báo dòng chưa có giá", () => {
    const water = L({ productId: "w", dayNo: null, category: "WATER", name: "Nước", times: 3 });
    const r = pickNewLines([{ productId: "w", name: "Nước", dayNo: null }, { productId: "a", name: "Vé", dayNo: 1 }], [
      { ...water, times: 2 }, L({}), L({ dayNo: 3 }), L({ dayNo: 2 }),
      L({ productId: "h", category: "HOTEL", name: "KS", unit: "ROOM_NIGHT", dayNo: 1, times: 2, quantity: 1, unitCost: 1000 }),
      L({ productId: null, name: "Show", dayNo: 2, unitCost: 0 }),
    ], 4);
    expect(r.map((x) => [x.name, x.days, x.cost, !!x.noPrice])).toEqual([["KS", [1, 2], 2000, false], ["Vé", [2, 3], 400, false], ["Show", [2], 0, true]]);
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
