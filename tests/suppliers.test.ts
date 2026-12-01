import { describe, expect, it } from "vitest";
import { isImportCostLine, knownSupplierNames, similarSupplier, supplierKey } from "@/lib/domain/suppliers";

describe("tên NCC nhập tự do", () => {
  it("khoá so trùng bỏ dấu / hoa thường / ký tự", () => {
    expect(supplierKey("Xe Minh Phát")).toBe("xeminhphat");
    expect(supplierKey(" xe  minh-phat ")).toBe("xeminhphat");
    expect(supplierKey("Đức Thành")).toBe("ducthanh");
  });

  it("gợi ý tên đã dùng: gộp biến thể, cách viết dùng nhiều nhất, sắp theo tần suất", () => {
    const names = ["Xe Minh Phát", "xe minh phat", "Xe Minh Phát", "GAT", "GAT", "GAT", "GAT", "", undefined, "VA"];
    expect(knownSupplierNames(names)).toEqual(["GAT", "Xe Minh Phát", "VA"]);
  });

  it("cảnh báo gần trùng", () => {
    const known = ["Xe Minh Phát", "Dragon King - Hercules Premium", "Sao Mai Boutique", "GAT"];
    expect(similarSupplier("xe minh phat", known)).toBe("Xe Minh Phát"); // cùng khoá
    expect(similarSupplier("Xe Minh Phat ", known)).toBe("Xe Minh Phát");
    expect(similarSupplier("Xe Minh Phắt", known)).toBe("Xe Minh Phát");
    expect(similarSupplier("Xe Minh Phatt", known)).toBe("Xe Minh Phát"); // lệch 1 ký tự
    expect(similarSupplier("Sao Mai", known)).toBe("Sao Mai Boutique"); // nằm gọn trong tên kia
    expect(similarSupplier("Xe Minh Phát", known)).toBeUndefined(); // khớp đúng
    expect(similarSupplier("Hoa Sen Hotel", known)).toBeUndefined(); // tên mới
    expect(similarSupplier("VA", known)).toBeUndefined(); // quá ngắn để đoán
  });

  it("nhận diện dòng chi phí import", () => {
    expect(isImportCostLine({ description: "Chi phí chuẩn (import)" })).toBe(true);
    expect(isImportCostLine({ description: "Khách sạn" })).toBe(false);
  });
});
