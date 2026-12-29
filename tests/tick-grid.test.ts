import { describe, expect, it } from "vitest";
import { cityNights, cleanSkips, coverage, coverageGaps, freshMornings, gapSummary, gridRows, joinRoom, lineDays, mealSet, rowCity, runs, setRowDays, skipsAfterInsert, skipsAfterRemove, splitRoom, withBreakfast, type GridLine, packageDays } from "@/lib/domain/tick-grid";

const L = (p: Partial<GridLine> & { key: string }): GridLine => ({ category: "TRANSPORT", unit: "VEHICLE_TRIP", name: "Xe", times: 1, dayNo: null, productId: "x", ...p });

describe("bảng tick dạng lưới", () => {
  it("khách sạn theo đêm: 1 dòng = chuỗi đêm", () => {
    expect(lineDays({ dayNo: 2, category: "HOTEL", unit: "ROOM_NIGHT", times: 3 }, 10)).toEqual([2, 3, 4]);
    expect(lineDays({ dayNo: 2, category: "TRANSPORT", unit: "VEHICLE_TRIP", times: 3 }, 10)).toEqual([2]);
    expect(lineDays({ dayNo: null, category: "WATER", unit: "ITEM", times: 4 }, 10)).toEqual([]);
  });

  it("gộp dòng cùng dịch vụ thành 1 hàng", () => {
    const rows = gridRows([L({ key: "a", dayNo: 1 }), L({ key: "b", dayNo: 4 }), L({ key: "c", dayNo: null, productId: "w", category: "WATER" })], 5);
    expect(rows).toHaveLength(2);
    expect(rows[0].days).toEqual([1, 4]);
    expect(rows[1].whole).toBe(true);
  });

  it("chuỗi ngày liên tiếp", () => {
    expect(runs([6, 1, 2, 3])).toEqual([[1, 3], [6, 6]]);
  });

  it("tick ngày: giữ dòng cũ, thêm dòng mới; khách sạn gộp đêm liền nhau", () => {
    let n = 0;
    const make = (dayNo: number | null, times = 1) => L({ key: `new${++n}`, dayNo, times });
    const car = gridRows([L({ key: "a", dayNo: 1 })], 5)[0];
    const next = setRowDays(car, [1, 3], false, make);
    expect(next.map((l) => [l.key, l.dayNo])).toEqual([["a", 1], ["new1", 3]]);

    const hotel = gridRows([L({ key: "h", dayNo: 1, times: 2, category: "HOTEL", unit: "ROOM_NIGHT" })], 6)[0];
    const h2 = setRowDays(hotel, [1, 2, 3, 5], false, (d, t) => L({ key: `k${d}`, dayNo: d, times: t, category: "HOTEL", unit: "ROOM_NIGHT" }));
    expect(h2.map((l) => [l.key, l.dayNo, l.times])).toEqual([["h", 1, 3], ["k5", 5, 1]]);
  });

  it("đổi sang cả tour", () => {
    const row = gridRows([L({ key: "a", dayNo: 1 }), L({ key: "b", dayNo: 2 })], 3)[0];
    const out = setRowDays(row, [], true, (d) => L({ key: "w", dayNo: d }));
    expect(out).toHaveLength(1);
    expect(out[0].dayNo).toBeNull();
  });

  it("bữa trong chương trình", () => {
    expect([...mealSet("B/L/D")]).toEqual(["B", "L", "D"]);
    expect([...mealSet("bl")]).toEqual(["B", "L"]);
    expect(mealSet(undefined).size).toBe(0);
  });

  it("độ phủ: đêm thiếu khách sạn, bữa gồm trong tour ghép, guide gồm trong du thuyền", () => {
    const days = [
      { dayNo: 1, cityId: "hn", meals: "D" },
      { dayNo: 2, cityId: "hn", meals: "B/L" },
      { dayNo: 3, cityId: "hn", meals: "B" },
      { dayNo: 4, meals: "B" },
    ];
    const lines = [
      { dayNo: 1, category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, times: 2 },
      { dayNo: 2, category: "JOIN_TOUR" as const, unit: "PAX" as const, times: 1 },
    ];
    const cov = coverage(days, lines);
    expect(cov.hotel).toEqual(["ok", "ok", "gap", "none", "none"]);
    expect(cov.meal.slice(0, 4)).toEqual(["gap", "inc", "inc", "none"]);
    expect(cov.guide.slice(0, 2)).toEqual(["none", "inc"]);
    expect(cov.transport.slice(0, 2)).toEqual(["none", "ok"]);
    expect(coverageGaps(cov, days)).toEqual([{ section: "hotel", dayNo: 3 }, { section: "meal", dayNo: 1 }]);
  });

  it("đêm chưa chọn nơi nghỉ vẫn là đêm thiếu khách sạn; chương trình trống tinh thì chưa nhắc", () => {
    const days = [{ dayNo: 1, cityId: "hn" }, { dayNo: 2 }, { dayNo: 3, cityId: "sg" }, { dayNo: 4 }];
    const hotel = { dayNo: 1, category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, times: 1 };
    const gaps = coverageGaps(coverage(days, [hotel]), days);
    expect(gaps).toEqual([{ section: "hotel", dayNo: 2, noStay: true }, { section: "hotel", dayNo: 3 }]);
    expect(gapSummary(gaps)).toBe("đêm ngày 2 chưa chọn nơi nghỉ, khách sạn đêm ngày 3");
    const blank = [{ dayNo: 1 }, { dayNo: 2 }];
    expect(coverageGaps(coverage(blank, []), blank)).toEqual([]);
  });

  it("ô đã quyết không cần thì không còn là thiếu", () => {
    const days = [{ dayNo: 1, cityId: "hn", meals: "D" }, { dayNo: 2, meals: "B" }];
    const cov = coverage(days, [], [{ s: "meal", d: 1, note: "khách tự túc" }]);
    expect(cov.meal[0]).toBe("skip");
    expect(cov.hotel[0]).toBe("gap");
    expect(coverageGaps(cov, days)).toEqual([{ section: "hotel", dayNo: 1 }]);
    expect(cleanSkips([{ s: "meal", d: 5 }, { s: "x", d: 1 }, { s: "hotel", d: 1 }], 2)).toEqual([{ s: "hotel", d: 1 }]);
    expect(gapSummary([{ section: "hotel", dayNo: 3 }, { section: "meal", dayNo: 1 }])).toBe("khách sạn đêm ngày 3, bữa ngày 1");
  });

  it("thành phố của hàng khách sạn + đêm cần ở thành phố", () => {
    const city = (d: number) => (d <= 2 ? "hn" : "sp");
    expect(rowCity([1, 2, 3], city)).toBe("hn");
    const days = [{ dayNo: 1, cityId: "hn" }, { dayNo: 2, cityId: "hn" }, { dayNo: 3, cityId: "sp" }, { dayNo: 4, cityId: "hn" }];
    expect(cityNights(days, "hn")).toEqual([1, 2]);
    expect(cityNights(days, "sp")).toEqual([3]);
  });
});

