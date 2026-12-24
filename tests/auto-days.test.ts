import { describe, expect, it } from "vitest";
import { autoDaysFor, insertProgramDay, moveProgramDay, movedDayNo, removeProgramDay, resizeProgram, sameAutoDays, syncAutoDays, type AutoDay, type AutoProduct } from "@/lib/domain/auto-days";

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
  it("bớt ngày: ngày cuối mới giữ Overnight, khách sạn cắt đêm, dịch vụ ngày bỏ bị xoá", () => {
    const r = resizeProgram(d4, [hotel, guide(3), guide(4)], 3);
    expect(r.days.at(-1)).toEqual({ dayNo: 3, cityId: HN });
    expect(r.lines.find((l) => l.key === "h")?.times).toBe(2);
    expect(r.lines.map((l) => l.key)).toEqual(["h", "g3"]);
    expect([r.removedDays, r.removedLines, r.trimmed]).toEqual([1, 1, 1]);
  });
  it("bớt ngày: không đếm dòng tự gán vào câu hỏi", () => {
    const P = { category: "GUIDE" as const, unit: "DAY" as const, name: "Guide" };
    const r = resizeProgram(d4, [1, 2, 3, 4].map(guide), 3, 60, () => P);
    expect([r.removedLines, r.lost]).toEqual([1, 0]);
    const r2 = resizeProgram(d4, [guide(4)], 3, 60, () => P); // chỉ N4 = sửa tay
    expect(r2.lost).toBe(1);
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

describe("chèn / xoá ngày giữa chương trình", () => {
  // Hà Nội N1–2, Hạ Long N3, về N4
  const d4: AutoDay[] = [{ dayNo: 1, cityId: HN }, { dayNo: 2, cityId: HN }, { dayNo: 3, cityId: HL }, { dayNo: 4 }];
  const P: Record<string, AutoProduct> = {
    ks: { category: "HOTEL", unit: "ROOM_NIGHT", name: "KS", cityIds: [HN] },
    g: { category: "GUIDE", unit: "DAY", name: "Guide" },
    v: { category: "TICKET", unit: "TICKET", name: "Vé Hạ Long", cityIds: [HL] },
  };
  const of = (id: string) => P[id];
  const make = <T extends { key: string }>(b: T, dayNo: number | null, times?: number) => ({ ...b, key: `${b.key}-${dayNo}`, dayNo, times: times ?? 1 });
  const ks = { key: "ks", productId: "ks", category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, name: "KS", dayNo: 1, times: 2 };
  const g = (d: number) => ({ key: `g${d}`, productId: "g", category: "GUIDE" as const, unit: "DAY" as const, name: "Guide", dayNo: d, times: 1 });
  const v = { key: "v", productId: "v", category: "TICKET" as const, unit: "TICKET" as const, name: "Vé Hạ Long", dayNo: 3, times: 1 };
  const nights = (ls: { productId: string | null; dayNo: number | null; times: number }[], id: string) => ls.filter((l) => l.productId === id).map((l) => [l.dayNo, l.times]);
  const dayNos = (ls: { productId: string | null; dayNo: number | null }[], id: string) => ls.filter((l) => l.productId === id).map((l) => l.dayNo).sort((a, b) => (a ?? 0) - (b ?? 0));

  it("chèn giữa 2 ngày Hà Nội: ngày mới ở Hà Nội, KS thêm 1 đêm, guide kéo thêm, vé dời theo", () => {
    const r = insertProgramDay(d4, [ks, g(1), g(2), g(3), g(4), v], 1, of, make);
    expect(r.days.map((d) => [d.dayNo, d.cityId ?? null])).toEqual([[1, HN], [2, HN], [3, HN], [4, HL], [5, null]]);
    expect(nights(r.lines, "ks")).toEqual([[1, 3]]);
    expect(dayNos(r.lines, "g")).toEqual([1, 2, 3, 4, 5]);
    expect(dayNos(r.lines, "v")).toEqual([4]);
  });
  it("chèn sau ngày cuối: ngày mới trống", () => {
    const r = insertProgramDay(d4, [ks], 4, of, make);
    expect(r.days.map((d) => d.dayNo)).toEqual([1, 2, 3, 4, 5]);
    expect(nights(r.lines, "ks")).toEqual([[1, 2]]);
  });
  it("xoá ngày giữa: KS bớt đêm, dịch vụ riêng ngày đó bị xoá, ngày sau dồn lên", () => {
    const r = removeProgramDay(d4, [ks, g(1), g(2), g(3), g(4), v], 2, of, make);
    expect(r.days.map((d) => [d.dayNo, d.cityId ?? null])).toEqual([[1, HN], [2, HL], [3, null]]);
    expect(nights(r.lines, "ks")).toEqual([[1, 1]]);
    expect(dayNos(r.lines, "g")).toEqual([1, 2, 3]);
    expect(dayNos(r.lines, "v")).toEqual([2]);
    // guide tự gán không tính; KS tự gán không tính
    expect([r.lost, r.trimmed]).toEqual([0, 0]);
  });
  it("đếm dòng sửa tay bị mất / bớt đêm", () => {
    const ks1 = { ...ks, times: 3 }; // 3 đêm ≠ quy tắc → sửa tay
    const r = removeProgramDay(d4, [ks1, g(3), v], 3, of, make); // g3 sửa tay bị mất, vé N3 tự gán không đếm
    expect([r.lost, r.trimmed]).toEqual([1, 1]);
  });
  it("chuyển ngày: dịch vụ đi theo ngày, KS tự gán tính lại theo nơi ngủ", () => {
    const r = moveProgramDay(d4, [ks, g(1), g(2), g(3), g(4), v], 3, 1, of, make); // Hạ Long lên đầu
    expect(r.days.map((d) => [d.dayNo, d.cityId ?? null])).toEqual([[1, HL], [2, HN], [3, HN], [4, null]]);
    expect(nights(r.lines, "ks")).toEqual([[2, 2]]);
    expect(dayNos(r.lines, "v")).toEqual([1]);
    expect(dayNos(r.lines, "g")).toEqual([1, 2, 3, 4]);
    expect(r.trimmed).toBe(0);
  });
  it("chuyển ngày tách đêm khách sạn; kéo về lại đúng như cũ (cả khách sạn sửa tay)", () => {
    const tay = { ...ks, key: "x", productId: null as unknown as string, name: "KS tự nhập", unitCost: 9, quantity: 1 };
    for (const l of [ks, tay]) {
      const a = moveProgramDay(d4, [l], 3, 2, of, make);
      expect(a.lines.map((x) => [x.dayNo, x.times])).toEqual([[1, 1], [3, 1]]);
      const b = moveProgramDay(a.days, a.lines, 2, 3, of, make);
      expect(b.days).toEqual(d4);
      expect(b.lines.map((x) => [x.dayNo, x.times])).toEqual([[1, 2]]);
    }
  });
  it("đón / tiễn sân bay giữ ở ngày đầu / cuối; vé tự gán vẫn đi theo ngày của nó", () => {
    const air: AutoProduct = { category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Đón/tiễn sân bay Nội Bài", cityIds: [HN] };
    const hn: AutoProduct = { category: "TICKET", unit: "TICKET", name: "Vé Văn Miếu", cityIds: [HN] };
    const A = (d: number) => ({ key: `a${d}`, productId: "a", category: "TRANSPORT" as const, unit: "VEHICLE_TRIP" as const, name: air.name, dayNo: d, times: 1 });
    const r = moveProgramDay(d4, [A(1), A(4), { ...v, productId: "h", name: hn.name, dayNo: 1 }], 1, 2, (id) => (id === "a" ? air : hn), make);
    expect(dayNos(r.lines, "a")).toEqual([1, 4]);
    expect(dayNos(r.lines, "h")).toEqual([2]);
  });
  it("chuyển ra ngày cuối: đêm khách sạn sửa tay rơi vào ngày cuối thì bớt và báo", () => {
    const tay = { ...ks, productId: null as unknown as string, name: "KS tự nhập" };
    const r = moveProgramDay(d4, [tay], 2, 4, of, make);
    expect(r.lines.map((x) => [x.dayNo, x.times])).toEqual([[1, 1]]);
    expect(r.trimmed).toBe(1);
    expect(moveProgramDay(d4, [tay], 2, 2, of, make).days).toBe(d4);
    expect([1, 2, 3, 4].map(movedDayNo(4, 2, 4))).toEqual([1, 4, 2, 3]);
  });
  it("xoá ngày đầu của chuỗi đêm", () => {
    const r = removeProgramDay(d4, [ks], 1, of, make);
    expect(nights(r.lines, "ks")).toEqual([[1, 1]]);
  });
});

describe("chèn cả đoạn tour mẫu", () => {
  it("vé đặt tay giữ ngày đã dời; guide tự gán tính lại theo chương trình mới", async () => {
    const { realignAfterInsert } = await import("@/lib/domain/auto-days");
    const products: Record<string, AutoProduct> = { v: { category: "TICKET", unit: "TICKET", name: "Vé múa rối", cityIds: [HN] } as AutoProduct };
    const base = { productId: "v", category: "TICKET", name: "Vé múa rối", unit: "TICKET", times: 1 };
    const lines = [{ ...base, key: "a", dayNo: 4 }] as never[];
    const after = [{ dayNo: 1, cityId: "sg" }, ...days.map((d) => ({ ...d, dayNo: d.dayNo + 1 }))];
    const out = realignAfterInsert(days, lines, after, [{ ...base, key: "a", dayNo: 5 }] as never[], (id) => products[id], (b, dayNo) => ({ ...(b as object), dayNo }) as never);
    expect(out.map((l) => (l as { dayNo: number }).dayNo)).toEqual([5]);
  });
});
