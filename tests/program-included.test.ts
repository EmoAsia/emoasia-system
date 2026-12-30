import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { excludedList, includedFromLines, includedList, unlistedServices } from "@/lib/domain/included";
import { accommodations, blockMissing, blocksForQuote, sleepsLastNight, stays, type BlockKind } from "@/lib/domain/program";
import { mealsOf } from "@/lib/data/program-doc";
import { needsNameEn, serviceNameEn } from "@/lib/domain/service-name";
import type { ProductCategory, Unit } from "@/lib/domain/catalog";

const line = (category: ProductCategory, name: string, o: { dayNo?: number | null; unit?: Unit; times?: number; productId?: string } = {}) =>
  ({ dayNo: 1 as number | null, category, name, unit: (category === "HOTEL" ? "ROOM_NIGHT" : "PAX") as Unit, times: 1, quantity: 1, ...o });
const block = (kind: BlockKind, title: string, bodyEn: string, o: { autoKey?: string; autoText?: string; hidden?: boolean } = {}) => ({ kind, title, bodyEn, sort: 0, ...o });

describe("Bao gồm suy từ dịch vụ", () => {
  it("danh sách viết tay chép từ tour: thêm khách sạn, vé bay mà chưa nhắc thì báo; nhắc rồi hoặc không viết tay cả danh sách thì thôi", () => {
    const auto = includedFromLines([line("HOTEL", "Lotus Hotel – Deluxe"), line("FLIGHT", "Hanoi – Da Nang"), line("TRANSPORT", "Xe")], []);
    const list = block("INCLUDED", "Included", "Private airport transfers\nSmall-group day tours with lunch");
    expect(unlistedServices([list], auto)).toEqual(["Accommodation", "Flights"]);
    expect(unlistedServices([{ ...list, bodyEn: `${list.bodyEn}\n3 nights in 4* hotels\nDomestic flights` }], auto)).toEqual([]);
    expect(unlistedServices([block("INCLUDED", "SIM card", "4G data")], auto)).toEqual([]);
  });
  it("gom khách sạn theo đêm, bữa theo chương trình, nhóm dịch vụ", () => {
    const r = includedFromLines(
      [
        line("HOTEL", "Hoa Sen Hotel – Deluxe", { times: 2 }),
        line("TRANSPORT", "Airport pickup", { unit: "VEHICLE_TRIP" }),
        line("CRUISE", "Pearl Cruise – Cabin", { dayNo: 3, unit: "ROOM_NIGHT" }),
        line("WATER", "Water", { dayNo: null, times: 4 }),
      ],
      [{ meals: "D" }, { meals: "B/L" }, { meals: "B/L/D" }],
    );
    expect(r.map((x) => x.title)).toEqual(["Accommodation", "Cruise", "Private transport", "Meals", "Water"]);
    expect(r[0].bodyEn).toBe("2 nights at Hoa Sen Hotel");
    expect(r[3].bodyEn).toBe("2 breakfasts, 2 lunches, 2 dinners");
  });
  it("bữa ăn lưu kiểu cũ của AI (dấu phẩy) vẫn đếm đủ", () => {
    expect(includedFromLines([], [{ meals: "B, L" }, { meals: "B, L, D" }]).map((x) => x.bodyEn)).toEqual(["2 breakfasts, 2 lunches, 1 dinner"]);
    expect(mealsOf("B, L").map(([, l]) => l)).toEqual(["Breakfast", "Lunch"]);
  });
  it("chặng bay giữ cả điểm đi và điểm đến; tên tiếng Anh lấy ở danh mục", () => {
    const r = includedFromLines([line("FLIGHT", "Vé máy bay Hà Nội – Đà Nẵng"), line("FLIGHT", "Vé máy bay Hà Nội – Phú Quốc"), line("JOIN_TOUR", "Tour ghép Hạ Long 1 ngày (tàu)"), line("HOTEL", "Khách sạn Hoa Sen – Deluxe", { productId: "p1" })], [], (id) => (id === "p1" ? "Lotus Hotel – Deluxe Room" : undefined));
    expect(Object.fromEntries(r.map((x) => [x.key, x.bodyEn]))).toEqual({ HOTEL: "1 night at Lotus Hotel", FLIGHT: "Hanoi – Da Nang, Hanoi – Phu Quoc", JOIN_TOUR: "Ha Long Bay day tour" });
  });
  it("dịch vụ đổi thì danh sách đổi theo; phần sales sửa / ẩn giữ nguyên và báo khi đã cũ", () => {
    const one = includedFromLines([line("HOTEL", "Lotus Hotel", { times: 2 }), line("WATER", "Water")], []);
    const blocks = [block("INCLUDED", "Accommodation", "2 nights at Lotus Hotel, lake view", { autoKey: "HOTEL", autoText: "2 nights at Lotus Hotel" }), block("INCLUDED", "Water", "", { autoKey: "WATER", hidden: true }), block("INCLUDED", "Welcome drink", "")];
    expect(includedList(blocks, one).map((x) => [x.title, x.bodyEn, !!x.outdated])).toEqual([["Accommodation", "2 nights at Lotus Hotel, lake view", false], ["Welcome drink", "", false]]);
    const three = includedFromLines([line("HOTEL", "Lotus Hotel", { times: 3 })], []);
    expect(includedList(blocks, three)[0].outdated).toBe(true);
    // Bỏ khách sạn khỏi dịch vụ → không còn hứa với khách, dù sales từng sửa chữ
    expect(includedList(blocks, includedFromLines([line("GUIDE", "Guide")], [])).map((x) => x.title)).toEqual(["Guide", "Welcome drink"]);
  });
  it("đoạn mẫu nói lại điều đã suy được thì không hiện hai lần; danh sách viết tay cả khối thì dùng nguyên", () => {
    const auto = includedFromLines([line("GUIDE", "Guide")], []);
    expect(includedList([block("INCLUDED", "Meals & tickets", "x"), block("INCLUDED", "Transport", "x")], auto).map((x) => x.title)).toEqual(["Guide"]);
    expect(includedList([block("INCLUDED", "Included", "Airport transfers\nWater")], auto).map((x) => x.title)).toEqual(["Included"]);
    // Giá tay (không có dịch vụ): dùng các đoạn đã soạn
    expect(includedList([block("INCLUDED", "Transport", "x")], []).map((x) => x.title)).toEqual(["Transport"]);
  });
  it("đã tính tips, e-visa, bảo hiểm thì bỏ mục đó ở Không bao gồm", () => {
    const ex = [block("EXCLUDED", "Visa", "Vietnam visa fees"), block("EXCLUDED", "Insurance", "Travel insurance"), block("EXCLUDED", "Personal expenses", "Drinks, tips, laundry and other personal expenses; meals not mentioned"), block("EXCLUDED", "Not included", "Tips for guide and driver\nLaundry and tips\nInternational flights")];
    expect(excludedList(ex, ["HOTEL"])).toHaveLength(4);
    expect(excludedList(ex, ["TIPS", "EVISA", "INSURANCE"]).map((x) => [x.title, x.bodyEn])).toEqual([
      ["Personal expenses", "Drinks, laundry and other personal expenses; meals not mentioned"],
      ["Not included", "Laundry\nInternational flights"],
    ]);
  });
  it("báo giá soạn từ tour / thư viện: không chép đoạn mẫu Bao gồm trùng dịch vụ, giữ phần sales sửa", () => {
    const lib = [{ ...block("INCLUDED", "Transport", "x"), isDefault: true, active: true }, { ...block("INCLUDED", "On-trip support", "24/7"), isDefault: true, active: true }, { ...block("POLICY", "Cancellation", "x"), isDefault: true, active: true }];
    expect(blocksForQuote([], lib).map((x) => x.title)).toEqual(["On-trip support", "Cancellation"]);
    expect(blocksForQuote([], lib, false).map((x) => x.title)).toEqual(["Transport", "On-trip support", "Cancellation"]);
    expect(blocksForQuote([block("INCLUDED", "Water", "", { autoKey: "WATER", hidden: true })], lib)[0]).toMatchObject({ autoKey: "WATER", hidden: true });
  });
});

