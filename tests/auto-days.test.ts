import { describe, expect, it } from "vitest";
import { autoDaysFor, resizeProgram, sameAutoDays, syncAutoDays, type AutoDay } from "@/lib/domain/auto-days";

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

describe("resizeProgram", () => {
  // 4 ngày: Hà Nội N1–3, về N4 (ngày cuối không Overnight, Hà Nội ở Destinations)
  const d4: AutoDay[] = [{ dayNo: 1, cityId: HN }, { dayNo: 2, cityId: HN }, { dayNo: 3, cityId: HN }, { dayNo: 4, destCityIds: [HN] }];
  const hotel = { key: "h", productId: "ks", category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, name: "KS", dayNo: 1, times: 3 };
  const guide = (dayNo: number) => ({ key: `g${dayNo}`, productId: "g", category: "GUIDE" as const, unit: "DAY" as const, name: "Guide", dayNo, times: 1 });
  it("thêm ngày: ngày cuối cũ lấy lại Overnight, ngày mới trống", () => {
    const r = resizeProgram(d4, [hotel], 5);
    expect(r.days.map((d) => [d.dayNo, d.cityId ?? null, d.destCityIds ?? []])).toEqual([[1, HN, []], [2, HN, []], [3, HN, []], [4, HN, []], [5, null, []]]);
    expect(r.lines).toEqual([hotel]);
  });
  it("bớt ngày: ngày cuối mới bỏ Overnight, khách sạn cắt đêm, dịch vụ ngày bỏ bị xoá", () => {
    const r = resizeProgram(d4, [hotel, guide(3), guide(4)], 3);
    expect(r.days.at(-1)).toEqual({ dayNo: 3, cityId: undefined, overnight: undefined, destCityIds: [HN] });
    expect(r.lines.find((l) => l.key === "h")?.times).toBe(2);
    expect(r.lines.map((l) => l.key)).toEqual(["h", "g3"]);
    expect([r.removedDays, r.removedLines, r.trimmed]).toEqual([1, 1, 1]);
  });
  it("thêm ngày rồi tự gán lại guide đang tự gán", () => {
    const g = { category: "GUIDE" as const, unit: "DAY" as const, name: "Guide Hà Nội", cityIds: [HN] };
    const lines = [1, 2, 3, 4].map(guide);
    const r = resizeProgram(d4, lines, 5);
    const out = syncAutoDays(r.lines, d4, r.days, () => g, (b, dayNo) => ({ ...b, key: `n${dayNo}`, dayNo: dayNo ?? 0 }));
    // N5 trống (chưa có thành phố) nên guide giữ N1–4 nhưng N4 giờ là Overnight → vẫn tự gán
    expect(out.map((l) => l.dayNo)).toEqual([1, 2, 3, 4]);
    const g2 = { ...g, cityIds: undefined };
    const out2 = syncAutoDays(r.lines, d4, r.days, () => g2, (b, dayNo) => ({ ...b, key: `n${dayNo}`, dayNo: dayNo ?? 0 }));
    expect(out2.map((l) => l.dayNo)).toEqual([1, 2, 3, 4, 5]);
  });
  it("bớt ngày: tiễn sân bay chuyển sang ngày cuối mới, guide tự gán giữ tự gán", () => {
    const d5: AutoDay[] = [...d4.slice(0, 3), { dayNo: 4, cityId: HN }, { dayNo: 5, destCityIds: [HN] }];
    const tf = { category: "TRANSPORT" as const, unit: "VEHICLE_TRIP" as const, name: "Đón/tiễn sân bay Nội Bài", cityIds: [HN] };
    const L = (dayNo: number) => ({ key: `t${dayNo}`, productId: "t", category: "TRANSPORT" as const, unit: "VEHICLE_TRIP" as const, name: tf.name, dayNo, times: 1 });
    const r = resizeProgram(d5, [L(1), L(5)], 3);
    const out = syncAutoDays(r.lines, d5, r.days, () => tf, (b, dayNo) => ({ ...b, key: `n${dayNo}`, dayNo: dayNo ?? 0 }));
    expect(out.map((l) => l.dayNo)).toEqual([1, 3]);
  });
});
