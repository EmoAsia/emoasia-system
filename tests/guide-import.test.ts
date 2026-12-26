import { describe, expect, it } from "vitest";
import { GUIDE_IMPORT_TAG, buildGuidePlan, looksPersonal, parseGuides } from "@/lib/import/guides";

// Dữ liệu GIẢ, cùng bố cục với tab GUIDE của file điều hành
const GUIDES = [
  ["", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ", "", "", "", "STT", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ", "THÔNG TIN", "", "", "STT", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ"],
  ["", "MIỀN BẮC", "", "", "", "", "", "", "", "MIỀN TRUNG", "", "", "", "", "", "", "", "MIỀN NAM"],
  ["1", "Mr. A", "0900 000 001", "EL ", "5*", "Nguyen Van A\n001080000000\nDOB 01/01/1980\nHa Noi", "", "", "1", "Mr. B", "0900 000 002/ \n0900 000 003", "French", "ok", "CCCD 000000000000", "", "", "1", "Ms. C", "0900 000 004", "EL"],
  ["2", "Mr. D", "", "EL", "Nguyen Van D\n000000000000\nDOB 01/01/2000\nQuê quán: X", "", "", "", "2", "E Guide 0900000005"],
  ["3", "Mr. A again", "0900 000 001", "EL , Indo, Trung"],
  ["4", "Ms. F", "", "El", "có thẻ city", "0900000006/0900000007"],
  ["5", "Mr. G\nAlias G", "0913 98 873", "EL"],
];

describe("danh bạ guide từ CSV", () => {
  it("3 khối miền; bỏ thông tin cá nhân; SĐT trong tên / lệch cột; gộp trùng SĐT", () => {
    const { items, strippedPersonal, issues } = parseGuides(GUIDES);
    expect(items.map((g) => [g.name, g.region, g.phone, g.languages])).toEqual([
      ["Mr. A", "NORTH", "0900000001", "English"],
      ["Mr. B", "CENTRAL", "0900000002 / 0900000003", "French"],
      ["Ms. C", "SOUTH", "0900000004", "English"],
      ["Mr. D", "NORTH", undefined, "English"],
      ["E Guide", "CENTRAL", "0900000005", undefined],
      ["Ms. F", "NORTH", "0900000006 / 0900000007", "English"],
      ["Mr. G / Alias G", "NORTH", "091398873", "English"],
    ]);
    // Không ô nào chứa CCCD / DOB lọt vào ghi chú
    expect(items.every((g) => !g.note || !/DOB|CCCD|000000000000/.test(g.note))).toBe(true);
    expect(items.find((g) => g.name === "Mr. D")?.note).toBeUndefined();
    expect(strippedPersonal).toBe(3);
    expect(issues.some((i) => i.message.includes("Mr. A again"))).toBe(true);
  });
  it("nhận diện thông tin cá nhân", () => {
    expect(looksPersonal("Nguyen Van A\n001080039436\nDOB 16/01/1980")).toBe(true);
    expect(looksPersonal("5* (Malay)")).toBe(false);
    expect(looksPersonal("Local guide Sapa đi rất tốt")).toBe(false);
  });
});

describe("kế hoạch nhập lại", () => {
  it("thêm mới / cập nhật dòng đã import / giữ dòng nhập tay / ngưng dòng import không còn", () => {
    const plan = buildGuidePlan(GUIDES, [{ id: "g1", name: "Anh A", phone: "+84 900 000 001", importTag: GUIDE_IMPORT_TAG }, { id: "g2", name: "Ms. C", phone: "0900000004" }, { id: "g3", name: "Cũ", importTag: GUIDE_IMPORT_TAG }]);
    expect(plan.update.map((x) => x.id)).toEqual(["g1"]);
    expect(plan.keepManual.map((x) => x.name)).toEqual(["Ms. C"]);
    expect(plan.deactivate).toEqual(["g3"]);
  });
  it("file sai tab (không đọc được dòng nào) → không ngưng toàn bộ guide cũ", () => {
    expect(buildGuidePlan([["a", "b"], ["1", "2"]], [{ id: "g1", name: "Guide A", importTag: GUIDE_IMPORT_TAG }]).deactivate).toEqual([]);
  });
});
