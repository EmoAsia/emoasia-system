import { describe, expect, it } from "vitest";
import { PRODUCT_CATEGORY_LABEL, type Product } from "../src/lib/domain/catalog";
import { groupProducts } from "../src/lib/domain/quote-auto";
import { linesForDays, readServicePlan, serviceAiInput, suggestCatalog } from "../src/lib/domain/service-suggest";

describe("serviceAiInput", () => {
  it("danh mục gộp theo nhóm, mã ngắn, không lộ id; dịch vụ đã chọn gộp theo tên", () => {
    const { text, refs } = serviceAiInput({
      adults: 2, children: 1,
      days: [
        { dayNo: 1, title: "Arrive Hanoi", city: "Hà Nội", meals: "D", content: "Pick up at Noi Bai airport." },
        { dayNo: 2, title: "Hanoi – Ha Long", city: "Hạ Long", dest: ["Hà Nội"] },
        { dayNo: 3, title: "Depart", city: "Hà Nội" },
      ],
      current: [{ dayNo: 1, name: "Car" }, { dayNo: 3, name: "Car" }, { dayNo: null, name: "Water" }],
      catalog: [
        { id: "uuid-cruise", category: "CRUISE", name: "Orchid – Deluxe", city: "Hạ Long" },
        { id: "uuid-t1", category: "TICKET", name: "Vé A" },
        { id: "uuid-t2", category: "TICKET", name: "Vé B" },
      ],
    });
    expect(refs.get("P1")).toBe("uuid-cruise");
    expect(text).toContain(`# ${PRODUCT_CATEGORY_LABEL.CRUISE}\nP1 Orchid – Deluxe [Hạ Long]\n# ${PRODUCT_CATEGORY_LABEL.TICKET}\nP2 Vé A\nP3 Vé B`);
    expect(text).toContain("Day 1: Arrive Hanoi\nOvernight: Hà Nội\nMeals: D\nPick up at Noi Bai airport.");
    // ngày cuối có thành phố (nơi kết thúc) nhưng không có đêm nghỉ
    expect(text).toContain("Day 3: Depart\n</program>");
    expect(text).toContain("Car: day 1, 3\nWater: whole trip");
    expect(text).not.toContain("uuid");
  });
  it("nội dung ngày dài không bị cắt mất phần buổi chiều", () => {
    const content = `${"Morning visit. ".repeat(80)}Afternoon: Trang An boat trip.`;
    expect(content.length).toBeGreaterThan(1000);
    expect(serviceAiInput({ adults: 2, children: 0, days: [{ dayNo: 1, content }], current: [], catalog: [] }).text).toContain("Trang An boat trip");
  });
});

