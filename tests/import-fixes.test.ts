import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

/** Lỗi import tìm được khi rà 12/2026 (docs/IMPORT.md, docs/CATALOG.md) — dữ liệu GIẢ */
vi.mock("server-only", () => ({}));
import type { Product, ProductPrice, Supplier } from "@/lib/domain/catalog";
import type { TransportRoute } from "@/lib/domain/transport";
import type { Booking, Lead, OpsService, Payment } from "@/lib/domain/types";
import { SIMPLE_COLUMNS, exportSimpleRows, expandSimple, type SimpleTab } from "@/lib/import/catalog-simple";
import { planTemplateImport, type Existing, type ExportCell, type TemplateRow } from "@/lib/import/catalog-template";
import { parseDate, parseMoney } from "@/lib/import/parse";
import { buildImportPlan } from "@/lib/import/plan";
import { exportTripRows, planTripImport, rowsToBook, TRIP_TABS, TRIP_XLSX_COLUMNS, type TripBook, type TripExisting } from "@/lib/import/trip-template";
import { readRawXlsx, readSpecXlsx } from "@/lib/import/xlsx";

const TODAY = "2026-12-11";
const ab = async (wb: ExcelJS.Workbook) => { const b = Buffer.from(await wb.xlsx.writeBuffer()); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const SPEC = { tabs: TRIP_TABS, columns: TRIP_XLSX_COLUMNS, noMergedNumbers: true };
const HEAD = ["booking_code", "date", "amount", "currency", "kind", "note"];
async function payments(fill: (ws: ExcelJS.Worksheet) => void, head = HEAD) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("PAYMENTS");
  ws.addRow(head);
  fill(ws);
  return readSpecXlsx(await ab(wb), SPEC);
}
const sheet = (rows: Record<string, string>[], headers?: string[]) => ({ headers: headers ?? [...new Set(rows.flatMap((r) => Object.keys(r)))], rows: rows.map((r, i) => ({ __row: String(i + 2), ...r }) as TemplateRow) });
const errs = (p: { issues: { level: string; message: string }[] }) => p.issues.filter((i) => i.level === "error").map((i) => i.message);
const warns = (p: { issues: { level: string; message: string }[] }) => p.issues.filter((i) => i.level === "warning").map((i) => i.message).join("\n");

const BK: Booking = {
  id: "b1", bookingNo: "EA26-0007", code: "101226-S5-BOB-6D-4P", salesId: "u5", customerName: "Bob Stone", adults: 4, children: 0, closedAt: "2026-11-05", startDate: "2026-12-10", endDate: "2026-12-15",
  status: "ACTIVE", landTourVN: 30_000_000, landTourIntl: 0, airfare: 0, opsStatus: "NOT_SENT", currency: "VND", fxRate: 1,
};
const REQ: Lead = { id: "aaaaaaaa-0000", code: "NA0127-S2-ALICE-5D-2P", salesId: "u5", customerId: "c1", customerName: "Alice Walker", phone: "+63 917 000 1111", receivedAt: "2026-11-20", status: "CONTACTED" };
const existing = (over: Partial<TripExisting> = {}): TripExisting => ({
  users: [{ id: "u5", name: "Sales Năm", email: "s5@example.com", salesCode: "sales_5", active: true }],
  customers: [{ id: "c1", name: "Alice Walker", phone: "+63 917 000 1111", phoneKey: "170001111" }],
  requests: [], followUps: [], bookings: [BK], payments: [], services: [], suppliers: [{ id: "s1", code: "HTL-A", name: "Khách sạn A" }], accounts: [], documents: [], notes: [],
  usdRate: 25_000, requestSources: [], paymentMethods: [], ...over,
});

describe("số", () => {
  it("nhóm nghìn sai → không đoán; số lẻ dài / bắt đầu bằng 0 là thập phân", () => {
    expect(parseMoney("1.234.567")).toBe(1_234_567);
    expect(parseMoney("4.830.000,00")).toBe(4_830_000);
    expect(parseMoney("1,234,567.50")).toBe(1_234_567.5);
    expect(parseMoney("333333.3333333333")).toBeCloseTo(333_333.33, 2);
    expect(parseMoney("0.125")).toBe(0.125);
    expect(parseMoney("0,125")).toBe(0.125);
    for (const bad of ["1.23.456", "1.2.3", "10000.000", "1,2345,678"]) expect(parseMoney(bad), bad).toBeNull();
  });
  it("ô số lẻ của Excel (công thức chia, tỷ giá 3 số lẻ) đọc đúng, không thành số nghìn lần", async () => {
    const { book } = await payments((ws) => {
      ws.addRow([BK.code, "2026-11-06", 1_000_000 / 3, "", "DEPOSIT"]);
      ws.addRow([BK.code, "2026-11-07", 1234.567, "USD", "BALANCE"]);
      ws.addRow([BK.code, "2026-11-08", { formula: "1000000/3", result: 1_000_000 / 3 } as ExcelJS.CellValue, "", "BALANCE"]);
    });
    const p = planTripImport(book as TripBook, existing(), TODAY);
    expect(errs(p)).toEqual([]);
    expect(p.ops.payments.map((x) => x.values.originalAmount ?? x.values.amount)).toEqual([333_333, 1234.57, 333_333]);
  });
  it("đọc thô sheet cũ: số lẻ + ô lỗi công thức", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("x").addRow([1234.567, { error: "#REF!" } as ExcelJS.CellValue, 5]);
    const [{ rows }] = await readRawXlsx(await ab(wb));
    expect(rows[0].map(parseMoney)).toEqual([1234.567, null, 5]);
  });
  it("mẫu danh mục cũ (RATES): chữ “850.000” là 850 nghìn, không phải 850", () => {
    const p = planTemplateImport({ RATES: sheet([{ product_code: "TKT-A", valid_from: "2026-01-01", valid_to: "2026-12-31", cost: "850.000" }]) }, cat(), TODAY);
    expect(errs(p)).toEqual([]);
    expect(p.ops.rates[0].rows[0].values.cost).toBe(850_000);
  });
  it("ngày: số thừa ở cuối / serial ngoài khoảng → lỗi", () => {
    expect(parseDate("2026-01-155")).toBeNull();
    expect(parseDate("12345")).toBeNull();
    expect(parseDate("46217")).toBe("2026-07-14");
  });
});

