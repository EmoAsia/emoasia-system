import { describe, expect, it } from "vitest";
import { fixTitleDays, sendErrors, titleDays, titleDaysWarning } from "@/lib/domain/quote-check";
import { insertLink, messageVars, renderTemplate } from "@/lib/domain/message";
import { itineraryLink } from "@/lib/domain/quote";

describe("quote-check: tên tour ↔ số ngày", () => {
  it("đọc số ngày trong tên", () => {
    expect(titleDays("7D Northern Vietnam Highlights")).toBe(7);
    expect(titleDays("4D3N Hanoi – Ha Long")).toBe(4);
    expect(titleDays("Best of Vietnam 10 Days")).toBe(10);
    expect(titleDays("Classic 5-day North")).toBe(5);
    expect(titleDays("Hà Nội – Sapa 6N5Đ")).toBe(6);
    expect(titleDays("Hanoi City Tour")).toBeNull();
    expect(titleDays("Route 66 Discovery")).toBeNull();
    expect(titleDays(undefined)).toBeNull();
  });

  it("cảnh báo khi lệch", () => {
    expect(titleDaysWarning("7D Northern Vietnam Highlights", 6)).toContain("7 ngày");
    expect(titleDaysWarning("7D Northern Vietnam Highlights", 7)).toBeNull();
    expect(titleDaysWarning("Hanoi City Tour", 3)).toBeNull();
  });

  it("sửa tên theo số ngày", () => {
    expect(fixTitleDays("7D Northern Vietnam Highlights", 6)).toBe("6D Northern Vietnam Highlights");
    expect(fixTitleDays("4D3N Hanoi", 5)).toBe("5D4N Hanoi");
    expect(fixTitleDays("Best of Vietnam 10 Days", 1)).toBe("Best of Vietnam 1 Day");
    expect(fixTitleDays("Classic 5-day North", 6)).toBe("Classic 6-day North");
    expect(fixTitleDays("Hà Nội – Sapa 6N5Đ", 4)).toBe("Hà Nội – Sapa 4N3Đ");
  });
});

describe("quote-check: lỗi chặn gửi khách", () => {
  const base = { manual: false, lineCount: 3, pricedLines: 0, startDate: "2027-01-10", pricePerPax: 5_000_000 };
  it("đủ điều kiện", () => expect(sendErrors(base)).toEqual([]));
  it("thiếu dịch vụ / giá / ngày", () => {
    expect(sendErrors({ ...base, lineCount: 0 })).toEqual(["Chưa có dịch vụ nào"]);
    expect(sendErrors({ ...base, pricePerPax: 0 })).toEqual(["Giá / khách đang là 0"]);
    expect(sendErrors({ ...base, startDate: undefined })).toEqual(["Chưa có ngày đến"]);
    expect(sendErrors({ ...base, manual: true, pricedLines: 0 })).toEqual(["Bảng giá chưa có dòng nào có giá"]);
    expect(sendErrors({ ...base, manual: true, pricedLines: 1, pricePerPax: 0 })).toEqual([]);
  });
});

describe("message: biến báo giá", () => {
  it("điền link, giá, hạn, RV", () => {
    const v = messageVars({ customer: "Mr. Test Guest", programLink: "https://x/p/abc", pricePerPax: "USD 890", validUntil: "2027-01-20", revision: 2 });
    expect(renderTemplate("{{program_link}} · {{price_per_pax}} · {{valid_until}} · RV{{revision}}", v)).toBe("https://x/p/abc · USD 890 · 20 Jan 2027 · RV2");
  });
});

describe("message: chèn link chương trình", () => {
  it("chèn trước lời chào cuối, không có thì thêm cuối", () => {
    expect(insertLink("Hi A,\n\nHere it is.\n\nBest regards,\nB", "L")).toBe("Hi A,\n\nHere it is.\n\nL\n\nBest regards,\nB");
    expect(insertLink("Hi A,\nHere it is.", "L")).toBe("Hi A,\nHere it is.\n\nL");
  });
});

describe("D24 itinerary link ngoài", () => {
  it("chặn gửi khi nguồn là link mà chưa có link", () => {
    expect(sendErrors({ manual: true, lineCount: 0, pricedLines: 1, startDate: "2026-12-24", pricePerPax: 1, missingItineraryLink: true })).toContain("Chưa có link itinerary");
    expect(sendErrors({ manual: true, lineCount: 0, pricedLines: 1, startDate: "2026-12-24", pricePerPax: 1 })).toEqual([]);
  });
  it("itineraryLink chỉ trả link khi nguồn là LINK", () => {
    expect(itineraryLink({ itinerarySource: "LINK", itineraryUrl: "https://x.test/a" })).toBe("https://x.test/a");
    expect(itineraryLink({ itinerarySource: "BUILDER", itineraryUrl: "https://x.test/a" })).toBeUndefined();
    expect(itineraryLink({ itinerarySource: "LINK" })).toBeUndefined();
    expect(itineraryLink(undefined)).toBeUndefined();
  });
});