describe("suggestCatalog", () => {
  const P = (x: Partial<Product> & Pick<Product, "id" | "name" | "category">): Product => ({ unit: "PAX", active: true, ...x }) as Product;
  const products = [
    ...[7, 16, 29].map((n) => P({ id: `hl${n}`, name: "Hà Nội – Hạ Long", category: "TRANSPORT", unit: "VEHICLE_TRIP", serviceCode: "HNHL", optionLabel: `${n} chỗ`, vehicleSeats: n, cityIds: ["HN", "HL"], quoteSort: 1 })),
    P({ id: "dn", name: "Đà Nẵng – Huế", category: "TRANSPORT", unit: "VEHICLE_TRIP", serviceCode: "DNH", vehicleSeats: 7, cityIds: ["DN"], quoteSort: 2 }),
    P({ id: "nb", name: "Vé Tràng An", category: "TICKET", region: "NORTH", quoteSort: 5 }),
    P({ id: "hue", name: "Vé Đại Nội", category: "TICKET", region: "CENTRAL", quoteSort: 6 }),
    P({ id: "an", name: "Vé ẩn", category: "TICKET", region: "NORTH" }),
    P({ id: "tips", name: "Tips", category: "TIPS", quoteSort: 9 }),
    ...["Superior", "Deluxe"].map((r, i) => P({ id: `usual${i}`, name: `Khách sạn Sen Vàng — ${r}`, optionLabel: r, category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "s1", cityIds: ["HN"] })),
    P({ id: "named", name: "La Siesta Classic Hotel — Deluxe", optionLabel: "Deluxe", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "s2", cityIds: ["HN"] }),
    P({ id: "other", name: "Khách sạn Khác — Deluxe", optionLabel: "Deluxe", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "s3", cityIds: ["HN"] }),
    P({ id: "far", name: "Khách sạn Biển — Deluxe", optionLabel: "Deluxe", category: "HOTEL", unit: "ROOM_NIGHT", supplierId: "s4", cityIds: ["DN"] }),
  ];
  const make = (programText = "", pax = 2) => suggestCatalog({
    groups: groupProducts(products), cityIds: new Set(["HN", "HL"]), regions: new Set(["NORTH"]), pax, programText,
    usual: new Map([["usual1", 3], ["far", 9]]), cityName: (id) => ({ HN: "Hà Nội" } as Record<string, string>)[id],
  });
  it("mỗi tuyến xe một dòng, loại xe theo số khách; chỉ miền / thành phố của chương trình; dịch vụ ẩn không gửi", () => {
    const ids = make().map((p) => p.id);
    expect(ids.filter((x) => x.startsWith("hl"))).toEqual(["hl7"]);
    expect(make("", 12).map((p) => p.id).filter((x) => x.startsWith("hl"))[0]).not.toBe("hl7");
    expect(ids).toEqual(expect.arrayContaining(["nb", "tips"]));
    for (const x of ["dn", "hue", "an"]) expect(ids).not.toContain(x);
  });
  it("khách sạn: chỉ nơi tour mẫu hay dùng (đúng hạng phòng) ở thành phố của chương trình", () => {
    expect(make().filter((p) => p.category === "HOTEL")).toEqual([expect.objectContaining({ id: "usual1", city: "Hà Nội" })]);
  });
  it("chương trình nhắc tên khách sạn (không dấu, thiếu chữ Hotel) → đứng đầu", () => {
    expect(make("Overnight at La Siesta Classic, Hanoi").filter((p) => p.category === "HOTEL").map((p) => p.id)).toEqual(["named", "usual1"]);
  });
});

describe("readServicePlan", () => {
  const refs = new Map([["P1", "a"], ["P2", "b"], ["P3", "c"]]);
  it("mã → id, ngày ngoài chương trình bỏ, gộp dịch vụ lặp, cả tour = []", () => {
    const r = readServicePlan({
      services: [
        { product: "P1", days: [2, 9], reason: "Ngày 2: ngủ đêm trên tàu" },
        { product: "P9", days: [1], reason: null },
        { product: "P2", days: [], reason: "Cả tour" },
        { product: "P1", days: [3], reason: null },
        { product: "P3", days: [12], reason: null },
      ],
      missing: [{ day: 2, item: "Kayak ticket" }, { day: 99, item: "Show" }, { day: null, item: " " }],
    }, refs, 4);
    expect(r.picks).toEqual([
      { productId: "a", days: [2, 3], reason: "Ngày 2: ngủ đêm trên tàu" },
      { productId: "b", days: [], reason: "Cả tour" },
    ]);
    expect(r.missing).toEqual([{ day: 2, item: "Kayak ticket" }, { item: "Show" }]);
  });
});

describe("linesForDays", () => {
  it("khách sạn: mỗi chuỗi đêm liền nhau 1 dòng", () => {
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [3, 1, 2, 5])).toEqual([{ dayNo: 1, times: 3 }, { dayNo: 5, times: 1 }]);
  });
  it("khách sạn: bỏ đêm của ngày cuối (chương trình 5 ngày = tối đa 4 đêm)", () => {
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [1, 2, 3, 4, 5], 5)).toEqual([{ dayNo: 1, times: 4 }]);
    expect(linesForDays({ category: "HOTEL", unit: "ROOM_NIGHT" }, [5], 5)).toEqual([]);
  });
  it("dịch vụ theo ngày: mỗi ngày 1 dòng; không ngày = cả tour", () => {
    expect(linesForDays({ category: "TICKET", unit: "PAX" }, [2, 4])).toEqual([{ dayNo: 2 }, { dayNo: 4 }]);
    expect(linesForDays({ category: "TIPS", unit: "PAX" }, [])).toEqual([{ dayNo: null }]);
  });
  it("tàu trọn chuyến 2 đêm: ngày 3–5 tính 1 lần ở ngày lên tàu", () => {
    expect(linesForDays({ category: "CRUISE", unit: "PAX", name: "Lan Ha cruise 3D2N" }, [3, 4, 5])).toEqual([{ dayNo: 3 }]);
  });
});