describe("đọc .xlsx", () => {
  it("dòng dữ liệu sau quãng trống dài không bị bỏ", async () => {
    const { book } = await payments((ws) => { ws.getRow(300).values = [BK.code, "2026-11-06", 5, "", "DEPOSIT"]; });
    expect(book.PAYMENTS.rows.map((r) => r.__row)).toEqual(["300"]);
  });
  it("ô lỗi công thức → báo ô nào, không coi là ô trống", async () => {
    await expect(payments((ws) => { ws.addRow([BK.code, "2026-11-06", { formula: "A1/0", result: { error: "#DIV/0!" } } as ExcelJS.CellValue, "", "DEPOSIT"]); })).rejects.toThrow(/PAYMENTS!C2.*#DIV\/0!/);
  });
  it("số tiền ở ô gộp nhiều dòng → lỗi (không nhân đôi khoản tiền); code gộp thì vẫn hiểu", async () => {
    const two = (ws: ExcelJS.Worksheet) => { ws.addRow([BK.code, "2026-11-06", 5_000_000, "", "DEPOSIT", "a"]); ws.addRow([null, "2026-11-07", 1_000_000, "", "BALANCE", "b"]); };
    const ok = await payments((ws) => { two(ws); ws.mergeCells("A2:A3"); });
    expect(ok.book.PAYMENTS.rows.map((r) => r.booking_code)).toEqual([BK.code, BK.code]);
    await expect(payments((ws) => { two(ws); ws.mergeCells("C2:C3"); })).rejects.toThrow(/C3.*gộp/);
  });
  it("hai cột cùng tên → lỗi, không lấy bừa cột sau", async () => {
    await expect(payments((ws) => { ws.addRow([BK.code, "2026-11-06", 5, "", "DEPOSIT", 0]); }, ["booking_code", "date", "amount", "currency", "kind", "amount"])).rejects.toThrow(/amount/);
  });
  it("link có chữ định dạng, công thức chưa có kết quả → chữ thường, không thành [object Object]", async () => {
    const { book } = await payments((ws) => {
      ws.addRow([BK.code, "2026-11-06", 5, "", "DEPOSIT", { text: { richText: [{ text: "a@" }, { text: "b.com" }] }, hyperlink: "mailto:a@b.com" } as unknown as ExcelJS.CellValue]);
      ws.addRow([BK.code, "2026-11-06", 5, "", "DEPOSIT", { formula: 'IF(1=1,"","x")' } as ExcelJS.CellValue]);
    });
    expect(book.PAYMENTS.rows.map((r) => r.note)).toEqual(["a@b.com", ""]);
  });
  it("cột % gõ 30% → 30", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("SUPPLIERS");
    ws.addRow(["code", "deposit_pct"]);
    ws.addRow(["A", 0.3]).getCell(2).numFmt = "0%";
    const { book } = await readSpecXlsx(await ab(wb), { tabs: ["SUPPLIERS"], columns: { SUPPLIERS: [{ key: "code" }, { key: "deposit_pct", type: "number" }] } });
    expect(book.SUPPLIERS.rows[0].deposit_pct).toBe("30");
  });
});

