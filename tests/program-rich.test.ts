import { describe, expect, it } from "vitest";
import { cleanDayImages, formatDayImages, parseDayImages, richBlocks, richInline } from "@/lib/domain/program";

describe("ảnh của ngày", () => {
  it("đọc bản cũ 1 link và bản nhiều dòng có chú thích", () => {
    expect(parseDayImages("https://a.jpg")).toEqual([{ url: "https://a.jpg", caption: undefined }]);
    expect(parseDayImages("https://a.jpg | Ha Long\nhttp://x\nhttps://b.jpg")).toEqual([{ url: "https://a.jpg", caption: "Ha Long" }, { url: "https://b.jpg", caption: undefined }]);
  });
  it("ghi lại + bỏ link không phải https", () => {
    expect(formatDayImages([{ url: "https://a.jpg", caption: "A" }, { url: "ftp://b" }])).toBe("https://a.jpg | A");
    expect(cleanDayImages("http://x")).toBeNull();
  });
});

describe("định dạng nội dung", () => {
  it("đoạn, danh sách, tip", () => {
    expect(richBlocks("Morning walk.\n- Temple\n- Lake\nTip: bring hat")).toEqual([
      { kind: "p", text: "Morning walk." }, { kind: "ul", items: ["Temple", "Lake"] }, { kind: "tip", text: "bring hat" },
    ]);
  });
  it("đậm / nghiêng", () => {
    expect(richInline("Visit **Hoi An** at *night*")).toEqual([{ text: "Visit " }, { text: "Hoi An", b: true }, { text: " at " }, { text: "night", i: true }]);
  });
});
