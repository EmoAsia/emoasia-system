import { describe, expect, it } from "vitest";
import { cleanPlan, composeProgram, planSummary, type ComposeTour, type PlanDay } from "../src/lib/domain/tour-compose";
import type { TourLine } from "../src/lib/domain/tour";
import type { QuoteLine } from "../src/lib/domain/quote";

const tl = (x: Partial<TourLine> & Pick<TourLine, "name" | "category" | "unit">): TourLine => ({ sort: 0, unitCost: 100, quantity: 1, times: 1, ...x });

// Tour Bắc 4 ngày: khách sạn Hà Nội đêm 1–2 (1 dòng 2 đêm), Hạ Long tàu đêm 3, xe từng ngày, nước cả tour
const north: ComposeTour = {
  tour: { id: "N", name: "North 4D", durationDays: 4 },
  days: [
    { dayNo: 1, title: "Arrive Hanoi", cityId: "HN" },
    { dayNo: 2, title: "Hanoi city", cityId: "HN" },
    { dayNo: 3, title: "Ha Long cruise", cityId: "HL" },
    { dayNo: 4, title: "Depart" },
  ],
  lines: [
    tl({ dayNo: 1, name: "Hanoi hotel", category: "HOTEL", unit: "ROOM_NIGHT", times: 2 }),
    tl({ dayNo: 1, name: "Airport transfer", category: "TRANSPORT", unit: "VEHICLE_TRIP" }),
    tl({ dayNo: 2, name: "Temple ticket", category: "TICKET", unit: "PAX" }),
    tl({ dayNo: 3, name: "Ha Long cabin", category: "CRUISE", unit: "ROOM_NIGHT" }),
    tl({ dayNo: null, name: "Water", category: "WATER", unit: "PAX", times: null }),
  ],
};
const ninhBinh: ComposeTour = {
  tour: { id: "NB", name: "Ninh Binh 2D", durationDays: 2 },
  days: [{ dayNo: 1, title: "Hanoi – Ninh Binh", cityId: "NB" }, { dayNo: 2, title: "Ninh Binh – Hanoi" }],
  lines: [
    tl({ dayNo: 1, name: "Ninh Binh hotel", category: "HOTEL", unit: "ROOM_NIGHT" }),
    tl({ dayNo: 1, name: "Boat", category: "TICKET", unit: "PAX" }),
    tl({ dayNo: 2, name: "Bike", category: "TICKET", unit: "PAX" }),
  ],
};
const o = { pax: 2, rooms: 1 };
const names = (ls: Pick<QuoteLine, "name" | "dayNo" | "times">[]) => ls.map((l) => `${l.dayNo ?? "-"}:${l.name}${l.times && l.times > 1 ? `×${l.times}` : ""}`).sort();