describe("tên dịch vụ gửi khách", () => {
  it.each([
    ["HOTEL", "Khách sạn Hoa Sen Hà Nội – Deluxe", undefined, "Hoa Sen Hanoi Hotel", "Deluxe"],
    ["CRUISE", "Du thuyền Ngọc Trai 2N1Đ – Cabin Deluxe", undefined, "Ngoc Trai Cruise 2D1N", "Cabin Deluxe"],
    ["HOTEL", "Khách sạn Hoa Sen Hà Nội – Deluxe", "Lotus Hotel Hanoi", "Lotus Hotel Hanoi", "Deluxe"],
    ["JOIN_TOUR", "Tour ghép Ninh Bình 1 ngày", undefined, "Ninh Binh day tour", undefined],
    ["HOTEL", "Hanoi Boutique Resort", undefined, "Hanoi Boutique Resort", undefined],
  ] as const)("%s %s (%s) → %s", (category, name, en, want, option) => {
    expect(serviceNameEn({ category, name }, en)).toEqual({ name: want, option });
  });
  it("chỉ nhắc dịch vụ hiện tên cho khách và còn chữ tiếng Việt", () => {
    expect(needsNameEn({ category: "HOTEL", name: "Khách sạn Hoa Sen" })).toBe(true);
    expect(needsNameEn({ category: "HOTEL", name: "Khách sạn Hoa Sen" }, "Lotus Hotel")).toBe(false);
    expect(needsNameEn({ category: "HOTEL", name: "Lotus Hotel" })).toBe(false);
    expect(needsNameEn({ category: "TRANSPORT", name: "Đón sân bay" })).toBe(false);
  });
});

