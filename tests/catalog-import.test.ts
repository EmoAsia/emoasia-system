import { describe, expect, it } from "vitest";
import { CATALOG_IMPORT_TAG, buildCatalogPlan, detectCatalogFile, looksPersonal, parseGuides, parseHotels, parseTickets, regionOf } from "@/lib/import/catalog";

// Dữ liệu GIẢ, cùng bố cục với file "Tổng Hợp Báo Giá Ksan, Xe, Vé Thắng Cảnh, Guide"
const HOTELS = [
  ["", "Màu vàng ưu tiên sử dụng"],
  [],
  ["VỊ TRÍ\n(theo Alphabet)", "LOẠI KS", "TÊN KS", "SL phòng", "Hạng phòng ở được", "Lưu ý", "BÁO GIÁ", "2027"],
  ["Cat Ba", "3*", "Hotel Alpha", "", "", "Phòng mới", "https://drive.google.com/drive/folders/abc"],
  ["", "4*", "Hotel Beta"],
  [],
  ["Đà Nẵng", "", "Gamma Hotel - 3* +", "Dùng cho khách 3*", "Dlx"],
  ["", "", "gamma hotel - 3* +"],
  ["PHÚ QUỐC", "5*", "Delta Resort"],
  ["Hạ Long", "KHÁCH SẠN HẠ LONG"],
  ["", "4*", "Bay Hotel Demo"],
  ["", "TÀU HẠ LONG"],
  ["", "5*", "Junk Demo\n(20 cabin)"],
  ["", "Tàu ngày", "Day Boat Demo"],
  ["TOUR GHÉP", "", "Epsilon Cruise"],
  ["", "Xe Hạ Long", "Limo Demo"],
  ["Sân Golf", "Đà Nẵng", "Golf Demo"],
  ["NHÀ HÀNG/ RESTAURANT", "", "Zeta Kitchen"],
  ["Nơi lạ", "", "Eta Lodge"],
];

const TICKETS = [
  ["", "City", "Sight seeing point", "Price 2025", "Price 2026"],
  ["", "Da Nang", "Marble Mountain", "75.000", "80.000"],
  ["", "", "Cable car", "890.000", "N/A"],
  [],
  ["", "Sapa", "Fansipan 2 ways", "746.000 - 792.000", "746.000 - 792.000"],
  ["", "", "Village walk"],
  ["", "", "Bad price", "abc", "100.000"],
];

const GUIDES = [
  ["", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ", "", "", "", "STT", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ", "THÔNG TIN", "", "", "STT", "TÊN", "SĐT", "NGÔN NGỮ", "ĐÁNH GIÁ"],
  ["", "MIỀN BẮC", "", "", "", "", "", "", "", "MIỀN TRUNG", "", "", "", "", "", "", "", "MIỀN NAM"],
  ["1", "Mr. A", "0900 000 001", "EL ", "5*", "Nguyen Van A\n001080000000\nDOB 01/01/1980\nHa Noi", "", "", "1", "Mr. B", "0900 000 002/ \n0900 000 003", "French", "ok", "CCCD 000000000000", "", "", "1", "Ms. C", "0900 000 004", "EL"],
  ["2", "Mr. D", "", "EL", "Nguyen Van D\n000000000000\nDOB 01/01/2000\nQuê quán: X", "", "", "", "2", "E Guide 0900000005"],
  ["3", "Mr. A again", "0900 000 001", "EL , Indo, Trung"],
  ["4", "Ms. F", "", "El", "có thẻ city", "0900000006/0900000007"],
  ["5", "Mr. G\nAlias G", "0913 98 873", "EL"],
];

