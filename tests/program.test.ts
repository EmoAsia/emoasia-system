import { describe, expect, it } from "vitest";
import { destinations, isExpired, newShareToken, quoteValidUntil, stays, suggestDescription } from "@/lib/domain/program";
import type { QuoteLine } from "@/lib/domain/quote";

describe("chương trình", () => {
  const days = [
    { dayNo: 1, overnight: "Hanoi" },
    { dayNo: 2, overnight: "hanoi" },
    { dayNo: 3, overnight: "Lan Ha Bay cruise" },
    { dayNo: 4, overnight: "Hanoi" },
    { dayNo: 5 },
  ];
  it("gộp đêm liên tiếp cùng nơi", () => {
    expect(stays(days, "2027-03-10").map((s) => [s.place, s.nights, s.checkIn, s.checkOut])).toEqual([
      ["Hanoi", 2, "2027-03-10", "2027-03-12"],
      ["Lan Ha Bay cruise", 1, "2027-03-12", "2027-03-13"],
      ["Hanoi", 1, "2027-03-13", "2027-03-14"],
    ]);
    expect(destinations(days)).toEqual(["Hanoi", "Lan Ha Bay cruise", "Hanoi"]);
  });
  it("mô tả gợi ý từ danh mục, bỏ trùng", () => {
    const L = (dayNo: number, productId?: string) => ({ dayNo, productId, sort: 0, category: "TRANSPORT", name: "", unit: "ITEM", unitCost: 0, quantity: 1, times: 1 }) as QuoteLine;
    const desc = { a: "Cruise on the bay.", b: "Visit the cave." } as Record<string, string>;
    expect(suggestDescription(2, [L(2, "a"), L(2, "b"), L(2, "a"), L(3, "b"), L(2)], (id) => desc[id])).toBe("Cruise on the bay.\n\nVisit the cave.");
  });
  it("hiệu lực và mã link", () => {
    expect(quoteValidUntil(undefined, "2026-12-01T03:00:00Z", 14)).toBe("2026-12-15");
    expect(quoteValidUntil("2026-12-20", "2026-12-01T03:00:00Z")).toBe("2026-12-20");
    expect(isExpired("2026-12-15", "2026-12-16")).toBe(true);
    expect(isExpired("2026-12-15", "2026-12-15")).toBe(false);
    const t = newShareToken((n) => new Uint8Array(n).map((_, i) => i * 7));
    expect(t).toHaveLength(24);
    expect(t).toMatch(/^[a-zA-Z2-9]+$/);
  });
});