describe("nơi nghỉ của ngày cuối", () => {
  const days = [{ dayNo: 1, overnight: "Hanoi" }, { dayNo: 2, overnight: "Hanoi" }];
  it("ngày cuối chỉ là nơi kết thúc, trừ khi có khách sạn phủ đêm đó", () => {
    expect(stays(days).map((s) => s.nights)).toEqual([1]);
    expect(stays(days.slice(0, 1))).toEqual([]);
    expect(sleepsLastNight(2, [line("HOTEL", "Lotus", { times: 1 })])).toBe(false);
    expect(sleepsLastNight(2, [line("HOTEL", "Lotus", { times: 2 })])).toBe(true);
    expect(stays(days, undefined, true).map((s) => s.nights)).toEqual([2]);
  });
});

it("đoạn chỉ có tiêu đề: mục Bao gồm lưu được, chính sách thì còn thiếu nội dung", () => {
  expect(blockMissing(block("INCLUDED", "Airport pick-up", ""))).toBeNull();
  expect(blockMissing(block("EXCLUDED", "", "Laundry"))).toBeNull();
  expect(blockMissing(block("POLICY", "Cancellation", " "))).toBe("body");
});

describe("Bảng Selected accommodations", () => {
  const days = [["Hanoi"], ["Ha Long"], ["Hanoi"], ["Sapa"], ["Hanoi"]].map(([overnight], i) => ({ dayNo: i + 1, overnight }));
  it("cộng đêm ở cùng khách sạn khi quay lại, tách tàu và hạng phòng, theo thứ tự đêm đầu", () => {
    const r = accommodations(days, [
      line("HOTEL", "Sapa View Hotel – Deluxe", { dayNo: 4 }),
      line("HOTEL", "Lotus Hotel – Superior", { dayNo: 1 }),
      line("HOTEL", "Lotus Hotel – Superior", { dayNo: 3 }),
      line("CRUISE", "Pearl Cruise – Suite", { dayNo: 2, unit: "ROOM_NIGHT" }),
      line("TRANSPORT", "Xe", { dayNo: 1 }),
    ], () => undefined);
    expect(r.map((x) => [x.place, x.nights, x.name, x.room, x.hotel])).toEqual([
      ["Hanoi", 2, "Lotus Hotel", "Superior", true],
      ["Ha Long", 1, "Pearl Cruise", "Suite", false],
      ["Sapa", 1, "Sapa View Hotel", "Deluxe", true],
    ]);
  });
  it("cùng tên hạng phòng ở 2 khách sạn là 2 dòng; ngày chưa có nơi nghỉ vẫn hiện", () => {
    const r = accommodations([{ dayNo: 1 }, { dayNo: 2 }], [line("HOTEL", "A Hotel – Deluxe"), line("HOTEL", "B Hotel – Deluxe")], () => undefined);
    expect(r.map((x) => [x.place, x.name, x.nights])).toEqual([["", "A Hotel", 1], ["", "B Hotel", 1]]);
  });
});