describe("request / booking: nhập lại, ghép, tiền tệ", () => {
  it("khoản VND lẻ: nhập lại cùng file không ghi thêm lần nữa", () => {
    const file = { PAYMENTS: sheet([{ booking_code: BK.code, date: "2026-11-06", amount: "333333,33", kind: "DEPOSIT" }]) };
    const a = planTripImport(file, existing(), TODAY).ops.payments[0].values;
    const again = planTripImport(file, existing({ payments: [{ id: "p", bookingId: "b1", kind: "DEPOSIT", date: a.date, amount: a.amount, currency: "VND" } as Payment] }), TODAY);
    expect(again.tabs.PAYMENTS).toMatchObject({ create: 0, unchanged: 1 });
  });
  it("khoản sales đã ghi, chờ Kế toán xác nhận: không ghi trùng", () => {
    const p = planTripImport({ PAYMENTS: sheet([{ booking_code: BK.code, date: "2026-11-06", amount: "5000000", kind: "DEPOSIT" }]) },
      existing({ pendingPayments: [{ id: "p", bookingId: "b1", kind: "DEPOSIT", date: "2026-11-06", amount: 5_000_000, currency: "VND" }] }), TODAY);
    expect(p.tabs.PAYMENTS).toMatchObject({ create: 0, unchanged: 1 });
    expect(warns(p)).toMatch(/chờ Kế toán/);
  });
  it("chữ nhiều dòng lưu dạng CRLF: xuất → nhập không tạo follow-up trùng, không báo sửa", () => {
    const ex = existing({
      requests: [{ ...REQ, customerNotes: "a\r\nb" }], followUps: [{ id: "f1", requestId: REQ.id, date: "2026-11-22", feedback: "gọi lại\r\nchờ vé" }],
      notes: [{ requestId: REQ.id, body: "x\r\ny" }],
    });
    const lf = Object.fromEntries(Object.entries(exportTripRows(ex)).map(([k, rs]) => [k, rs.map((r) => Object.fromEntries(Object.entries(r).map(([c, v]) => [c, typeof v === "string" ? v.replace(/\r\n/g, "\n") : v])))]));
    lf.REQUESTS[0].internal_note = "x\ny";
    const p = planTripImport(rowsToBook(lf), ex, TODAY);
    expect([p.ops.requests, p.ops.followUps]).toEqual([[], []]);
  });
  it("app có request trùng code / booking huỷ cùng code với booking đang chạy: xuất → nhập không lỗi", () => {
    const ex = existing({
      requests: [REQ, { ...REQ, id: "bbbbbbbb-0000" }],
      bookings: [{ ...BK, id: "b0", bookingNo: "EA26-0001", status: "CANCELLED" }, BK],
      payments: [{ id: "p", bookingId: "b1", date: "2026-11-06", amount: 1, currency: "VND", kind: "DEPOSIT" } as Payment],
    });
    const p = planTripImport(rowsToBook(exportTripRows(ex)), ex, TODAY);
    expect(errs(p)).toEqual([]);
    for (const t of TRIP_TABS) expect(p.tabs[t], t).toMatchObject({ create: 0, update: 0 });
    // Tham chiếu theo code: booking → bản đang chạy; request → phải ghi mã
    const q = planTripImport({
      ...rowsToBook({ REQUESTS: exportTripRows(ex).REQUESTS, BOOKINGS: exportTripRows(ex).BOOKINGS }),
      PAYMENTS: sheet([{ booking_code: BK.code, date: "2026-11-09", amount: "5", kind: "DEPOSIT" }]),
      FOLLOW_UPS: sheet([{ request_code: REQ.code!, date: "2026-11-09", feedback: "x" }]),
    }, ex, TODAY);
    expect(q.ops.payments[0].bookingKey).toBe("b:b1");
    expect(errs(q)).toEqual([expect.stringMatching(/khớp nhiều request/)]);
  });
  it("dòng mới trùng code với dòng khác trong file vẫn lỗi", () => {
    const p = planTripImport({ REQUESTS: sheet([{ code: "X-1", received_at: "2026-11-01", customer_name: "A" }, { code: "x-1", received_at: "2026-11-01", customer_name: "B" }]) }, existing(), TODAY);
    expect(errs(p)).toHaveLength(1);
  });
  it("chỉ có cột commission_main: giữ lợi nhuận và phần sales hỗ trợ đã chốt", () => {
    const prev = { ...BK, commissionSnapshot: { finalizedAt: "2026-12-15", profit: 10_000_000, mainRate: 0.05, mainAmount: 500_000, supportRate: 0.03, supportAmount: 300_000 } };
    const p = planTripImport({ BOOKINGS: sheet([{ booking_no: BK.bookingNo, code: BK.code, commission_main: "600000" }]) }, existing({ bookings: [prev] }), TODAY);
    expect(p.ops.bookings[0].values.commissionSnapshot).toMatchObject({ profit: 10_000_000, mainAmount: 600_000, supportAmount: 300_000 });
  });
  it("booking VND có fx_rate trong file → tỷ giá vẫn 1; USD với tỷ giá 25,4 (mất phần nghìn) → lỗi", () => {
    const p = planTripImport({ BOOKINGS: sheet([{ code: BK.code, currency: "VND", fx_rate: "25400" }]) }, existing(), TODAY);
    expect(p.ops.bookings).toEqual([]);
    expect(errs(planTripImport({ BOOKINGS: sheet([{ code: BK.code, currency: "USD", fx_rate: "25.4" }]) }, existing(), TODAY))).toEqual([expect.stringMatching(/fx_rate/)]);
    expect(errs(planTripImport({ PAYMENTS: sheet([{ booking_code: BK.code, date: "2026-11-06", amount: "100", currency: "USD", fx_rate: "25.4", kind: "DEPOSIT" }]) }, existing(), TODAY))).toEqual([expect.stringMatching(/fx_rate/)]);
  });
  it("đúng / sai không nhận ra → lỗi, không lặng lẽ thành FALSE", () => {
    const f = (v: string) => planTripImport({ FOLLOW_UPS: sheet([{ request_id: REQ.id, date: "2026-11-09", feedback: "x", no_reply: v }]) }, existing({ requests: [REQ] }), TODAY);
    expect(errs(f("có lẽ"))).toHaveLength(1);
    expect(f("TRUE").ops.followUps[0].values.noReply).toBe(true);
    expect(f("FALSE").ops.followUps[0].values.noReply).toBe(false);
  });
  it("mã quá ngắn không ghép bừa vào request / dòng chi phí", () => {
    const ex = existing({ requests: [REQ], services: [{ id: "cccccccc-1", bookingId: "b1", category: "HOTEL", description: "H", unitPrice: 1, quantity: 1, status: "BOOKED" } as OpsService] });
    expect(errs(planTripImport({ REQUESTS: sheet([{ request_id: "a", code: "Z" }]), COSTS: sheet([{ booking_code: BK.code, line_id: "c", description: "H", unit_price: "2" }]) }, ex, TODAY))).toHaveLength(2);
  });
  it("cùng SĐT nhưng tên khác hẳn → vẫn ghép, có cảnh báo để kiểm", () => {
    const row = { code: "N-1", received_at: "2026-11-01", customer_name: "Zed Khác", phone: "+63 917 000 1111" };
    const p = planTripImport({ REQUESTS: sheet([row, { ...row, code: "N-2", customer_name: "Alice W." }]) }, existing(), TODAY);
    expect(p.issues.filter((i) => /Alice Walker/.test(i.message)).map((i) => i.row)).toEqual([2]);
  });
  it("9 số cuối trùng nhưng khác mã nước → khách khác, không ghép", () => {
    const p = planTripImport({ REQUESTS: sheet([{ code: "N-1", received_at: "2026-11-01", customer_name: "Zed Khác", phone: "+84 917 000 1111" }]) }, existing(), TODAY);
    expect(p.ops.customers).toHaveLength(1);
  });
  it("đổi ngày đến: báo dịch vụ giữ ngày hay dời theo; tour hoàn tất trong app giữ nguyên ngày, giá", () => {
    const svc = { id: "cccccccc-1", bookingId: "b1", category: "HOTEL", description: "H", date: "2026-12-10", unitPrice: 1, quantity: 1, status: "BOOKED" } as OpsService;
    const plan = (row: Record<string, string>, b: Partial<Booking> = {}) => planTripImport({ BOOKINGS: sheet([{ code: BK.code, ...row }]) }, existing({ services: [svc], bookings: [{ ...BK, ...b }] }), TODAY);
    expect(warns(plan({ start_date: "2026-12-11" }))).toMatch(/dịch vụ giữ ngày cũ/);
    expect(warns(plan({ start_date: "2026-12-11", end_date: "2026-12-20" }))).toMatch(/dời theo/);
    const p = plan({ start_date: "2026-12-11", land_tour_vn: "99000000", note: "x" }, { opsStatus: "COMPLETED", closeSnapshot: {} as Booking["closeSnapshot"] });
    expect(warns(p)).toMatch(/Tour đã hoàn tất.*giữ nguyên ngày/);
    expect(p.ops.bookings[0].values).toEqual({ note: "x" });
    expect(p.tabs.BOOKINGS!.changes[0].fields?.map((x) => x.field)).toEqual(["note"]);
  });
  it("tour hoàn tất trong app: import không đổi chi phí, tình trạng điều hành (lãi, hoa hồng đã chốt); tour cũ từ sheet vẫn sửa được", () => {
    const svc = { id: "cccccccc-1", bookingId: "b1", category: "HOTEL", description: "H", unitPrice: 1, quantity: 1, status: "BOOKED" } as OpsService;
    const costs = { COSTS: sheet([{ booking_code: BK.code, line_id: "cccccccc", description: "H", unit_price: "2" }, { booking_code: BK.code, line_id: "", description: "Mới", unit_price: "5" }]) };
    const done = (b: Partial<Booking>) => existing({ services: [svc], bookings: [{ ...BK, opsStatus: "COMPLETED", ...b }] });
    const p = planTripImport({ ...costs, BOOKINGS: sheet([{ code: BK.code, ops_status: "IN_PROGRESS" }]) }, done({ closeSnapshot: {} as Booking["closeSnapshot"] }), TODAY);
    expect([errs(p), p.ops.costs, p.ops.bookings]).toEqual([[], [], []]);
    expect(warns(p)).toMatch(/chi phí đã khoá/);
    expect(warns(p)).toMatch(/giữ nguyên tình trạng điều hành/);
    expect(planTripImport(costs, done({}), TODAY).ops.costs).toHaveLength(2);
  });
  it("import không khôi phục booking huỷ: giữ trạng thái, báo làm trong app", () => {
    const old = { ...BK, id: "b0", bookingNo: "EA26-0001", status: "CANCELLED" as const };
    const p = planTripImport({ BOOKINGS: sheet([{ booking_no: "EA26-0001", code: BK.code, status: "ACTIVE" }]) }, existing({ bookings: [old, BK] }), TODAY);
    expect(errs(p)).toEqual([]);
    expect(warns(p)).toMatch(/giữ nguyên CANCELLED/);
  });
  it("chi phí đang trả guide, file ghi NCC → bỏ guide (không để 2 người nhận tiền)", () => {
    const svc = { id: "cccccccc-1", bookingId: "b1", category: "GUIDE", description: "G", resourceId: "g1", unitPrice: 1, quantity: 1, status: "BOOKED" } as OpsService;
    const p = planTripImport({ COSTS: sheet([{ booking_code: BK.code, line_id: "cccccccc", description: "G", unit_price: "1", supplier_code: "HTL-A" }]) }, existing({ services: [svc] }), TODAY);
    expect(p.ops.costs[0].values).toMatchObject({ supplierId: "s1", resourceId: null });
  });
  it("sheet cũ: ngày về / ngày cọc không đọc được phải báo", () => {
    const csv = "Code,Tên khách,Sales,Số lượng khách,Ngày chốt booking,Thời gian đến,Thời gian đi,Tổng giá bán,Deposit Amount,Deposit Date,Status\nA-1,Bob,s,2,01/11/2026,10/12/2026,15/13/2026,1000000,500000,hôm qua,Booked\n";
    const m = buildImportPlan({ bookings: csv }, { from: "2026-01-01", today: TODAY, users: [] }).issues.map((i) => i.message).join("\n");
    expect(m).toMatch(/15\/13\/2026/);
    expect(m).toMatch(/hôm qua/);
  });
});

