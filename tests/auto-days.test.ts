import { describe, expect, it } from "vitest";
import { autoDaysFor, sameAutoDays, syncAutoDays, type AutoDay } from "@/lib/domain/auto-days";

// Hà Nội N1–2, Hạ Long N3, Ninh Bình (đi trong ngày) N4 → nghỉ Hà Nội, về N5
const HN = "hn", HL = "hl", NB = "nb";
const days: AutoDay[] = [
  { dayNo: 1, cityId: HN },
  { dayNo: 2, cityId: HN, title: "Hanoi City Tour" },
  { dayNo: 3, cityId: HL, route: "Hanoi → Ha Long" },
  { dayNo: 4, cityId: HN, destCityIds: [NB], title: "Trang An boat trip" },
  { dayNo: 5, cityId: HN },
];

describe("autoDaysFor", () => {
  it("khách sạn: các đêm nghỉ ở thành phố (trừ ngày cuối)", () => {
    expect(autoDaysFor({ category: "HOTEL", unit: "ROOM_NIGHT", name: "Hoa Sen", cityIds: [HN] }, days)).toEqual({ days: [1, 2, 4], whole: false });
  });
  it("đón / tiễn sân bay: ngày đầu / cuối", () => {
    expect(autoDaysFor({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Đón sân bay Nội Bài", cityIds: [HN] }, days).days).toEqual([1]);
    expect(autoDaysFor({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Tiễn sân bay Nội Bài", cityIds: [HN] }, days).days).toEqual([5]);
    expect(autoDaysFor({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Đón/tiễn sân bay Nội Bài", cityIds: [HN] }, days).days).toEqual([1, 5]);
  });
  it("xe liên tỉnh: ngày chuyển chặng", () => {
    expect(autoDaysFor({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Hà Nội – Hạ Long", cityIds: [HN, HL] }, days).days).toEqual([3]);
  });
  it("guide: mọi ngày ở thành phố (kể cả Destinations)", () => {
    expect(autoDaysFor({ category: "GUIDE", unit: "DAY", name: "Guide Ninh Bình", cityIds: [NB] }, days).days).toEqual([4]);
  });
  it("tour / vé: ngày có nhắc tên, không thì ngày đầu ở thành phố", () => {
    expect(autoDaysFor({ category: "JOIN_TOUR", unit: "PAX", name: "Tràng An boat", cityIds: [NB] }, days).days).toEqual([4]);
    expect(autoDaysFor({ category: "JOIN_TOUR", unit: "PAX", name: "Hanoi city tour", cityIds: [HN] }, days).days).toEqual([2]);
    expect(autoDaysFor({ category: "TICKET", unit: "TICKET", name: "Vé Văn Miếu", cityIds: [HN] }, days).days).toEqual([1]);
  });
  it("không gắn thành phố: cả tour", () => {
    expect(autoDaysFor({ category: "WATER", unit: "PAX", name: "Nước uống" }, days)).toEqual({ days: [], whole: true });
  });
  it("guide / xe theo ngày không gắn thành phố: mọi ngày, không phải cả tour", () => {
    expect(autoDaysFor({ category: "GUIDE", unit: "DAY", name: "Guide tiếng Anh" }, days)).toEqual({ days: days.map((d) => d.dayNo), whole: false });
  });
  it("sameAutoDays không phụ thuộc thứ tự", () => {
    expect(sameAutoDays({ days: [2, 1], whole: false }, { days: [1, 2], whole: false })).toBe(true);
    expect(sameAutoDays({ days: [1], whole: false }, { days: [1, 2], whole: false })).toBe(false);
  });
});

describe("syncAutoDays", () => {
  const guide = { category: "GUIDE" as const, unit: "DAY" as const, name: "Guide Hà Nội", cityIds: [HN] };
  const before: AutoDay[] = [{ dayNo: 1, cityId: HN }, { dayNo: 2, cityId: HN }, { dayNo: 3, cityId: HL }];
  const after: AutoDay[] = [{ dayNo: 1, cityId: HN }, { dayNo: 2, cityId: HL }, { dayNo: 3, cityId: HL }];
  const L = (key: string, dayNo: number) => ({ key, productId: "g", category: "GUIDE" as const, unit: "DAY" as const, name: "Guide", dayNo, times: 1 });
  const make = (b: ReturnType<typeof L>, dayNo: number | null) => ({ ...b, key: `n${dayNo}`, dayNo: dayNo ?? 0 });
  it("dòng tự gán đổi theo chương trình", () => {
    const out = syncAutoDays([L("a", 1), L("b", 2)], before, after, () => guide, make);
    expect(out.map((l) => l.dayNo)).toEqual([1]);
  });
  it("dòng sửa tay giữ nguyên", () => {
    const ls = [L("a", 2)];
    expect(syncAutoDays(ls, before, after, () => guide, make)).toBe(ls);
  });
});
