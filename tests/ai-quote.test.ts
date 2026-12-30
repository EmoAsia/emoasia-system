import { describe, expect, it } from "vitest";
import { amountsOff, missingForQuote, notesWithAges, parseAges, samePrice, splitGuests, unclearItems, droppableExtras, swappedOut } from "@/lib/domain/ai-quote";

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
