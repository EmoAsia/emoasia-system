import { describe, expect, it } from "vitest";
import { PRODUCT_CATEGORIES, type Product, type ProductPrice } from "@/lib/domain/catalog";
import { supplierTabsOf } from "@/lib/domain/suppliers";
import { CATALOG_TABS, catalogServices, optionLabelOf, optionName, parseMoney, parsePasted, priceGrid, seasonPrices, seatsFromLabel, serviceBaseName, serviceOptions, slotForDate, slotKey, slotOf } from "@/lib/domain/catalog-grid";

const prod = (id: string, over: Partial<Product> = {}): Product => ({ id, category: "HOTEL", name: id, unit: "ROOM_NIGHT", active: true, ...over });
const price = (id: string, productId: string, over: Partial<ProductPrice> = {}): ProductPrice => ({
  id, productId, season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 100, ...over,
});

describe("dịch vụ → lựa chọn", () => {
  it("tên dịch vụ / tên lựa chọn", () => {
    expect(serviceBaseName("KS Vịnh Xanh — Deluxe", "Deluxe")).toBe("KS Vịnh Xanh");
    expect(serviceBaseName("KS Vịnh Xanh – Deluxe", "Deluxe")).toBe("KS Vịnh Xanh");
    expect(serviceBaseName("KS Vịnh Xanh", "Deluxe")).toBe("KS Vịnh Xanh");
    expect(serviceBaseName("KS Vịnh Xanh — Deluxe", undefined)).toBe("KS Vịnh Xanh — Deluxe");
    expect(optionName(" KS A ", " Suite ")).toBe("KS A — Suite");
    expect(optionName("KS A", "")).toBe("KS A");
  });

  it("gom lựa chọn theo mã dịch vụ, cùng nhóm; sắp theo số chỗ rồi nhãn", () => {
    const ps = [
      prod("a", { serviceCode: "trn-x", category: "TRANSPORT", optionLabel: "16 chỗ", vehicleSeats: 16 }),
      prod("b", { serviceCode: "TRN-X", category: "TRANSPORT", optionLabel: "4 chỗ", vehicleSeats: 4 }),
      prod("c", { serviceCode: "TRN-X", category: "HOTEL" }),
      prod("d", { serviceCode: "TRN-Y", category: "TRANSPORT" }),
    ];
    expect(serviceOptions(ps, ps[0]).map((x) => x.id)).toEqual(["b", "a"]);
    expect(serviceOptions(ps, prod("e")).map((x) => x.id)).toEqual(["e"]);
  });

  it("số chỗ đọc từ nhãn", () => {
    expect(seatsFromLabel("45 chỗ")).toBe(45);
    expect(seatsFromLabel("16 seats")).toBe(16);
    expect(seatsFromLabel("Suite")).toBeUndefined();
    expect(seatsFromLabel("500 chỗ")).toBeUndefined();
  });
});

describe("lưới giá", () => {
  const prices = [
    price("1", "a", { season: "PEAK", validFrom: "2027-05-01", validTo: "2027-08-31", cost: 200 }),
    price("2", "a", { cost: 100 }),
    price("3", "b", { cost: 150 }),
    price("4", "b", { cost: 999, supplierId: "s1" }), // giá riêng NCC: không vào lưới
    price("5", "a", { validFrom: "2028-01-01", validTo: "2028-12-31", cost: 110 }),
  ];

  it("cột = khung giá của năm, ô = giá chuẩn", () => {
    const g = priceGrid(["a", "b"], prices, 2027);
    expect(g.years).toEqual([2027, 2028]);
    expect(g.slots.map((s) => `${s.season}:${s.validFrom}`)).toEqual(["NORMAL:2027-01-01", "PEAK:2027-05-01"]);
    const normal = g.slots[0].key;
    expect(g.cells.get("a")?.get(normal)?.cost).toBe(100);
    expect(g.cells.get("b")?.get(normal)?.cost).toBe(150);
    expect(g.cells.get("b")?.size).toBe(1);
  });

  it("khoá khung bỏ qua giá trị mặc định (paxType / currency)", () => {
    expect(slotKey(slotOf(price("x", "a")))).toBe(slotKey(slotOf(price("y", "b", { paxType: "ALL", currency: "VND" }))));
    expect(slotKey(slotOf(price("x", "a")))).not.toBe(slotKey(slotOf(price("y", "b", { minPax: 2 }))));
  });

  it("tạo nhanh: khung đang phủ ngày (ưu tiên mùa cụ thể), không có thì cả năm mùa Thường", () => {
    expect(slotForDate(prices, "2027-06-10")).toMatchObject({ season: "PEAK", validFrom: "2027-05-01" });
    expect(slotForDate(prices, "2027-02-10")).toMatchObject({ season: "NORMAL", validFrom: "2027-01-01" });
    expect(slotForDate([], "2029-03-01")).toEqual({ season: "NORMAL", validFrom: "2029-01-01", validTo: "2029-12-31", dayType: "ALL", paxType: "ALL", currency: "VND" });
  });

  it("đọc tiền gõ / dán", () => {
    expect(parseMoney("1.250.000")).toBe(1250000);
    expect(parseMoney("1,250,000")).toBe(1250000);
    expect(parseMoney(" 1 250 000 đ")).toBe(1250000);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("abc")).toBeUndefined();
    expect(parseMoney("12.5", "USD")).toBe(12.5);
    expect(parsePasted("1\t2\n3\t4\n")).toEqual([["1", "2"], ["3", "4"]]);
  });
});