describe("dòng nhập tay", () => {
  const M = (o: Partial<GridLine>) => ({ key: "k", dayNo: 1, category: "HOTEL", name: "", unit: "ROOM_NIGHT", times: 1, ...o }) as GridLine;
  it("khoá hàng không đổi khi gõ tên; dòng chưa có tên / đang trùng tên không gộp vào nhau", () => {
    const at = (name: string) => gridRows([M({ key: "a", rowId: "x", name }), M({ key: "b", rowId: "x", dayNo: 5, name }), M({ key: "c", rowId: "y", dayNo: 3, name: "KS A" })], 6);
    expect(at("").map((r) => [r.key, r.days])).toEqual([["r:x", [1, 5]], ["r:y", [3]]]);
    expect(at("KS A").map((r) => r.key)).toEqual(["r:x", "r:y"]);
    expect(gridRows([M({ key: "a" }), M({ key: "b", dayNo: 3 })], 6)).toHaveLength(2);
    // tải lại từ DB (không có rowId): cùng tên thì cùng hàng
    expect(gridRows([M({ key: "a", name: "KS A" }), M({ key: "b", dayNo: 3, name: "ks a" })], 6)).toHaveLength(1);
  });
  it("tên khách sạn + hạng phòng", () => {
    expect(joinRoom("KS Mẫu", "Deluxe")).toBe("KS Mẫu – Deluxe");
    expect(splitRoom("KS Mẫu – Deluxe")).toEqual({ hotel: "KS Mẫu", room: "Deluxe" });
    expect(splitRoom(joinRoom("KS Mẫu – Sapa", ""))).toEqual({ hotel: "KS Mẫu - Sapa", room: "" });
    expect(splitRoom(joinRoom("", "Deluxe"))).toEqual({ hotel: "", room: "Deluxe" });
    expect(splitRoom(joinRoom("", "Deluxe").trim())).toEqual({ hotel: "", room: "Deluxe" });
  });
});