// ---------------- Danh mục ----------------

const HOTEL: Supplier = { id: "s1", code: "HTL-A", name: "Khách sạn A", types: ["HOTEL"], status: "ACTIVE", active: true } as Supplier;
const room = (id: string, label: string, over: Partial<Product> = {}): Product => ({ id, code: `HTL-A-${id.toUpperCase()}`, serviceCode: "HTL-A", category: "HOTEL", name: `Khách sạn A — ${label}`, optionLabel: label, unit: "ROOM_NIGHT", supplierId: "s1", active: true, ...over }) as Product;
const svc = (id: string, name: string, over: Partial<Product> = {}): Product => ({ id, code: `TKT-${id.toUpperCase()}`, serviceCode: `TKT-${id.toUpperCase()}`, category: "TICKET", name, unit: "TICKET", region: "NORTH", active: true, ...over }) as Product;
const price = (id: string, productId: string, over: Partial<ProductPrice> = {}): ProductPrice => ({ id, productId, season: "NORMAL", validFrom: "2026-01-01", validTo: "2026-12-31", dayType: "ALL", cost: 100_000, currency: "VND", paxType: "ALL", ...over }) as ProductPrice;
function cat(over: Partial<Existing> = {}): Existing {
  return { suppliers: [HOTEL], contacts: [], contracts: [], products: [svc("a", "Vé A")], links: [], prices: [], cities: [], ...over };
}
const RC = { routes: [] as TransportRoute[], vehicles: [], rates: [], prices: [] };
const simple = (rows: Partial<Record<SimpleTab, Record<string, ExportCell>[]>>) => Object.fromEntries((Object.keys(rows) as SimpleTab[]).map((t) => [t, sheet(rows[t]!.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)]))), SIMPLE_COLUMNS[t].map((c) => c.key))]));
const again = (e: Existing, edit: (r: Record<SimpleTab, Record<string, ExportCell>[]>) => void = () => {}, rc: Parameters<typeof expandSimple>[3] = RC) => { const r = exportSimpleRows(e, rc, TODAY); edit(r); return expandSimple(simple(r), {}, e, rc, TODAY); };

