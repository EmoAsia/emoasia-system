import { describe, expect, it } from "vitest";
import { PRICE_LIST_IMPORT_TAG, buildPriceListPlan, parsePriceList } from "@/lib/import/price-list";

const CSV = `﻿Nhóm,Mã nhóm,Miền,Dịch vụ,Lựa chọn,Loại xe,KM,Đơn giá/km,Giá (VND),Đơn vị,Dòng sheet
Xe,TRANSPORT,Miền Bắc,Xe riêng Hà Nội city tour trong tour,7 chỗ,7 chỗ,200,6400,1280000,xe/chuyến,8
Xe,TRANSPORT,Miền Bắc,Xe riêng Hà Nội city tour trong tour,16 chỗ,16 chỗ,200,6800,1360000,xe/chuyến,8
Tour ghép,JOIN_TOUR,Miền Bắc,Tour ghép Hoa Lư - Tràng An /Tam Coc,Xe Limo,,,,710000,khách,26
Du thuyền / tàu,CRUISE,Miền Nam,Tàu Mekong (HCM - Phnom Penh),3 ngày 2 đêm,,,,11144500,khách,125
Hướng dẫn viên,GUIDE,,HDV Tiếng Anh đón/tiễn bay,,,,,400000,ngày,158
Vé thắng cảnh,TICKET,Miền Bắc,Vé Văn Miếu,,,,,70000,vé,171
Vé thắng cảnh,TICKET,Miền Bắc,Vé Văn Miếu,,,,,70000,vé,171
Xe,XYZ,Miền Bắc,Lỗi nhóm,,,,,1000,,1
Xe,TRANSPORT,Miền Bắc,Lỗi giá,7 chỗ,7 chỗ,,,abc,,2
`;

describe("import bảng giá chuẩn", () => {
  it("mỗi dòng → sản phẩm + giá; loại xe tách cột, lựa chọn khác ghép vào tên; đơn vị theo nhóm", () => {
    const { items, issues } = parsePriceList(CSV);
    expect(items.map((x) => [x.category, x.region, x.name, x.vehicle, x.km, x.unit, x.cost])).toEqual([
      ["TRANSPORT", "NORTH", "Xe riêng Hà Nội city tour trong tour", "7 chỗ", 200, "VEHICLE_TRIP", 1280000],
      ["TRANSPORT", "NORTH", "Xe riêng Hà Nội city tour trong tour", "16 chỗ", 200, "VEHICLE_TRIP", 1360000],
      ["JOIN_TOUR", "NORTH", "Tour ghép Hoa Lư - Tràng An /Tam Coc — Xe Limo", undefined, undefined, "PAX", 710000],
      ["CRUISE", "SOUTH", "Tàu Mekong (HCM - Phnom Penh) — 3 ngày 2 đêm", undefined, undefined, "PAX", 11144500],
      ["GUIDE", undefined, "HDV Tiếng Anh đón/tiễn bay", undefined, undefined, "DAY", 400000],
      ["TICKET", "NORTH", "Vé Văn Miếu", undefined, undefined, "TICKET", 70000],
    ]);
    expect(items[0].ruleNote).toContain("6.400đ/km × 200km");
    expect(issues.filter((i) => i.level === "warn")).toHaveLength(2);
    expect(issues.some((i) => i.message.includes("Trùng"))).toBe(true);
  });
  it("sai mẫu file → báo lỗi", () => {
    expect(parsePriceList("a,b,c\n1,2,3").issues[0].message).toContain("không đúng mẫu");
  });
  it("nhập lại: cập nhật sản phẩm đã import, ngưng sản phẩm không còn, không đụng sản phẩm khác", () => {
    const plan = buildPriceListPlan(CSV, [
      { id: "p1", name: "Xe riêng Hà Nội city tour trong tour", category: "TRANSPORT", region: "NORTH", vehicle: "16 chỗ", importTag: PRICE_LIST_IMPORT_TAG },
      { id: "p2", name: "Tuyến cũ", category: "TRANSPORT", region: "NORTH", vehicle: "7 chỗ", importTag: PRICE_LIST_IMPORT_TAG },
      { id: "p3", name: "Vé Văn Miếu", category: "TICKET", region: "NORTH", importTag: "SHEET-NCC" },
    ]);
    expect(plan.update.map((x) => x.id)).toEqual(["p1"]);
    expect(plan.deactivate).toEqual(["p2"]);
    expect(plan.insert).toHaveLength(5);
  });
});
