import { describe, expect, it } from "vitest";
import { programChanges, replaceName } from "@/lib/domain/program-diff";

const day = (dayNo: number, x: Record<string, string> = {}) => ({ dayNo, title: `Day ${dayNo}`, descriptionEn: "Walk", ...x });
const line = (dayNo: number, category: string, name: string, times = 1) => ({ dayNo, category: category as never, name, unit: (category === "HOTEL" ? "ROOM_NIGHT" : "PAX") as never, times });

describe("programChanges", () => {
  it("ngày mới / đổi / bỏ + gợi ý thay tên khách sạn", () => {
    const base = { days: [day(1), day(2, { descriptionEn: "Check in at Imperial Hotel" }), day(3)], lines: [line(2, "HOTEL", "Imperial Hotel – Deluxe"), line(3, "GUIDE", "Guide Saigon")] };
    const cur = {
      days: [day(1), day(2, { descriptionEn: "Check in at Imperial Hotel" }), day(3), day(4)],
      lines: [line(1, "MEAL", "Cooking class"), line(2, "HOTEL", "Riverside Hotel – Deluxe")],
    };
    const r = programChanges(base, cur);
    expect(r.map((x) => [x.dayNo, x.kind])).toEqual([[1, "new"], [2, "changed"], [3, "removed"], [4, "new"]]);
    expect(r[1].hotel).toEqual({ from: "Imperial Hotel", to: "Riverside Hotel", inText: true });
    expect(r[2].removed).toEqual(["Guide Saigon"]);
  });
  it("thay tên trong nội dung", () => expect(replaceName("at imperial hotel tonight", "Imperial Hotel", "Riverside Hotel")).toBe("at Riverside Hotel tonight"));
});