describe("composeProgram", () => {
  it("chương trình trống: lấy cả tour nền rồi chèn ngày tour khác vào giữa", () => {
    const plan: PlanDay[] = [
      { from: "tour", tourId: "N", dayNo: 1 },
      { from: "tour", tourId: "N", dayNo: 2 },
      { from: "tour", tourId: "NB", dayNo: 1 },
      { from: "tour", tourId: "NB", dayNo: 2 },
      { from: "tour", tourId: "N", dayNo: 3 },
      { from: "tour", tourId: "N", dayNo: 4 },
    ];
    const r = composeProgram(plan, { days: [{ dayNo: 1 }], lines: [] }, [north, ninhBinh], o, "N");
    expect(r.days.map((d) => `${d.dayNo}:${d.title}`)).toEqual(["1:Arrive Hanoi", "2:Hanoi city", "3:Hanoi – Ninh Binh", "4:Ninh Binh – Hanoi", "5:Ha Long cruise", "6:Depart"]);
    // khách sạn Hà Nội giữ 2 đêm (ngày 1–2 liền nhau), tàu sang ngày 5, nước cả tour từ tour nền (tự tính 6 ngày)
    expect(names(r.added)).toEqual(["-:Water×6", "1:Airport transfer", "1:Hanoi hotel×2", "2:Temple ticket", "3:Boat", "3:Ninh Binh hotel", "4:Bike", "5:Ha Long cabin"].sort());
    expect(r.baseTourId).toBe("N");
    expect(r.kept).toEqual([]);
  });

  it("lấy 1 ngày giữa của chuỗi khách sạn liền đêm → khách sạn chỉ 1 đêm", () => {
    const r = composeProgram([{ from: "tour", tourId: "N", dayNo: 2 }], { days: [], lines: [] }, [north], o);
    expect(names(r.added)).toEqual(["1:Hanoi hotel", "1:Temple ticket"]);
    expect(r.baseTourId).toBeUndefined();
  });

  it("giữ ngày đang có (giá sửa tay giữ nguyên) + chèn ngày tour vào giữa, dịch vụ cả tour giữ của báo giá", () => {
    const current = {
      days: [{ dayNo: 1, title: "My day 1" }, { dayNo: 2, title: "My day 2" }, { dayNo: 3, title: "My day 3" }],
      lines: [
        { dayNo: 1, name: "Hotel A", category: "HOTEL", unit: "ROOM_NIGHT", times: 3, unitCost: 999, key: "a" },
        { dayNo: 3, name: "Show", category: "TICKET", unit: "PAX", times: 1, unitCost: 5, key: "b" },
        { dayNo: null, name: "Tips", category: "TIPS", unit: "PAX", times: 3, unitCost: 1, key: "c" },
      ] as (Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "unitCost"> & { key: string })[],
    };
    const plan: PlanDay[] = [
      { from: "current", dayNo: 1 },
      { from: "current", dayNo: 2 },
      { from: "tour", tourId: "NB", dayNo: 1 },
      { from: "current", dayNo: 3 },
    ];
    const r = composeProgram(plan, current, [north, ninhBinh], o, "N");
    // Hotel A 3 đêm bị cắt: đêm 1–2 liền nhau giữ, đêm 3 nằm ở ngày 4 (chuỗi khác) → dòng 1 đêm riêng
    expect(names(r.kept)).toEqual(["-:Tips×3", "1:Hotel A×2", "4:Hotel A", "4:Show"].sort());
    expect(r.kept.find((l) => l.name === "Show")?.unitCost).toBe(5);
    expect(names(r.added)).toEqual(["3:Boat", "3:Ninh Binh hotel"]);
    // còn giữ ngày cũ → không lấy nước của tour nền, không thay Bao gồm / tên
    expect(r.baseTourId).toBeUndefined();
  });

  it("ngày mới chỉ có tiêu đề, không dịch vụ", () => {
    const r = composeProgram([{ from: "new", title: "Free day in Hoi An" }], { days: [], lines: [] }, [north], o);
    expect(r.days).toEqual([{ dayNo: 1, title: "Free day in Hoi An" }]);
    expect(r.added).toEqual([]);
  });

  it("cùng một ngày tour lấy 2 lần không liền nhau → 2 lần dịch vụ", () => {
    const r = composeProgram([{ from: "tour", tourId: "NB", dayNo: 2 }, { from: "new", title: "x" }, { from: "tour", tourId: "NB", dayNo: 2 }], { days: [], lines: [] }, [ninhBinh], o);
    expect(names(r.added)).toEqual(["1:Bike", "3:Bike"]);
  });
});

describe("cleanPlan", () => {
  it("bỏ ngày / tour không có, ngày mới trống, cắt theo số ngày tối đa", () => {
    const plan: PlanDay[] = [
      { from: "current", dayNo: 9 },
      { from: "tour", tourId: "X", dayNo: 1 },
      { from: "tour", tourId: "N", dayNo: 5 },
      { from: "new", title: "  " },
      { from: "tour", tourId: "N", dayNo: 1 },
      { from: "current", dayNo: 2 },
      { from: "new", title: "Extra" },
    ];
    expect(cleanPlan(plan, 3, [north], 2)).toEqual([{ from: "tour", tourId: "N", dayNo: 1 }, { from: "current", dayNo: 2 }]);
  });
});

describe("planSummary", () => {
  it("đếm theo nguồn", () => {
    expect(planSummary([{ from: "current", dayNo: 1 }, { from: "tour", tourId: "N", dayNo: 1 }, { from: "tour", tourId: "N", dayNo: 2 }, { from: "new", title: "x" }])).toBe("1 ngày giữ · 2 ngày từ tour mẫu · 1 ngày mới cần soạn");
  });
});
