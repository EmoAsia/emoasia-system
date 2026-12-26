import { describe, expect, it, vi } from "vitest";
import type { Product, ProductPrice, Supplier, SupplierProduct } from "@/lib/domain/catalog";
import type { City } from "@/lib/domain/city";
import type { SupplierContact, SupplierContract } from "@/lib/domain/suppliers";
import {
  TEMPLATE_COLUMNS, TEMPLATE_TABS, baseProductName, exportTemplateRows, planHasErrors, planTemplateImport,
  type Existing, type TemplateBook, type TemplateRow, type TemplateTab,
} from "@/lib/import/catalog-template";

// Dữ liệu giả
const cities: City[] = [{ id: "c1", code: "HANOI", nameEn: "Hanoi", nameVi: "Hà Nội", region: "NORTH", aliases: [], sort: 1, active: true }];
const suppliers: Supplier[] = [
  { id: "s1", code: "HTL-HANOI-SAMPLEA", name: "Khách sạn Mẫu A", types: ["HOTEL"], status: "ACTIVE", cityId: "c1", region: "NORTH", currency: "USD", depositPct: "30.00" as unknown as number, active: true },
  { id: "s2", code: "TRN-HANOI-DEMOCAR", name: "Xe Demo", types: ["TRANSPORT"], status: "ACTIVE", active: true },
];
const contacts: SupplierContact[] = [{ id: "k1", supplierId: "s2", name: "Điều phối Demo", role: "RESERVATION", phone: "0900000000", isPrimary: true }];
const contracts: SupplierContract[] = [{ id: "ct1", code: "HTL-HANOI-SAMPLEA-2027", supplierId: "s1", validFrom: "2027-01-01", validTo: "2027-12-31", currency: "USD", active: true }];
const products: Product[] = [
  { id: "p1", code: "HTL-HANOI-SAMPLEA-DLX", serviceCode: "HTL-HANOI-SAMPLEA", category: "HOTEL", name: "Khách sạn Mẫu A — Deluxe", optionLabel: "Deluxe", unit: "ROOM_NIGHT", supplierId: "s1", cityIds: ["c1"], region: "NORTH", active: true },
  { id: "p2", code: "TRN-HANOI-HALONG-16S", serviceCode: "TRN-HANOI-HALONG", category: "TRANSPORT", name: "Hà Nội – Hạ Long — 16 chỗ", optionLabel: "16 chỗ", unit: "VEHICLE_TRIP", vehicleSeats: 16, km: "170.0" as unknown as number, cityIds: ["c1"], region: "NORTH", active: true },
];
const links: SupplierProduct[] = [{ id: "l1", supplierId: "s2", productId: "p2", preferred: true, active: true }];
const prices: ProductPrice[] = [
  { id: "r1", productId: "p1", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 60, currency: "USD", paxType: "ALL", contractId: "ct1" },
  { id: "r2", productId: "p2", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: "2500000.00" as unknown as number, currency: "VND", paxType: "ALL" },
  { id: "r3", productId: "p2", supplierId: "s2", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 2_300_000, currency: "VND", paxType: "ALL" },
];
const ex: Existing = { suppliers, contacts, contracts, products, links, prices, cities };
const TODAY = "2027-01-10";

/** Các dòng xuất → sách như đọc từ file */
function toBook(rows: Partial<Record<TemplateTab, Record<string, string | number | null>[]>>, only?: Partial<Record<TemplateTab, string[]>>): TemplateBook {
  const book: TemplateBook = {};
  for (const tab of TEMPLATE_TABS) {
    const rs = rows[tab];
    if (!rs) continue;
    const headers = only?.[tab] ?? TEMPLATE_COLUMNS[tab].map((c) => c.key);
    book[tab] = {
      headers,
      rows: rs.map((r, i) => {
        const o = { __row: String(i + 2) } as TemplateRow;
        for (const h of headers) o[h] = r[h] === null || r[h] === undefined ? "" : String(r[h]);
        return o;
      }),
    };
  }
  return book;
}
const one = (tab: TemplateTab, r: Record<string, string>, headers?: string[]): TemplateBook => ({
  [tab]: { headers: headers ?? Object.keys(r), rows: [{ __row: "2", ...r } as TemplateRow] },
});