describe("danh mục 3 sheet gọn", () => {
  it("tàu: cột tính theo xuất → nhập không đổi; sửa một dòng là đổi cả loại cabin; cabin mới; ghi trái nhau hoặc không rõ → lỗi", () => {
    const ship = { ...HOTEL, id: "s1", code: "CRU-A", name: "Tàu A", types: ["CRUISE"] } as Supplier;
    const cabin = (o: Partial<Product> = {}) => room("dlx", "Deluxe", { category: "CRUISE", unit: "PAX", name: "Tàu A — Deluxe", ...o });
    const prices = [price("a", "dlx"), price("b", "dlx", { validFrom: "2027-01-01", validTo: "2027-12-31" })];
    const e = cat({ suppliers: [ship], products: [cabin({ perPax: 2 })], prices });
    expect(exportSimpleRows(e, RC, TODAY).ROOMS.map((r) => r["tính theo"])).toEqual(["Cabin 2 khách", "Cabin 2 khách"]);
    expect(again(e).book).toEqual({});
    const x = again(e, (r) => { r.ROOMS[1]["tính theo"] = "khách"; });
    expect([x.issues, x.book.PRODUCTS!.rows.map((r) => [r.code, r.per_pax]), x.book.RATES]).toEqual([[], [["HTL-A-DLX", "1"]], undefined]);
    expect(planTemplateImport(x.book, e, TODAY).ops.products).toEqual([expect.objectContaining({ id: "dlx", values: expect.objectContaining({ perPax: 1 }) })]);
    expect(again(e, (r) => { r.ROOMS[0]["tính theo"] = "Khách"; r.ROOMS[1]["tính theo"] = "Cabin 3 khách"; }).issues).toHaveLength(1);
    expect(again(e, (r) => { r.ROOMS[0]["tính theo"] = "tàu"; }).issues).toHaveLength(1);
    const add = again(e, (r) => { r.ROOMS.push({ ncc: "Tàu A", "loại phòng": "Suite", "tính theo": "Khách", thường: 5_000_000, "từ ngày": "2027-01-01", "đến ngày": "2027-12-31" }); });
    expect(add.book.PRODUCTS!.rows.map((r) => [r.option_label, r.unit, r.per_pax])).toEqual([["Suite", "PAX", "1"]]);
    // Khách sạn: luôn theo phòng / đêm
    const h = cat({ products: [room("dlx", "Deluxe")], prices });
    expect(again(h).book).toEqual({});
    expect(again(h, (r) => { r.ROOMS[0]["tính theo"] = "Khách"; }).issues).toHaveLength(1);
  });
  it("cùng khung có giá mọi ngày + giá ngày thường: xuất → nhập không đổi giá, sửa đúng dòng ngày thường", () => {
    for (const order of [["ALL", "WEEKDAY"], ["WEEKDAY", "ALL"]] as const) {
      const e = cat({ products: [room("dlx", "Deluxe")], prices: order.map((d) => price(d, "dlx", { dayType: d, cost: d === "ALL" ? 1_000_000 : 800_000 })) });
      expect(exportSimpleRows(e, RC, TODAY).ROOMS[0]["thường"]).toBe(800_000);
      expect(again(e).book.RATES).toBeUndefined();
      const x = again(e, (r) => { r.ROOMS[0]["thường"] = 850_000; });
      expect(Object.fromEntries(x.book.RATES!.rows.map((r) => [r.day_type, r.cost]))).toEqual({ ALL: "1000000", WEEKDAY: "850000" });
    }
  });
  it("hai phòng đang dùng cùng tên, ghi tên trơn → lỗi, không tạo phòng thứ ba", () => {
    const e = cat({ products: [room("d1", "Deluxe"), room("d2", "Deluxe")] });
    expect(again(e).issues).toEqual([]);
    const x = again(e, (r) => { r.ROOMS = [{ ...r.ROOMS[0], "loại phòng": "Deluxe", thường: 500_000 }]; });
    expect(x.issues.map((i) => i.message)).toEqual([expect.stringMatching(/2 phòng/)]);
    expect(x.book.PRODUCTS).toBeUndefined();
  });
  it("hai dịch vụ chỉ khác hoa thường / dấu: mỗi dòng về đúng dịch vụ", () => {
    const e = cat({ products: [svc("z", "Vé tháp B"), svc("y", "Ve thap B")], prices: [price("1", "z", { cost: 111 }), price("2", "y", { cost: 222 })] });
    expect(again(e).book.RATES).toBeUndefined();
    expect(again(e, (r) => { r.SERVICES.reverse(); }).book.RATES).toBeUndefined();
  });
  it("hai dịch vụ trùng hẳn tên: file xuất nhận đúng dịch vụ theo mã ẩn; file không có mã mà thiếu dòng → lỗi, không ghi nhầm giá", () => {
    const e = cat({ products: [svc("z", "Vé B"), svc("y", "Vé B")], prices: [price("1", "z", { cost: 111_000 }), price("2", "y", { cost: 222_000 })] });
    expect(again(e).issues).toEqual([]);
    const y = again(e, (r) => { r.SERVICES = r.SERVICES.filter((v) => v["giá vốn"] === 222_000).map((v) => ({ ...v, "giá vốn": 230_000 })); });
    expect([y.issues, y.book.RATES!.rows.map((r) => [r.product_code, r.cost])]).toEqual([[], [["TKT-Y", "230000"]]]);
    const x = again(e, (r) => { r.SERVICES.shift(); r.SERVICES[0]._goc = null; });
    expect(x.issues.map((i) => i.message)).toEqual([expect.stringMatching(/2 dịch vụ/)]);
    expect(x.book.RATES).toBeUndefined();
  });
  it("hai giá cùng ngày bắt đầu, khác ngày kết thúc: nhập lại so đúng giá đã xuất", () => {
    const e = cat({ prices: [price("1", "a", { validTo: "2026-06-30", cost: 100 }), price("2", "a", { cost: 200 })] });
    expect(exportSimpleRows(e, RC, TODAY).SERVICES[0]["giá vốn"]).toBe(200);
    expect(again(e).book.RATES).toBeUndefined();
  });
  it("giá lẻ (công thức) làm tròn như DB: nhập lại không báo đổi", () => {
    const e = cat({ prices: [price("1", "a", { cost: 333_333.33 })] });
    expect(again(e, (r) => { r.SERVICES[0]["giá vốn"] = 1_000_000 / 3; }).book.RATES).toBeUndefined();
  });
  it("tên tuyến trùng tên khác của tuyến kia: ghi vào đúng tuyến mang tên đó", () => {
    const rt = (id: string, name: string, aliases: string[]) => ({ id, code: id.toUpperCase(), name, aliases, active: true, region: "NORTH", km: 10 }) as unknown as TransportRoute;
    const rc = { ...RC, routes: [rt("r1", "Hà Nội – Sapa", []), rt("r2", "Hà Nội – Lào Cai", ["Hà Nội - Sapa"])] };
    const x = again(cat(), (r) => { r.ROUTES = [{ tuyến: "Hà Nội – Sapa", km: 320 }]; }, rc);
    expect(x.routes.map((r) => [r.id, r.km])).toEqual([["r1", 320]]);
  });
});

