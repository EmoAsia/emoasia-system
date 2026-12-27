import { describe, expect, it } from "vitest";
import { quoteAiInput, readQuotePlan } from "../src/lib/domain/quote-ai";

const tours = [
  { id: "uuid-north", code: "N4", name: "North 4D", durationDays: 4, days: [{ dayNo: 1, title: "Arrive Hanoi", city: "Hà Nội" }, { dayNo: 2, title: "Hanoi city", city: "Hà Nội" }] },
  { id: "uuid-nb", name: "Ninh Binh", durationDays: 2, days: [{ dayNo: 1, title: "Ninh Binh" }] },
];

describe("quoteAiInput", () => {
  it("tour gửi bằng mã ngắn, đánh dấu tour đang chọn ở Ref package, chương trình trống ghi (empty)", () => {
    const { text, refs } = quoteAiInput({
      today: "2026-12-27", adults: 2, children: 1, current: [{ dayNo: 1 }],
      trip: { pax: 3, days: 10, travelDateText: "mid-March", refTourId: "uuid-north", customerNotes: "- Ninh Binh\n- no long drives" }, tours,
    });
    expect(refs.get("T1")).toBe("uuid-north");
    expect(refs.get("T2")).toBe("uuid-nb");
    expect(text).toContain("T1 | N4 · North 4D | 4 days | chosen in Ref package");
    expect(text).toContain("  1. Arrive Hanoi [Hà Nội]");
    expect(text).toContain("T2 | Ninh Binh | 2 days\n  1. Ninh Binh");
    expect(text).toContain("<current_program>\n(empty)\n</current_program>");
    expect(text).toContain("Trip length asked: 10 days");
    expect(text).toContain("Dates: mid-March");
    expect(text).not.toContain("uuid-");
  });

  it("chương trình đang có: liệt kê từng ngày", () => {
    const { text } = quoteAiInput({ today: "2026-12-27", adults: 2, children: 0, current: [{ dayNo: 1, title: "Hanoi", city: "Hà Nội" }, { dayNo: 2 }], trip: {}, tours: [] });
    expect(text).toContain("<current_program>\n1. Hanoi [Hà Nội]\n2. (chưa có tiêu đề)\n</current_program>");
    expect(text).toContain("Travellers: 2");
  });
});

describe("readQuotePlan", () => {
  it("đổi mã tour sang id, bỏ bước sai dạng", () => {
    const refs = new Map([["T1", "uuid-north"], ["T2", "uuid-nb"]]);
    const r = readQuotePlan({
      days: [
        { from: "tour", tour: "T1", dayNo: 1, title: null },
        { from: "tour", tour: "T9", dayNo: 1, title: null },
        { from: "current", tour: null, dayNo: 3, title: null },
        { from: "new", tour: null, dayNo: null, title: " Free day " },
        { from: "new", tour: null, dayNo: null, title: null },
        { from: "tour", tour: "T2", dayNo: null, title: null },
      ],
      baseTour: "T1", note: "Lấy North 4D làm nền",
    }, refs);
    expect(r.plan).toEqual([{ from: "tour", tourId: "uuid-north", dayNo: 1 }, { from: "current", dayNo: 3 }, { from: "new", title: "Free day" }]);
    expect(r.baseTourId).toBe("uuid-north");
    expect(r.note).toBe("Lấy North 4D làm nền");
  });
  it("tour nền không có → bỏ", () => {
    expect(readQuotePlan({ days: [], baseTour: "T5", note: null }, new Map()).baseTourId).toBeUndefined();
  });
});