describe("gom danh mục theo dịch vụ", () => {
  it("cùng nhóm + mã dịch vụ = 1 dịch vụ; không có mã = dịch vụ riêng", () => {
    const list = catalogServices([
      prod("a16", { category: "TRANSPORT", name: "HN - HL", serviceCode: "HN-HL", optionLabel: "16 chỗ", vehicleSeats: 16 }),
      prod("ve1", { category: "TICKET", name: "Vé A" }),
      prod("a7", { category: "TRANSPORT", name: "HN - HL", serviceCode: "hn-hl ", optionLabel: "7 chỗ", vehicleSeats: 7 }),
      prod("k", { name: "KS X — Deluxe", serviceCode: "HN-HL", optionLabel: "Deluxe" }),
      prod("ve2", { category: "TICKET", name: "Vé A" }),
    ]);
    expect(list.map((s) => [s.name, s.options.map((o) => o.id)])).toEqual([["HN - HL", ["a7", "a16"]], ["Vé A", ["ve1"]], ["KS X", ["k"]], ["Vé A", ["ve2"]]]);
  });

  it("lựa chọn ngưng xếp sau; ngưng hết thì dịch vụ ngưng", () => {
    const [s] = catalogServices([
      prod("a", { serviceCode: "X", optionLabel: "A", active: false }),
      prod("b", { serviceCode: "X", optionLabel: "B" }),
    ]);
    expect([s.main.id, s.active, s.options.map((o) => o.id)]).toEqual(["b", true, ["b", "a"]]);
    expect(catalogServices([prod("a", { serviceCode: "X", active: false })])[0].active).toBe(false);
  });

  it("nhãn lựa chọn: nhãn, phần sau tên dịch vụ, loại xe, trống", () => {
    expect(optionLabelOf(prod("1", { name: "Tour A — Limo", optionLabel: "Limo" }), "Tour A")).toBe("Limo");
    expect(optionLabelOf(prod("1", { name: "Tour A — Limo" }), "Tour A")).toBe("Limo");
    expect(optionLabelOf(prod("1", { name: "Tour A", vehicle: "16 chỗ" }), "Tour A")).toBe("16 chỗ");
    expect(optionLabelOf(prod("1", { name: "Tour A" }), "Tour A")).toBe("");
  });

  it("hai tên khác nhau chung một mã: nhãn kèm tên riêng", () => {
    expect(optionLabelOf(prod("1", { name: "KS Biển — Deluxe", optionLabel: "Deluxe" }), "KS Núi")).toBe("KS Biển — Deluxe");
    expect(optionLabelOf(prod("1", { name: "KS Núi 2 — Deluxe", optionLabel: "Deluxe" }), "KS Núi")).toBe("KS Núi 2 — Deluxe");
  });
});

describe("tab Dịch vụ & giá", () => {
  it("mọi nhóm danh mục nằm đúng một tab", () => {
    for (const c of PRODUCT_CATEGORIES) expect(CATALOG_TABS.filter((t) => t.cats.includes(c))).toHaveLength(1);
  });
  const P = (x: Partial<ProductPrice>): ProductPrice => ({ id: "x", productId: "p", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 100, ...x });
  it("giá theo mùa: kỳ đang áp dụng, giá cuối tuần, bỏ giá hết hạn + giá riêng NCC", () => {
    const x = seasonPrices([
      P({ validFrom: "2026-01-01", validTo: "2026-12-31", cost: 90 }),
      P({ dayType: "WEEKDAY", cost: 100 }), P({ dayType: "WEEKEND", cost: 130 }),
      P({ validFrom: "2028-01-01", validTo: "2028-12-31", cost: 110 }),
      P({ season: "PEAK", validFrom: "2027-10-01", cost: 150 }), P({ cost: 1, supplierId: "s" }),
    ], "2027-03-01");
    expect(x.NORMAL.main?.cost).toBe(100);
    expect(x.NORMAL.weekend?.cost).toBe(130);
    expect(x.NORMAL.more).toBe(1);
    expect(x.PEAK.main?.cost).toBe(150);
    expect(x.TET.main).toBeUndefined();
  });
  it("NCC nhiều loại hiện ở mỗi tab, chưa ghi loại vào Khác", () => {
    expect(supplierTabsOf(["HOTEL", "RESTAURANT"])).toEqual(["hotels", "other"]);
    expect(supplierTabsOf([])).toEqual(["other"]);
  });
});