describe("file xuất nhập lại: chỉ ghi chỗ đã sửa (cột ẩn _goc)", () => {
  const D = { products: [room("dlx", "Deluxe"), svc("a", "Vé A")] };
  /** Xuất từ `was`, sửa file, nhập khi app đang là `now` */
  const later = (was: Existing, now: Existing, edit: (r: Record<SimpleTab, Record<string, ExportCell>[]>) => void) => {
    const r = exportSimpleRows(was, RC, TODAY); edit(r);
    const x = expandSimple(simple(r), {}, now, RC, TODAY);
    return { x, p: planTemplateImport(x.book, now, TODAY) };
  };
  const costs = (p: ReturnType<typeof planTemplateImport>, code: string) => p.ops.rates.find((g) => g.productCode === code)?.rows.map((r) => [r.values.validFrom, r.values.validTo, Number(r.values.cost)]);

  it("app sửa giá sau khi xuất: dòng không sửa không trả giá về cũ; ô sửa đè lên giá mới thì cảnh báo", () => {
    const was = cat({ ...D, prices: [price("1", "a", { cost: 800_000 }), price("2", "dlx", { cost: 1_000_000 })] });
    const now = cat({ ...D, prices: [price("1", "a", { cost: 850_000 }), price("2", "dlx", { cost: 1_100_000 })] });
    expect(later(was, now, () => {}).x.book).toEqual({});
    const { x, p } = later(was, now, (r) => { r.ROOMS[0]["thường"] = 1_050_000; });
    expect(costs(p, "TKT-A")).toBeUndefined();
    expect(costs(p, "HTL-A-DLX")).toEqual([["2026-01-01", "2026-12-31", 1_050_000]]);
    expect(x.issues.map((i) => [i.level, i.message])).toEqual([["warning", expect.stringMatching(/1\.100\.000.*1\.000\.000/)]]);
  });
  it("phòng trùng giá: thứ tự dòng trong DB đổi vẫn không ghi đè; ghi số khác thì chỉ giữ số mới", () => {
    const two = [price("1", "dlx", { cost: 7_400_000 }), price("2", "dlx", { cost: 2_100_000 })], e = cat({ ...D, prices: two }), rev = cat({ ...D, prices: [...two].reverse() });
    expect([exportSimpleRows(e, RC, TODAY).ROOMS[0]["thường"], exportSimpleRows(rev, RC, TODAY).ROOMS[0]["thường"]]).toEqual([7_400_000, 7_400_000]);
    const noOrigin = (r: Record<SimpleTab, Record<string, ExportCell>[]>) => { r.ROOMS[0]._goc = null; };
    expect(later(e, rev, noOrigin).x.book.RATES).toBeUndefined();
    expect(costs(later(e, rev, (r) => { r.ROOMS[0]["thường"] = 5_000_000; }).p, "HTL-A-DLX")).toEqual([["2026-01-01", "2026-12-31", 5_000_000]]);
  });
  it("sửa đến ngày = đổi hạn khung giá đó, không thêm dòng trùng; khung cũ còn trong file thì báo", () => {
    const e = cat({ ...D, prices: [price("1", "dlx", { cost: 950_000 }), price("2", "dlx", { cost: 1_200_000, dayType: "WEEKEND" })] });
    for (const origin of [true, false]) {
      const { x, p } = later(e, e, (r) => { Object.assign(r.ROOMS[0], { "đến ngày": "2027-12-31", thường: 900_000, ...(origin ? {} : { _goc: null }) }); });
      expect(x.issues).toEqual([]);
      expect(costs(p, "HTL-A-DLX")!.sort()).toEqual([["2026-01-01", "2027-12-31", 1_200_000], ["2026-01-01", "2027-12-31", 900_000]]);
      expect(p.tabs.ROOMS!.changes[0].fields!.find((f) => f.to === "900.000")).toMatchObject({ from: "950.000 (01/01/2026 – 31/12/2026)" });
    }
    expect(later(e, e, (r) => { r.ROOMS.push({ ...r.ROOMS[0], "đến ngày": "2027-12-31", thường: 900_000 }); }).x.issues).toEqual([expect.objectContaining({ level: "error", row: 3, message: expect.stringMatching(/cùng ngày bắt đầu/) })]);
    // Dòng chép sang năm sau: thêm khung mới, giữ khung cũ
    expect(costs(later(e, e, (r) => { r.ROOMS.push({ ...r.ROOMS[0], "từ ngày": "2027-01-01", "đến ngày": "2027-12-31" }); }).p, "HTL-A-DLX")).toHaveLength(4);
  });
  it("bảng chênh lệch: giá cũ → giá mới đúng dòng, đếm theo dòng sheet, cảnh báo gõ thừa số 0", () => {
    const e = cat({ ...D, prices: [price("1", "dlx", { cost: 1_350_000 }), price("2", "dlx", { season: "PEAK", validFrom: "2026-12-20", cost: 1_800_000 })] });
    const { p } = later(e, e, (r) => { r.ROOMS[0]["thường"] = 13_500_000; });
    expect(p.tabs.RATES).toBeUndefined();
    expect(p.tabs.ROOMS).toMatchObject({ create: 0, update: 1, changes: [{ row: 2, kind: "update", fields: [{ field: "Thường 01/01/2026 – 31/12/2026", from: "1.350.000", to: "13.500.000" }] }] });
    expect(p.issues).toContainEqual(expect.objectContaining({ level: "warning", tab: "ROOMS", row: 2, message: expect.stringMatching(/\+900%/) }));
    expect(p.ops.rates[0].changes).toEqual([{ label: "Thường 01/01/2026 – 31/12/2026", from: "1.350.000", to: "13.500.000" }]);
    expect(later(e, e, (r) => { r.ROOMS[0]["thường"] = 950; }).x.issues).toEqual([expect.objectContaining({ level: "error", message: expect.stringMatching(/950\.000/) })]);
  });
  it("giá USD, giá theo số khách: ghi rõ ở cột ghi chú, không nhận giá VND chồng lên giá USD", () => {
    const e = cat({ ...D, prices: [price("1", "dlx", { cost: 95, currency: "USD" }), price("2", "a", { cost: 850_000 }), price("3", "a", { cost: 990_000, minPax: 1, maxPax: 2 })] });
    const r = exportSimpleRows(e, RC, TODAY);
    expect([r.ROOMS[0]["ghi chú"], r.SERVICES[0]["ghi chú"]]).toEqual([expect.stringMatching(/USD 95/), expect.stringMatching(/1–2 khách 990\.000/)]);
    expect(later(e, e, (x) => { x.ROOMS[0]["thường"] = 2_200_000; }).x.issues).toEqual([expect.objectContaining({ level: "error", message: expect.stringMatching(/USD/) })]);
    expect(later(e, e, (x) => { x.SERVICES[0]["giá vốn"] = 860_000; }).x.issues).toEqual([expect.objectContaining({ level: "warning" })]);
  });
  it("giá từ ngày muộn hơn = giá mới từ ngày đó, giá cũ giữ nguyên", () => {
    const e = cat({ ...D, prices: [price("1", "a", { validTo: "2027-12-31", cost: 250_000 })] });
    const { x, p } = later(e, e, (r) => { Object.assign(r.SERVICES[0], { "giá vốn": 280_000, "giá từ ngày": "2027-07-01" }); });
    expect(x.issues).toEqual([]);
    expect(costs(p, "TKT-A")).toEqual([["2026-01-01", "2027-12-31", 250_000], ["2027-07-01", "2027-12-31", 280_000]]);
    expect(later(e, e, (r) => { Object.assign(r.SERVICES[0], { "giá vốn": 280_000, "giá từ ngày": "2025-07-01" }); }).x.issues[0].level).toBe("error");
  });
  it("phòng / dịch vụ đang ngưng mà file ghi tới → dùng lại, thấy trong bảng chênh lệch", () => {
    const e = cat({ products: [room("dlx", "Deluxe", { active: false }), svc("a", "Vé A", { active: false })], prices: [price("1", "a")] });
    const x = expandSimple(simple({ ROOMS: [{ ncc: "Khách sạn A", "loại phòng": "Deluxe", thường: 900_000, "từ ngày": "2026-01-01", "đến ngày": "2026-12-31" }], SERVICES: [{ loại: "Vé thắng cảnh", tên: "Vé A", "giá vốn": 120_000 }] }), {}, e, RC, TODAY);
    const p = planTemplateImport(x.book, e, TODAY);
    expect(errs({ issues: [...x.issues, ...p.issues] })).toEqual([]);
    expect(p.ops.products.map((o) => [o.id, o.values.active])).toEqual([["dlx", true], ["a", true]]);
    expect(p.tabs.ROOMS!.changes[0].fields!.map((f) => f.field)).toContain("active");
  });
  it("khung giá lúc xuất đã đổi ngày trong app → báo xuất lại, không tạo khung thiếu ô", () => {
    const was = cat({ ...D, prices: [price("1", "dlx", { cost: 950_000 })] }), now = cat({ ...D, prices: [price("1", "dlx", { cost: 950_000, validFrom: "2026-02-01" })] });
    const { x } = later(was, now, (r) => { r.ROOMS[0]["cao điểm"] = 1_200_000; });
    expect([x.issues.map((i) => i.message), x.book.RATES]).toEqual([[expect.stringMatching(/không còn trong app/)], undefined]);
  });
  it("phòng giá 0: file vừa xuất nhập lại được", () => {
    const e = cat({ ...D, prices: [price("1", "dlx", { cost: 0 })] });
    expect(later(e, e, (r) => { r.ROOMS[0]["cao điểm"] = 500_000; }).x.issues).toEqual([]);
  });
  it("sheet Xe: ghi giá trọn 1 loại xe cho tuyến đang theo km → các loại xe khác giữ giá đang tính", () => {
    const vs = [7, 16, 45].map((n) => ({ id: `v${n}`, name: `${n} chỗ`, seats: n, active: true, autoPick: true })) as unknown as typeof RC.vehicles;
    const rc = { routes: [{ id: "r1", code: "HN-NB", name: "Hà Nội – Ninh Bình", aliases: [], active: true, region: "NORTH", km: 220 }] as unknown as TransportRoute[], vehicles: vs, prices: [], rates: [["v7", 8_000], ["v16", 10_000], ["v45", 19_000]].map(([vehicleTypeId, perKm]) => ({ region: "NORTH", vehicleTypeId, perKm })) } as unknown as Parameters<typeof expandSimple>[3];
    const x = again(cat(), (r) => { r.ROUTES[0]["giá trọn 16 chỗ"] = 2_300_000; }, rc);
    expect(x.routes[0].prices).toEqual([{ vehicleTypeId: "v16", price: 2_300_000 }, { vehicleTypeId: "v7", price: 1_760_000 }, { vehicleTypeId: "v45", price: 4_180_000 }]);
    expect(x.routeTab!.changes[0].fields).toContainEqual({ field: "cách tính", from: "theo km", to: expect.stringMatching(/7 chỗ 1\.760\.000/) });
  });
});

