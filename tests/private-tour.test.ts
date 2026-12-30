import { describe, expect, it } from "vitest";
import { isSharedLandTour, sharedTourNote } from "@/lib/domain/private-tour";

const j = (name: string, category = "JOIN_TOUR") => ({ name, category });
describe("đoàn từ 5 khách làm tour riêng", () => {
  it("chỉ tính tour ghép tham quan trên bộ", () => {
    for (const n of ["Tour ghép Sapa 2 days (Ăn 3 bữa: 2 trưa, 1 tối) Cat cat -Fansipan (k guide đi fan) gồm cabin bus · Có 3 sao - AD", "Tour ghép Hoa Lư - Tràng An /Tam Coc · Xe Limo", "Tour ghép Hà Nội city tour - Nhóm nhỏ < 20 khách", "Tour ghép Bana Hills - Ăn trưa VS 18pax", "Tour ghép Half Coconut Jungle – Hoi An ăn tối (không ăn trưa)", "Tour ghép Mekong 1 ngày (Mỹ Tho - Bến Tre) - Nhóm < 12 pax", "Tour ghép Củ Chi 1/2 - Nhóm 12 pax - CÓ ĂN TRƯA TNK"])
      expect(isSharedLandTour(j(n)), n).toBe(true);
    for (const n of ["Tour ghép tàu Hạ Long 1 ngày (Đã bao gồm xe 2 chiều) · Heritage luxury day cruise", "Tour ghép tàu Lan Hạ 1 ngày (Đã bao gồm xe 2 chiều) · Taliya", "Tour ghép Cano 3 Đảo (không cáp treo)", "Tour ghép Food tour Hà Nội · Max 10 pax", "Tour ghép Cooking class", "Ghép Sapa phụ thu cuối tuần", "Tour riêng Mỹ Sơn + làm bánh tráng", "Tour ghép múa rối nước + diner cruise"])
      expect(isSharedLandTour(j(n)), n).toBe(false);
    expect(isSharedLandTour(j("Xe giường nằm / tàu hỏa Hà Nội - Sapa (2 chiều) · Cabin", "TRANSPORT"))).toBe(false);
  });
  it("4 khách không nhắc, 5 khách nhắc đúng dòng", () => {
    const ls = [j("Tour ghép Hoa Lư - Tràng An /Tam Coc · Xe Limo"), j("Tour ghép tàu Hạ Long 1 ngày · Heritage")];
    expect(sharedTourNote(4, ls)).toBeUndefined();
    expect(sharedTourNote(5, ls)).toMatch(/5 khách.*Hoa Lư/);
    expect(sharedTourNote(5, ls)).not.toMatch(/Hạ Long/);
    expect(sharedTourNote(8, [ls[1]])).toBeUndefined();
  });
});
