import { describe, expect, it } from "vitest";
import { daySights, planWithoutAi, quoteAiInput, readQuotePlan } from "../src/lib/domain/quote-ai";

const tours = [
  { id: "uuid-north", code: "N4", name: "North 4D", durationDays: 4, days: [{ dayNo: 1, title: "Arrive Hanoi", city: "Hà Nội" }, { dayNo: 2, title: "Hanoi city", city: "Hà Nội" }] },
  { id: "uuid-nb", name: "Ninh Binh", durationDays: 2, days: [{ dayNo: 1, title: "Ninh Binh" }] },
];

describe("quoteAiInput", () => {
  it("tour gửi gọn: mã ngắn, không mã tour, nơi nghỉ chỉ ghi khi tiêu đề chưa nhắc", () => {
    const { text, refs } = quoteAiInput({
      adults: 2, children: 1, current: [{ dayNo: 1 }],
      trip: { pax: 3, days: 10, travelDateText: "mid-March", refTourId: "uuid-north", customerNotes: "- Ninh Binh\n- no long drives" },
      tours: [...tours, { id: "uuid-s", name: "South", durationDays: 1, days: [{ dayNo: 1, title: "Cu Chi tunnels", city: "TP. Hồ Chí Minh" }] }],
    });
    expect(refs.get("T1")).toBe("uuid-north");
    expect(text).toContain("T1 North 4D (4 days) — chosen by the sales person\n1 Arrive Hanoi [Hà Nội]");
    expect(text).toContain("T2 Ninh Binh (2 days)\n1 Ninh Binh\n");
    expect(text).toContain("1 Cu Chi tunnels [TP. Hồ Chí Minh]");
    expect(text).toContain("<current_program>\n(empty)\n</current_program>");
    expect(text).toContain("Travellers: 3 (1 children)");
    expect(text).toContain("Dates: mid-March");
    expect(text).not.toContain("uuid-");
  });
  it("tiêu đề đã có tên thành phố (không dấu cũng nhận) → không lặp lại", () => {
    const { text } = quoteAiInput({ adults: 2, children: 0, trip: {}, tours: [], current: [{ dayNo: 1, title: "Ha Noi city tour", city: "Hà Nội" }, { dayNo: 2 }] });
    expect(text).toContain("<current_program>\n1 Ha Noi city tour\n2 (chưa có tiêu đề)\n</current_program>");
  });
});

describe("planWithoutAi", () => {
  const nb = { trip: { refTourId: "uuid-nb" }, current: [{ dayNo: 1 }], tours };
  it("chương trình trống + đã chọn tour + khách không yêu cầu gì khác → lấy nguyên tour, không gọi AI", () => {
    const want = { plan: [{ from: "tour", tourId: "uuid-nb", dayNo: 1 }, { from: "tour", tourId: "uuid-nb", dayNo: 2 }], baseTourId: "uuid-nb" };
    expect(planWithoutAi(nb)).toEqual(want);
    expect(planWithoutAi({ ...nb, trip: { refTourId: "uuid-nb", days: 2 } })).toEqual(want);
  });
  it("khách có yêu cầu, số ngày khác tour, hoặc đang soạn dở → vẫn hỏi AI", () => {
    expect(planWithoutAi({ ...nb, trip: { refTourId: "uuid-nb", customerNotes: "add Sapa" } })).toBeUndefined();
    expect(planWithoutAi({ ...nb, trip: { refTourId: "uuid-nb", days: 5 } })).toBeUndefined();
    expect(planWithoutAi({ ...nb, current: [{ dayNo: 1, title: "Hanoi" }] })).toBeUndefined();
    expect(planWithoutAi({ ...nb, trip: { days: 7 } })).toBeUndefined();
  });
  it("chưa biết gì về khách → không tốn tiền cho AI đoán bừa", () => {
    expect(planWithoutAi({ ...nb, trip: {} })).toBe("nothing");
    expect(planWithoutAi({ ...nb, trip: { refTourId: "da-xoa" } })).toBe("nothing");
  });
});

describe("readQuotePlan", () => {
  it("đổi mã tour sang id, bỏ bước sai dạng", () => {
    const refs = new Map([["T1", "uuid-north"], ["T2", "uuid-nb"]]);
    const r = readQuotePlan({
      days: [
        { from: "tour", tour: "T1", dayNo: 1 },
        { from: "tour", tour: "T9", dayNo: 1 },
        { from: "current", tour: null, dayNo: 3 },
        { from: "blank", tour: null, dayNo: null },
        { from: "tour", tour: "T2", dayNo: null },
      ],
      baseTour: "T1", note: "Lấy North 4D làm nền",
    }, refs);
    expect(r.plan).toEqual([{ from: "tour", tourId: "uuid-north", dayNo: 1 }, { from: "current", dayNo: 3 }, { from: "blank" }]);
    expect(r.baseTourId).toBe("uuid-north");
    expect(r.note).toBe("Lấy North 4D làm nền");
  });
  it("tour nền không có → bỏ", () => {
    expect(readQuotePlan({ days: [], baseTour: "T5", note: null }, new Map()).baseTourId).toBeUndefined();
  });
});

describe("điểm đi trong nội dung ngày", () => {
  it("lấy tên riêng tiêu đề chưa nhắc, bỏ chữ mở câu, không lặp", () => {
    expect(daySights("Ba Na Hills – Golden Bridge", "Visit Linh Ung Pagoda. After lunch, walk to the French Village and Fantasy Park. Golden Bridge again, then Linh Ung Pagoda."))
      .toEqual(["Linh Ung Pagoda", "French Village and Fantasy Park"]);
    expect(daySights("Hanoi", "Enjoy your day. Visit the Temple of Literature.")).toEqual(["Temple of Literature"]);
    expect(daySights("Hanoi", undefined)).toEqual([]);
  });
  it("gửi AI kèm từng ngày tour mẫu", () => {
    const { text } = quoteAiInput({ trip: { days: 2 }, adults: 2, children: 0, current: [], tours: [{ id: "x", name: "Saigon", durationDays: 1, days: [{ dayNo: 1, title: "City Tour", sights: ["War Remnants Museum"] }] }] });
    expect(text).toContain("1 City Tour | also: War Remnants Museum");
  });
});