describe("thêm / xoá ngày", () => {
  it("ô “không cần” đi theo ngày của nó", () => {
    const skips = [{ s: "meal", d: 2 }, { s: "guide", d: 4 }];
    expect(skipsAfterInsert(skips, 1).map((x) => x.d)).toEqual([3, 5]);
    expect(skipsAfterInsert(skips, 2, 3).map((x) => x.d)).toEqual([2, 7]);
    expect(skipsAfterRemove(skips, 2)).toEqual([{ s: "guide", d: 3 }]);
  });
  it("ngày mới sau đêm khách sạn chọn sẵn bữa sáng; không đụng ngày cũ và ngày sau đêm chưa có khách sạn", () => {
    const hotel = { dayNo: 1, category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, times: 2, name: "Lotus" };
    const days = [1, 2, 3, 4].map((dayNo) => ({ dayNo, meals: undefined as string | undefined }));
    expect(withBreakfast(days, [hotel], [2, 4]).map((d) => d.meals)).toEqual([undefined, "B", undefined, undefined]);
    expect(withBreakfast([{ dayNo: 2, meals: "L" }], [hotel], [2])[0].meals).toBe("L");
    // Chọn khách sạn cho đêm mới: chỉ sáng sau đêm đó, đêm đã có chỗ ngủ thì thôi
    expect(freshMornings([], [hotel], 5)).toEqual([2, 3]);
    expect(freshMornings([hotel], [{ ...hotel, times: 3 }], 5)).toEqual([4]);
    expect(freshMornings([hotel], [{ ...hotel, name: "Khách sạn khác" }], 5)).toEqual([]);
  });
});

describe("sáng xuống du thuyền", () => {
  it("bữa trưa đã gồm trong cabin; bữa tối trên bờ thì vẫn thiếu", () => {
    const days = (m: string) => [{ dayNo: 1, cityId: "hn", meals: "L" }, { dayNo: 2, cityId: "hn", meals: m }, { dayNo: 3 }];
    const boat = { category: "CRUISE", name: "Tàu 2N1Đ", unit: "ROOM_NIGHT", dayNo: 1, times: 1, quantity: 1 };
    expect(coverage(days("B/L") as never, [boat] as never).meal[1]).toBe("inc");
    expect(coverage(days("B/L/D") as never, [boat] as never).meal[1]).toBe("gap");
  });
});

describe("tour ghép nhiều ngày trọn gói", () => {
  it("đọc số ngày từ tên", () => {
    expect(packageDays("Tour ghép Sapa 2 days (Ăn 3 bữa: 2 trưa, 1 tối) Cat cat -Fansipan gồm cabin bus")).toBe(2);
    expect(packageDays("Tour ghép 2N1Đ Bái Đính - Tràng An")).toBe(2);
    expect(packageDays("Tour ghép Ba Bể - Bản Giốc 3N2Đ - Chỉ khởi hành thứ 3 và thứ 6")).toBe(3);
    expect(packageDays("Tour ghép Mekong 3 ngày (Cái Bè - Cần Thơ)")).toBe(3);
    expect(packageDays("Tour ghép tàu Hạ Long 1 ngày (Đã bao gồm xe 2 chiều) · Cozy - 6 hours")).toBe(1);
    expect(packageDays("Tour ghép Hà Nội ghép 1/2 day (Có ăn trưa)")).toBe(1);
  });
  it("đã gồm phòng các đêm giữa và bữa → không báo thiếu", () => {
    const days = [1, 2, 3, 4].map((dayNo) => ({ dayNo, cityId: dayNo < 4 ? "sp" : undefined, meals: "B/L" }));
    const line = { category: "JOIN_TOUR", name: "Tour ghép Sapa 2 days", unit: "PAX", dayNo: 2, times: 1, quantity: 2 };
    const cov = coverage(days as never, [line] as never);
    expect(cov.hotel.slice(0, 4)).toEqual(["gap", "inc", "gap", "none"]);
    expect(cov.meal.slice(0, 4)).toEqual(["gap", "inc", "inc", "gap"]);
  });
});