describe("danh mục theo mã", () => {
  it("ghi chú nhiều dòng CRLF, khoảng trắng thừa trong DB: xuất → nhập không đổi", () => {
    const s = { ...HOTEL, note: "a\r\nb ", region: undefined, cityId: "c1" } as Supplier;
    const e = cat({ suppliers: [s], cities: [{ id: "c1", code: "HANOI", nameEn: "Hanoi", nameVi: "Hà Nội", region: "NORTH", aliases: [], sort: 1, active: true }], contacts: [{ id: "k", supplierId: "s1", name: "Demo ", role: "SALES", note: "x\r\ny", isPrimary: false }] });
    const p = planTemplateImport({
      SUPPLIERS: sheet([{ code: "HTL-A", name: s.name, types: "HOTEL", note: "a\nb", city_code: "HANOI", region: "" }]),
      CONTACTS: sheet([{ supplier_code: "HTL-A", name: "Demo", role: "SALES", note: "x\ny", is_primary: "FALSE" }]),
    }, e, TODAY);
    expect([p.ops.suppliers, p.ops.contacts]).toEqual([[], []]);
  });
  it("NCC mới trùng tên NCC khác → lỗi ở chạy thử", () => {
    expect(errs(planTemplateImport({ SUPPLIERS: sheet([{ code: "HTL-B", name: "khách sạn a", types: "HOTEL" }]) }, cat(), TODAY))).toEqual([expect.stringMatching(/HTL-A/)]);
  });
  it("giá xe do định mức sinh: file cũ (RATES) không ghi đè", () => {
    const e = cat({ products: [svc("a", "Xe", { category: "TRANSPORT", unit: "VEHICLE_TRIP", transportRouteId: "r1" })], prices: [price("1", "a")] });
    const f = (cost: string) => planTemplateImport({ RATES: sheet([{ product_code: "TKT-A", valid_from: "2026-01-01", valid_to: "2026-12-31", cost }]) }, e, TODAY);
    expect(errs(f("100000"))).toEqual([]);
    expect(errs(f("90000"))).toEqual([expect.stringMatching(/định mức/)]);
  });
});