describe("import danh mục theo mẫu (D22 GĐ3)", () => {
  it("xuất rồi nhập lại chính file đó → không đổi gì, không lỗi", () => {
    const p = planTemplateImport(toBook(exportTemplateRows(ex)), ex, TODAY);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    for (const tab of TEMPLATE_TABS) expect(p.tabs[tab], tab).toMatchObject({ create: 0, update: 0, deactivate: 0 });
    expect(p.tabs.RATES!.unchanged).toBe(3);
    expect(Object.values(p.ops).every((x) => x.length === 0)).toBe(true);
  });

  it("tạo mới + sửa chỉ cột có trong file; ngưng đếm riêng", () => {
    const book = toBook({
      SUPPLIERS: [
        { code: "trn-hanoi-newcar", name: "Xe Mới", types: "TRANSPORT", city_code: "HANOI" },
        { code: "HTL-HANOI-SAMPLEA", name: "Khách sạn Mẫu A (đổi tên)", types: "HOTEL" },
        { code: "TRN-HANOI-DEMOCAR", name: "Xe Demo", types: "TRANSPORT", status: "INACTIVE" },
      ],
    }, { SUPPLIERS: ["code", "name", "types", "status", "city_code"] });
    const p = planTemplateImport(book, ex, TODAY);
    expect(planHasErrors(p)).toBe(false);
    expect(p.tabs.SUPPLIERS).toMatchObject({ create: 1, update: 1, deactivate: 1 });
    const created = p.ops.suppliers.find((x) => !x.id)!;
    expect(created.code).toBe("TRN-HANOI-NEWCAR");
    expect(created.values).toMatchObject({ cityId: "c1", region: "NORTH", status: "ACTIVE", active: true });
    const upd = p.ops.suppliers.find((x) => x.id === "s1")!;
    // Không có cột currency / deposit_pct trong file → giữ nguyên
    expect(upd.values).not.toHaveProperty("currency");
    expect(upd.values).not.toHaveProperty("depositPct");
    expect(upd.values.name).toBe("Khách sạn Mẫu A (đổi tên)");
  });

  it("cột star: hạng sao 1–6, ngoài khoảng là lỗi", () => {
    const ok = planTemplateImport(toBook({ SUPPLIERS: [{ code: "HTL-HANOI-SAMPLEA", name: "Khách sạn Mẫu A", types: "HOTEL", star: 4 }] }, { SUPPLIERS: ["code", "name", "types", "star"] }), ex, TODAY);
    expect(planHasErrors(ok)).toBe(false);
    expect(ok.ops.suppliers[0].values.star).toBe(4);
    const bad = planTemplateImport(toBook({ SUPPLIERS: [{ code: "HTL-HANOI-SAMPLEA", name: "Khách sạn Mẫu A", types: "HOTEL", star: 7 }] }, { SUPPLIERS: ["code", "name", "types", "star"] }), ex, TODAY);
    expect(planHasErrors(bad)).toBe(true);
  });

  it("lỗi chặn nhập: mã sai, khách sạn thiếu NCC, thành phố lạ, 2 NCC ưu tiên, USD cho giá chuẩn, hợp đồng NCC khác", () => {
    const p = planTemplateImport(
      toBook({
        PRODUCTS: [
          { code: "bad code!", service_code: "X", category: "TRANSPORT", name_vi: "A", unit: "PAX" },
          { code: "HTL-NEW-STD", service_code: "HTL-NEW", category: "HOTEL", name_vi: "KS mới", unit: "ROOM_NIGHT" },
          { code: "TKT-A", service_code: "TKT-A", category: "TICKET", name_vi: "Vé", unit: "TICKET", city_codes: "ATLANTIS" },
        ],
        SUPPLIER_PRODUCTS: [
          { supplier_code: "TRN-HANOI-DEMOCAR", product_code: "TRN-HANOI-HALONG-16S", preferred: "TRUE" },
          { supplier_code: "HTL-HANOI-SAMPLEA", product_code: "TRN-HANOI-HALONG-16S", preferred: "TRUE" },
          { supplier_code: "TRN-HANOI-DEMOCAR", product_code: "HTL-HANOI-SAMPLEA-DLX" },
        ],
        RATES: [
          { product_code: "TRN-HANOI-HALONG-16S", valid_from: "2027-01-01", valid_to: "2027-12-31", currency: "USD", cost: 100 },
          { product_code: "TRN-HANOI-HALONG-16S", supplier_code: "TRN-HANOI-DEMOCAR", contract_code: "HTL-HANOI-SAMPLEA-2027", valid_from: "2027-01-01", valid_to: "2027-12-31", cost: 1 },
          { product_code: "TRN-HANOI-HALONG-16S", valid_from: "2027-02-01", valid_to: "2027-01-01", cost: 1, min_pax: 5, max_pax: 2 },
        ],
      }),
      ex,
      TODAY,
    );
    const msgs = p.issues.filter((i) => i.level === "error").map((i) => `${i.tab}:${i.row} ${i.message}`);
    expect(msgs.some((m) => m.startsWith("PRODUCTS:2") && m.includes("sai quy ước"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("PRODUCTS:3") && m.includes("supplier_code"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("PRODUCTS:4") && m.includes("ATLANTIS"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("SUPPLIER_PRODUCTS:3") && m.includes("2 NCC ưu tiên"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("SUPPLIER_PRODUCTS:4") && m.includes("dịch vụ riêng"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("RATES:2") && m.includes("VND"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("RATES:3") && m.includes("không thuộc NCC"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("RATES:4") && m.includes("valid_to"))).toBe(true);
    expect(msgs.some((m) => m.startsWith("RATES:4") && m.includes("max_pax"))).toBe(true);
    expect(planHasErrors(p)).toBe(true);
  });

  it("giá: thay theo cặp (dịch vụ, NCC); giá NCC sở hữu = giá chuẩn; cảnh báo chồng dòng", () => {
    const p = planTemplateImport(
      toBook({
        RATES: [
          { product_code: "HTL-HANOI-SAMPLEA-DLX", supplier_code: "HTL-HANOI-SAMPLEA", contract_code: "HTL-HANOI-SAMPLEA-2027", valid_from: "2027-01-01", valid_to: "2027-12-31", currency: "USD", cost: 65 },
          { product_code: "TRN-HANOI-HALONG-16S", supplier_code: "TRN-HANOI-DEMOCAR", valid_from: "2027-01-01", valid_to: "2027-06-30", cost: 2_200_000 },
          { product_code: "TRN-HANOI-HALONG-16S", supplier_code: "TRN-HANOI-DEMOCAR", valid_from: "2027-06-01", valid_to: "2027-12-31", cost: 2_400_000 },
        ],
      }),
      ex,
      TODAY,
    );
    expect(planHasErrors(p)).toBe(false);
    expect(p.ops.rates.map((g) => [g.productCode, g.supplierCode, g.rows.length])).toEqual([
      ["HTL-HANOI-SAMPLEA-DLX", null, 1],
      ["TRN-HANOI-HALONG-16S", "TRN-HANOI-DEMOCAR", 2],
    ]);
    expect(p.tabs.RATES).toMatchObject({ update: 3 });
    expect(p.issues.some((i) => i.level === "warning" && i.message.includes("chồng"))).toBe(true);
  });

  it("người liên hệ: thay toàn bộ theo NCC; NCC đang dùng thiếu liên hệ → cảnh báo", () => {
    const p = planTemplateImport(
      {
        ...one("CONTACTS", { supplier_code: "HTL-HANOI-SAMPLEA", name: "Lễ tân Mẫu", role: "reservation", email: "le.tan@example.com", is_primary: "TRUE" }),
        ...toBook({ SUPPLIERS: [{ code: "TRN-HANOI-NOCONTACT", name: "Xe Không Liên Hệ", types: "TRANSPORT" }] }),
      },
      ex,
      TODAY,
    );
    expect(planHasErrors(p)).toBe(false);
    expect(p.ops.contacts).toEqual([{ supplierCode: "HTL-HANOI-SAMPLEA", rows: [expect.objectContaining({ name: "Lễ tân Mẫu", role: "RESERVATION", isPrimary: true })] }]);
    expect(p.issues.some((i) => i.level === "warning" && i.message.includes("TRN-HANOI-NOCONTACT"))).toBe(true);
  });

  it("tên gốc bỏ phần lựa chọn ở cuối (— / – / -)", () => {
    expect(baseProductName("Hà Nội – Hạ Long — 16 chỗ", "16 chỗ")).toBe("Hà Nội – Hạ Long");
    expect(baseProductName("KS Mẫu – Deluxe (2 giường)", "Deluxe (2 giường)")).toBe("KS Mẫu");
    expect(baseProductName("Vé A", "B")).toBe("Vé A");
  });

  it("thiếu cột bắt buộc → lỗi cả tab; cột lạ → cảnh báo", () => {
    const p = planTemplateImport(one("PRODUCTS", { code: "X-1", foo: "bar" }), ex, TODAY);
    expect(p.issues.find((i) => i.level === "error")?.message).toContain("Thiếu cột bắt buộc");
    expect(p.issues.some((i) => i.level === "warning" && i.message.includes("foo"))).toBe(true);
    expect(p.ops.products).toEqual([]);
  });
});

describe("file .xlsx mẫu (3 sheet không mã)", () => {
  const vn: Existing = { ...ex, prices: [
    { id: "r1", productId: "p1", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 1_000_000, currency: "VND", paxType: "ALL" },
    { id: "r9", productId: "p1", season: "TET", validFrom: "2027-02-01", validTo: "2027-02-15", dayType: "ALL", cost: 1_900_000, currency: "VND", paxType: "ALL" },
    { id: "r5", productId: "p5", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 250_000, currency: "VND", paxType: "ALL" },
  ], products: [...products, { id: "p5", code: "TKT-A", serviceCode: "TKT-A", category: "TICKET", name: "Vé A · Người lớn", unit: "TICKET", region: "NORTH", active: true },
    { id: "p6", code: "TKT-A-2", serviceCode: "TKT-A-2", category: "TICKET", name: "Vé A · Người lớn", unit: "TICKET", region: "CENTRAL", active: true }] };
  const rc = {
    routes: [{ id: "rt1", code: "HN-HL", name: "Hà Nội – Hạ Long", aliases: [], region: "NORTH", kind: "DAY", km: 170, active: true }] as unknown as import("@/lib/domain/transport").TransportRoute[],
    vehicles: [7, 16, 29, 35, 45].map((n) => ({ id: `v${n}`, name: `${n} chỗ`, seats: n, active: true, autoPick: true })) as unknown as import("@/lib/domain/transport").VehicleType[],
    rates: [],
    prices: [],
  };
  const roundTrip = async () => {
    vi.mock("server-only", () => ({}));
    const { buildTemplateXlsx, readTemplateXlsx } = await import("@/lib/import/xlsx");
    const { exportSimpleRows } = await import("@/lib/import/catalog-simple");
    const buf = await buildTemplateXlsx(cities, { ...exportTemplateRows(vn), ...exportSimpleRows(vn, rc, TODAY) });
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return { ab, ...(await readTemplateXlsx(ab)) };
  };
  const plan = async (r: Awaited<ReturnType<typeof roundTrip>>) => {
    const { expandSimple } = await import("@/lib/import/catalog-simple");
    const x = expandSimple(r.simple, r.book, vn, rc, TODAY);
    return { x, p: planTemplateImport(x.book, vn, TODAY) };
  };

  it("xuất → đọc lại → không đổi gì; không có mã dịch vụ, có ô chọn", async () => {
    const r = await roundTrip();
    expect(r.ignored).toEqual([]);
    expect(r.simple.ROOMS!.rows.map((x) => [x.ncc, x["loại phòng"], x["thường"], x["tết"]])).toEqual([["Khách sạn Mẫu A", "Deluxe", "1000000", ""], ["Khách sạn Mẫu A", "Deluxe", "", "1900000"]]);
    const { x, p } = await plan(r);
    expect([...x.issues, ...p.issues].filter((i) => i.level === "error")).toEqual([]);
    expect(x.routes).toEqual([]);
    expect(Object.values(p.ops).every((o) => o.length === 0)).toBe(true);
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.ab);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["HUONG_DAN", "_REF", "Phòng & cabin", "Dịch vụ khác", "Xe", "SUPPLIERS", "CONTACTS", "CONTRACTS"]);
    const dv = (wb.getWorksheet("SUPPLIERS") as unknown as { dataValidations: { model: Record<string, { formulae: string[] }> } }).dataValidations.model;
    expect(Object.values(dv).some((v) => v.formulae[0].startsWith("_REF!"))).toBe(true);
  });

  it("sửa giá giữ các dòng giá khác; thêm phòng, dịch vụ, tuyến mới", async () => {
    const r = await roundTrip();
    r.simple.ROOMS!.rows[0]["thường"] = "1.100.000";
    r.simple.ROOMS!.rows.push({ __row: "9", ncc: "khach san mau a", "loại phòng": "Suite", "thường": "2000000", "cuối tuần": "2200000", "từ ngày": "2027-01-01", "đến ngày": "2027-12-31" } as TemplateRow);
    r.simple.SERVICES!.rows.find((x) => x["vùng"] === "Miền Bắc")!["giá vốn"] = "260000";
    r.simple.SERVICES!.rows.push({ __row: "9", "loại": "Vé thắng cảnh", "tên": "Thuyền mẫu", "vùng": "", "tính theo": "2 khách / chiếc", "giá vốn": "500000", ncc: "Xe Demo" } as TemplateRow);
    r.simple.ROUTES!.rows[0].km = "175";
    r.simple.ROUTES!.rows.push({ __row: "9", "tuyến": "Sapa – Bản mẫu", "vùng": "Miền Bắc", "số chỗ tối đa": "16", "giá trọn 7 chỗ": "250000", "giá trọn 16 chỗ": "400000" } as TemplateRow);
    const { x, p } = await plan(r);
    expect([...x.issues, ...p.issues].filter((i) => i.level === "error")).toEqual([]);
    const rate = (c: string) => p.ops.rates.find((g) => g.productCode === c)!.rows.map((v) => Number(v.values.cost)).sort((a, b) => a - b);
    expect(rate("HTL-HANOI-SAMPLEA-DLX")).toEqual([1_100_000, 1_900_000]);
    expect(rate("TKT-A")).toEqual([260_000]);
    expect(p.ops.products.map((o) => [o.id, o.values.name, o.values.unit, o.values.perPax])).toEqual([[undefined, "Khách sạn Mẫu A — Suite", "ROOM_NIGHT", null], [undefined, "Thuyền mẫu", "ITEM", 2]]);
    expect(p.ops.links).toHaveLength(1);
    expect(x.routes).toEqual([{ id: "rt1", name: "Hà Nội – Hạ Long", km: 175, prices: [] }, { id: undefined, name: "Sapa – Bản mẫu", region: "NORTH", maxSeats: 16, prices: [{ vehicleTypeId: "v7", price: 250_000 }, { vehicleTypeId: "v16", price: 400_000 }] }]);
  });

  it("NCC có 2 phòng trùng tên → xuất kèm mã, nhập lại không đổi gì", async () => {
    const { expandSimple, exportSimpleRows } = await import("@/lib/import/catalog-simple");
    const dup: Existing = { ...vn, products: [...vn.products, { ...products[0], id: "p1b", code: "HTL-HANOI-SAMPLEA-DLX-2" }] };
    const rows = exportSimpleRows(dup, rc, TODAY).ROOMS.map((x, i) => ({ __row: String(i + 2), ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v === null ? "" : String(v)])) }) as TemplateRow);
    const x = expandSimple({ ROOMS: { headers: ["ncc", "loại phòng", "từ ngày", "đến ngày"], rows } }, {}, dup, rc, TODAY);
    expect(x.issues).toEqual([]);
    expect(x.book).toEqual({});
  });

  it("NCC không có, ngày sai, số sai → báo lỗi đúng sheet, dòng", async () => {
    const { expandSimple } = await import("@/lib/import/catalog-simple");
    const r = await roundTrip();
    r.simple.ROOMS!.rows = [{ __row: "5", ncc: "Không có", "loại phòng": "X", "thường": "abc", "từ ngày": "2027-13-01", "đến ngày": "2027-12-31" } as TemplateRow];
    const x = expandSimple(r.simple, r.book, vn, rc, TODAY);
    expect(x.issues.filter((i) => i.level === "error" && i.tab === "ROOMS" && i.row === 5)).toHaveLength(3);
  });
});