describe("import NCC — khách sạn", () => {
  it("kéo vị trí xuống, gộp trùng tên, mục cuối tab thành loại NCC khác, ghi chú gồm hạng / lưu ý / link", () => {
    const { items, issues } = parseHotels(HOTELS);
    expect(items.map((x) => [x.name, x.category, x.region])).toEqual([
      ["Hotel Alpha", "HOTEL", "NORTH"],
      ["Hotel Beta", "HOTEL", "NORTH"],
      ["Gamma Hotel - 3* +", "HOTEL", "CENTRAL"],
      ["Delta Resort", "HOTEL", "PHU_QUOC"],
      ["Bay Hotel Demo", "HOTEL", "NORTH"],
      ["Junk Demo (20 cabin)", "CRUISE", "NORTH"],
      ["Day Boat Demo", "CRUISE", "NORTH"],
      ["Epsilon Cruise", "JOIN_TOUR", undefined],
      ["Limo Demo", "JOIN_TOUR", "NORTH"],
      ["Golf Demo", "SURCHARGE", "CENTRAL"],
      ["Zeta Kitchen", "MEAL", undefined],
      ["Eta Lodge", "HOTEL", undefined],
    ]);
    expect(items[0].note).toContain("Hợp đồng / báo giá: https://drive.google.com/drive/folders/abc");
    expect(items[0].note).toContain("Hạng: 3*");
    expect(items.find((x) => x.name === "Limo Demo")?.note).toContain("Nhóm: Xe Hạ Long");
    expect(issues.some((i) => i.message.includes("Trùng tên"))).toBe(true);
    expect(issues.some((i) => i.message.includes("Nơi lạ"))).toBe(true);
  });
  it("nhận diện miền", () => {
    expect(regionOf("HCMC")).toBe("SOUTH");
    expect(regionOf("Pù Luông (Thanh Hóa)")).toBe("NORTH");
    expect(regionOf("Tuy Hoa - Phu Yen")).toBe("CENTRAL");
    expect(regionOf("Mù Cang Chải Yên Bái")).toBe("NORTH");
  });
});

describe("import NCC — vé thắng cảnh", () => {
  it("giá theo năm, ngày thường / cuối tuần, N/A, không giá, giá lỗi", () => {
    const { items, issues } = parseTickets(TICKETS);
    expect(items.map((x) => x.name)).toEqual(["Marble Mountain", "Cable car", "Fansipan 2 ways", "Village walk", "Bad price"]);
    expect(items[0]).toMatchObject({ city: "Da Nang", region: "CENTRAL", prices: [{ year: 2025, dayType: "ALL", cost: 75000 }, { year: 2026, dayType: "ALL", cost: 80000 }] });
    expect(items[1].prices).toEqual([{ year: 2025, dayType: "ALL", cost: 890000 }]);
    expect(items[2].prices.filter((p) => p.year === 2026)).toEqual([{ year: 2026, dayType: "WEEKDAY", cost: 746000 }, { year: 2026, dayType: "WEEKEND", cost: 792000 }]);
    expect(items[2].region).toBe("NORTH");
    expect(items[3].prices).toEqual([]);
    expect(issues.some((i) => i.level === "warn" && i.message.includes("Bad price"))).toBe(true);
  });
});

describe("import NCC — guide", () => {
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

describe("import NCC — kế hoạch nhập lại", () => {
  it("thêm mới / cập nhật dòng đã import / giữ dòng nhập tay / ngưng dòng import không còn", () => {
    const plan = buildCatalogPlan(
      { hotels: HOTELS, tickets: TICKETS, guides: GUIDES },
      {
        suppliers: [
          { id: "s1", name: "Hotel Alpha", importTag: CATALOG_IMPORT_TAG },
          { id: "s2", name: "hotel beta" }, // nhập tay → giữ
          { id: "s3", name: "Old Hotel", importTag: CATALOG_IMPORT_TAG },
        ],
        products: [{ id: "p1", name: "Marble Mountain", category: "TICKET", region: "CENTRAL", importTag: CATALOG_IMPORT_TAG }],
        guides: [{ id: "g1", name: "Anh A", phone: "+84 900 000 001", importTag: CATALOG_IMPORT_TAG }, { id: "g2", name: "Ms. C", phone: "0900000004" }],
      },
    );
    expect(plan.suppliers.update.map((x) => x.id)).toEqual(["s1"]);
    expect(plan.suppliers.keepManual.map((x) => x.name)).toEqual(["Hotel Beta"]);
    expect(plan.suppliers.deactivate).toEqual(["s3"]);
    expect(plan.suppliers.insert).toHaveLength(10);
    expect(plan.tickets.update.map((x) => x.id)).toEqual(["p1"]);
    expect(plan.tickets.insert).toHaveLength(4);
    expect(plan.guides.update.map((x) => x.id)).toEqual(["g1"]);
    expect(plan.guides.keepManual.map((x) => x.name)).toEqual(["Ms. C"]);
  });
});

describe("import NCC — nhận diện file", () => {
  it("theo dòng tiêu đề", () => {
    expect(detectCatalogFile(HOTELS)).toBe("hotels");
    expect(detectCatalogFile(TICKETS)).toBe("tickets");
    expect(detectCatalogFile(GUIDES)).toBe("guides");
    expect(detectCatalogFile([["Nhóm", "Mã nhóm", "Miền", "Dịch vụ", "Lựa chọn", "Loại xe", "KM", "Đơn giá/km", "Giá (VND)"]])).toBe("priceList");
    expect(detectCatalogFile([["a", "b"], ["1", "2"]])).toBeUndefined();
  });
});
