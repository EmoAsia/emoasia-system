import { describe, expect, it } from "vitest";
import { amountsOff, kidsWithoutAges, missingForQuote, notesWithAges, parseAges, samePrice, splitGuests, unclearItems, droppableExtras, nightsByHotel, swappedOut } from "@/lib/domain/ai-quote";

describe("báo giá bằng AI: phần thuần", () => {
  it("tuổi trẻ em và chia khách theo mốc tuổi", () => {
    expect(parseAges("8, 5")).toEqual([8, 5]);
    expect(parseAges("")).toEqual([]);
    expect(parseAges("8 tuổi")).toBeNull();
    expect(parseAges("25")).toBeNull();
    expect(splitGuests(4, [6])).toEqual({ adults: 3, children: 1, infants: 0 });
    expect(splitGuests(8, [12, 11, 1])).toEqual({ adults: 7, children: 0, infants: 1 });
    expect(splitGuests(2, [5, 3])).toBeNull();
    expect(notesWithAges("- Sapa", [6])).toBe("- Sapa\n- Children ages: 6");
    expect(notesWithAges("- Sapa\n- Children ages: 6", [6])).toBe("- Sapa\n- Children ages: 6");
  });
  it("thiếu ngày đến, số khách, số ngày hoặc nơi muốn đi thì chưa báo giá", () => {
    expect(missingForQuote({})).toHaveLength(4);
    expect(missingForQuote({ travelStart: "2027-04-10", pax: 2, tourProductId: "x" })).toEqual([]);
    expect(missingForQuote({ travelStart: "2027-04-10", pax: 2, days: 5 })).toEqual(["nơi muốn đi"]);
  });
  it("tách điều cần hỏi từ ghi chú của AI", () => {
    expect(unclearItems("Chưa có vé. Cần hỏi: ngày đến, vé máy bay, WhatsApp")).toEqual(["ngày đến", "vé máy bay", "WhatsApp"]);
    expect(unclearItems("KHÁCH NÓNG")).toEqual([]);
  });
  it("số tiền trong tin phải là giá của báo giá hoặc số khách đã nói", () => {
    const p = { currency: "USD" as const, adult: 373, child: 187, total: 1306 };
    expect(amountsOff("USD 373 per adult, $187 for the child. Total USD 1,306.", p)).toEqual([]);
    expect(amountsOff("USD 380 per adult", p)).toEqual(["USD 380"]);
    expect(amountsOff("within your 400 USD budget", p, "budget around 400 usd")).toEqual([]);
    expect(amountsOff("about USD 35 for visa", undefined)).toEqual(["USD 35"]);
    expect(samePrice(p, { ...p })).toBe(true);
    expect(samePrice(p, { ...p, total: 1300 })).toBe(false);
  });
});

it("Notes nhắc trẻ em mà chưa có dòng tuổi thì báo sales", () => {
  for (const n of ["- 3 adults and 1 boy 6 years old", "family with 2 kids", "2 người lớn, 1 bé"]) expect(kidsWithoutAges(n), n).toBe(true);
  for (const n of ["- 4 adults, Sapa", "- 2 kids\n- Children ages: 8, 5", "", undefined, "beautiful bay, personal guide"]) expect(kidsWithoutAges(n), String(n)).toBe(false);
});
describe("hoạt động phụ chưa có giá", () => {
  const l = (name: string, category: string, dayNo: number | null, unitCost: number, productId: string | null = null) => ({ name, category, dayNo, unitCost, productId, times: 1 });
  const son = l("Mỹ Sơn", "TICKET", 3, 150_000, "p1"), rice = l("Làm bánh tráng", "TICKET", 3, 0);
  it("chỉ bỏ vé / phụ thu 0đ AI đề nghị, khi ngày còn điểm khác", () => {
    expect(droppableExtras([son, rice], ["Làm bánh tráng"])).toEqual([rice]);
    expect(droppableExtras([son, rice], [])).toEqual([]);
    expect(droppableExtras([rice], ["Làm bánh tráng"])).toEqual([]);
    const no = [l("Xe lạ", "TRANSPORT", 3, 0), l("KS lạ", "HOTEL", 3, 0), l("Trưa lạ", "MEAL", 3, 0), l("Guide lạ", "GUIDE", 3, 0), l("Có giá", "TICKET", 3, 5), l("Cả tour", "TICKET", null, 0), l("Vé danh mục", "TICKET", 3, 0, "p2")];
    expect(droppableExtras([son, ...no], no.map((x) => x.name))).toEqual([]);
  });
  it("nhắc dùng lại gói có giá của tour mẫu đã bị bỏ", () => {
    const pack = l("Tour riêng Mỹ Sơn + làm bánh tráng", "JOIN_TOUR", 3, 1_150_000);
    expect(swappedOut([pack], [son, rice])[0]).toMatch(/Tour riêng Mỹ Sơn.*1150000.*Làm bánh tráng/);
    expect(swappedOut([pack], [pack, rice])).toEqual([]);
    expect(swappedOut([pack], [son])).toEqual([]);
  });
});

it("nơi nghỉ theo khách sạn đang tính giá; ngày cuối, khách sạn nhiều nơi hoặc tự nhập thì giữ", () => {
  const days = [1, 2, 3].map((dayNo) => ({ dayNo, cityId: "hoian" })), h = (productId: string | null, dayNo: number, times: number) => ({ name: "H", category: "HOTEL", unit: "ROOM_NIGHT", dayNo, times, productId, unitCost: 1 });
  const at = (id: string) => (id === "two" ? ["danang", "hoian"] : [id]);
  const r = nightsByHotel(days, [h("danang", 1, 3)], at);
  expect(r.days.map((x) => x.cityId)).toEqual(["danang", "danang", "hoian"]);
  expect(r.moved).toEqual([{ dayNo: 1, from: "hoian", to: "danang" }, { dayNo: 2, from: "hoian", to: "danang" }]);
  // Ngày chép từ ngày cuối của tour mẫu: chưa có nơi nghỉ thì điền theo khách sạn
  expect(nightsByHotel([{ dayNo: 1, cityId: null }, { dayNo: 2, cityId: null }], [h("sapa", 1, 1)], at)).toEqual({ days: [{ dayNo: 1, cityId: "sapa" }, { dayNo: 2, cityId: null }], moved: [{ dayNo: 1, from: undefined, to: "sapa" }] });
  for (const l of [[h("two", 1, 1)], [h(null, 1, 1)], [h("danang", 1, 1), h("hoian", 1, 1)]]) expect(nightsByHotel(days, l, at).moved).toEqual([]);
});
