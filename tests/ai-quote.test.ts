import { describe, expect, it } from "vitest";
import { amountsOff, missingForQuote, notesWithAges, parseAges, samePrice, splitGuests, unclearItems } from "@/lib/domain/ai-quote";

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
