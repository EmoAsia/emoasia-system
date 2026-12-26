import { describe, expect, it, vi } from "vitest";
import type { Booking, Lead, OpsService, Payment } from "@/lib/domain/types";
import { buildImportPlan } from "@/lib/import/plan";
import {
  TRIP_COLUMNS, TRIP_TABS, exportTripRows, legacyToTripRows, planTripImport, rowsToBook, tripPlanHasErrors, type TripBook, type TripExisting, type TripTab,
} from "@/lib/import/trip-template";
import type { TemplateRow } from "@/lib/import/catalog-template";

// Dữ liệu GIẢ
const TODAY = "2026-12-11";

function existing(over: Partial<TripExisting> = {}): TripExisting {
  return {
    users: [
      { id: "u2", name: "Sales Hai", email: "s2@example.com", salesCode: "sales_2", active: true },
      { id: "u5", name: "Sales Năm", email: "s5@example.com", salesCode: "sales_5", active: true },
      { id: "op", name: "Điều hành", email: "ops@example.com", active: true },
    ],
    customers: [{ id: "c1", name: "Alice Walker", phone: "+63 917 000 1111", phoneKey: "9170001111".slice(-9), email: "alice@example.com" }],
    requests: [],
    followUps: [],
    bookings: [],
    payments: [],
    services: [],
    suppliers: [{ id: "s1", code: "HTL-HANOI-A", name: "Khách sạn A" }],
    accounts: [{ id: "a1", name: "VCB công ty", active: true }],
    documents: [],
    notes: [],
    usdRate: 25_000,
    requestSources: ["Website"],
    paymentMethods: ["Chuyển khoản"],
    ...over,
  };
}

/** Bảng → tab (dòng 1 = tiêu đề) */
function sheet(rows: Record<string, string>[], headers?: string[]) {
  const hs = headers ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { headers: hs, rows: rows.map((r, i) => ({ __row: String(i + 2), ...r }) as TemplateRow) };
}

const REQ: Lead = {
  id: "r1", code: "NA0127-S2-ALICE-5D-2P", salesId: "u2", customerId: "c1", customerName: "Alice Walker", phone: "+63 917 000 1111", email: "alice@example.com",
  receivedAt: "2026-11-20", status: "CONTACTED", pax: 2, days: 5,
};
const BK: Booking = {
  id: "b1", bookingNo: "EA26-0007", code: "101226-S5-BOB-6D-4P", salesId: "u5", customerName: "Bob Stone", adults: 4, children: 0, closedAt: "2026-11-05", startDate: "2026-12-10", endDate: "2026-12-15",
  status: "ACTIVE", landTourVN: 30_000_000, landTourIntl: 0, airfare: 10_000_000, opsStatus: "IN_PROGRESS", sentToOpsAt: "2026-11-05",
};

describe("mẫu request / booking: tạo mới", () => {
  const book: TripBook = {
    REQUESTS: sheet([
      { code: "NA0127-S2-ALICE-5D-2P", received_at: "2026-11-20", sales_code: "SALES_2", customer_name: "Alice W.", phone: "0917000111 1", email: "ALICE@example.com", nationality: "Philippines", status: "", internal_note: "Khách VIP" },
      { code: "NA0326-S7-CARA-4D-3P", received_at: "05/02/2026", sales_code: "sales_7", customer_name: "Cara Lee", status: "won" },
    ]),
    FOLLOW_UPS: sheet([
      { request_code: "na0127-s2-alice-5d-2p", date: "2026-11-22", feedback: "Chờ vé", by_code: "s2@example.com" },
      { request_code: "NA0127-S2-ALICE-5D-2P", date: "2026-11-22", feedback: "Chờ vé", by_code: "" },
    ]),
    BOOKINGS: sheet([
      { code: "NA0326-S7-CARA", request_code: "NA0326-S7-CARA-4D-3P", sales_code: "sales_7", customer_name: "Cara Lee", adults: "3", closed_at: "2026-11-01", start_date: "2026-12-20", end_date: "2026-12-24", status: "", ops_status: "COMPLETED", land_tour_vn: "12.000.000", commission_profit: "4000000", commission_main: "320000", commission_support: "" },
    ]),
    PAYMENTS: sheet([
      { booking_code: "NA0326-S7-CARA", date: "2026-11-02", amount: "3000000", currency: "", kind: "DEPOSIT", account: "vcb công ty" },
      { booking_code: "NA0326-S7-CARA", date: "2026-11-30", amount: "100", currency: "USD", kind: "BALANCE" },
    ]),
    COSTS: sheet([
      { booking_code: "NA0326-S7-CARA", description: "Khách sạn", supplier_code: "htl-hanoi-a", unit_price: "2000000", quantity: "2", category: "HOTEL" },
    ]),
  };
  const p = planTripImport(book, existing(), TODAY);

  it("không lỗi, đếm đúng", () => {
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(p.tabs.REQUESTS).toMatchObject({ create: 2, update: 0 });
    expect(p.tabs.FOLLOW_UPS).toMatchObject({ create: 2 });
    expect(p.tabs.BOOKINGS).toMatchObject({ create: 1 });
    expect(p.tabs.PAYMENTS).toMatchObject({ create: 2 });
    expect(p.tabs.COSTS).toMatchObject({ create: 1 });
  });
  it("ghép khách theo SĐT / email, mã sales không phân biệt hoa thường; mã lạ → tài khoản tạm", () => {
    const alice = p.ops.requests.find((r) => r.code.startsWith("NA0127"))!;
    expect(alice.customer).toEqual({ id: "c1" });
    expect(alice.values.salesId).toBe("u2");
    expect(alice.values.status).toBe("NEW");
    expect(alice.note).toBe("Khách VIP");
    expect(p.ops.customerPatches).toEqual([{ id: "c1", values: { nationality: "Philippines" } }]);
    const cara = p.ops.requests.find((r) => r.code.startsWith("NA0326"))!;
    expect(cara.customer?.key).toBeDefined();
    expect(cara.values).toMatchObject({ salesId: { $user: "sales_7" }, receivedAt: "2026-02-05", status: "WON" });
    expect(p.placeholders).toEqual(["sales_7"]);
  });
  it("booking: gắn request, mặc định, ngày điều hành, chốt hoa hồng", () => {
    const b = p.ops.bookings[0];
    expect(b.linkRequestKey).toBe("c:NA0326-S7-CARA-4D-3P");
    expect(b.values).toMatchObject({ status: "ACTIVE", children: 0, landTourVN: 12_000_000, opsStatus: "COMPLETED", sentToOpsAt: "2026-11-01", opsCompletedAt: "2026-12-24" });
    expect(b.values.commissionSnapshot).toMatchObject({ profit: 4_000_000, mainAmount: 320_000, mainRate: 0.08, supportAmount: 0, finalizedAt: "2026-12-24" });
  });
  it("tiền: VND + quỹ, USD theo tỷ giá mặc định (cảnh báo)", () => {
    expect(p.ops.payments[0].values).toMatchObject({ kind: "CUSTOMER_IN", payKind: "DEPOSIT", amount: 3_000_000, currency: "VND", accountId: "a1" });
    expect(p.ops.payments[1].values).toMatchObject({ amount: 2_500_000, currency: "USD", originalAmount: 100, fxRate: 25_000 });
    expect(p.issues.some((i) => i.tab === "PAYMENTS" && /tỷ giá/.test(i.message))).toBe(true);
  });
  it("chi phí: NCC theo mã", () => {
    expect(p.ops.costs[0].values).toMatchObject({ description: "Khách sạn", category: "HOTEL", unitPrice: 2_000_000, quantity: 2, status: "BOOKED", supplierId: "s1", supplierName: "Khách sạn A" });
  });
});

describe("mẫu request / booking: sửa theo code", () => {
  const ex = existing({
    requests: [REQ],
    bookings: [BK],
    followUps: [{ id: "f1", requestId: "r1", date: "2026-11-22", feedback: "Chờ vé" }],
    payments: [{ id: "p1", bookingId: "b1", date: "2026-11-06", amount: 9_000_000, currency: "VND", kind: "DEPOSIT" } as Payment],
    services: [
      { id: "aaaaaaaa-1", bookingId: "b1", category: "HOTEL", description: "Hotel", unitPrice: 1_000_000, quantity: 2, status: "BOOKED" } as OpsService,
      { id: "bbbbbbbb-2", bookingId: "b1", category: "HOTEL", description: "Hotel", unitPrice: 1_500_000, quantity: 1, status: "BOOKED" } as OpsService,
      { id: "cccccccc-3", bookingId: "b1", category: "TRANSPORT", description: "Xe 16 chỗ", unitPrice: 3_000_000, quantity: 1, status: "BOOKED" } as OpsService,
    ],
  });

  it("chỉ ghi trường đổi; cột bắt buộc để trống = giữ; cột không có = giữ", () => {
    const p = planTripImport({
      REQUESTS: sheet([{ code: "na0127-s2-alice-5d-2p", received_at: "", customer_name: "Alice Walker", pax: "3", status: "", sales_code: "sales_2" }]),
    }, ex, TODAY);
    expect(tripPlanHasErrors(p)).toBe(false);
    expect(p.tabs.REQUESTS).toMatchObject({ update: 1 });
    expect(p.ops.requests[0]).toMatchObject({ id: "r1", values: { pax: 3 } });
    expect(p.tabs.REQUESTS!.changes[0].fields).toEqual([{ field: "pax", from: "2", to: "3" }]);
  });
  it("ô trống ở cột không bắt buộc = xoá", () => {
    const p = planTripImport({ REQUESTS: sheet([{ code: REQ.code!, days: "" }]) }, ex, TODAY);
    expect(p.ops.requests[0].values).toEqual({ days: null });
  });
  it("follow-up / tiền đã có giữ nguyên, chỉ thêm phần dư", () => {
    const p = planTripImport({
      FOLLOW_UPS: sheet([{ request_code: REQ.code!, date: "22/11/2026", feedback: "chờ vé " }, { request_code: REQ.code!, date: "2026-11-25", feedback: "Đã gửi giá" }]),
      PAYMENTS: sheet([
        { booking_code: BK.code, date: "2026-11-06", amount: "9000000", kind: "BALANCE" },
        { booking_code: BK.code, date: "2026-11-06", amount: "9000000", kind: "DEPOSIT" },
      ]),
    }, ex, TODAY);
    expect(p.tabs.FOLLOW_UPS).toMatchObject({ create: 1, unchanged: 1 });
    expect(p.tabs.PAYMENTS).toMatchObject({ create: 1, unchanged: 1 });
  });
  it("chi phí: trùng mô tả cần line_id; line_id ghép đúng dòng", () => {
    const p = planTripImport({
      COSTS: sheet([
        { booking_code: BK.code, line_id: "", description: "Hotel", unit_price: "1000000" },
        { booking_code: BK.code, line_id: "BBBBBBBB", description: "Hotel", unit_price: "1600000" },
        { booking_code: BK.code, line_id: "", description: "Xe 16 chỗ", unit_price: "3000000" },
      ]),
    }, ex, TODAY);
    expect(p.issues.filter((i) => i.level === "error").map((i) => i.row)).toEqual([2]);
    expect(p.ops.costs).toEqual([{ bookingKey: "b:b1", id: "bbbbbbbb-2", values: { unitPrice: 1_600_000 } }]);
    expect(p.tabs.COSTS).toMatchObject({ update: 1, unchanged: 1 });
  });
  it("lỗi: request đã gắn booking khác, booking huỷ được cảnh báo, ngày ngược, trùng code trong file", () => {
    const ex2 = existing({ requests: [{ ...REQ, bookingId: "bX" }], bookings: [BK] });
    const p = planTripImport({
      BOOKINGS: sheet([
        { code: BK.code, request_code: REQ.code!, status: "CANCELLED" },
        { code: "NEW-1", sales_code: "sales_2", customer_name: "X", adults: "2", closed_at: "2026-11-01", start_date: "2026-12-05", end_date: "2026-12-01" },
        { code: "new-1", sales_code: "sales_2", customer_name: "X", adults: "2", closed_at: "2026-11-01", start_date: "2026-12-05", end_date: "2026-12-06" },
      ]),
    }, ex2, TODAY);
    const msgs = p.issues.map((i) => `${i.level}:${i.row}:${i.message}`);
    expect(msgs.some((m) => m.startsWith("error:2:") && /đã gắn booking khác/.test(m))).toBe(true);
    expect(msgs.some((m) => m.startsWith("error:3:") && /trước start_date/.test(m))).toBe(true);
    expect(msgs.some((m) => m.startsWith("error:4:") && /Trùng code/.test(m))).toBe(true);
    const p2 = planTripImport({ BOOKINGS: sheet([{ code: BK.code, status: "CANCELLED" }]) }, existing({ bookings: [BK] }), TODAY);
    // Huỷ trong app còn xử lý NCC, đề nghị thanh toán, phí huỷ → import không đổi trạng thái booking có sẵn
    expect(p2.issues.some((i) => i.level === "warning" && /huỷ \/ khôi phục booking trong app/.test(i.message))).toBe(true);
    expect(p2.ops.bookings.flatMap((b) => Object.keys(b.values))).toEqual([]);
  });
  it("thiếu cột bắt buộc → lỗi cả tab; giá trị lạ → lỗi dòng", () => {
    const p = planTripImport({
      PAYMENTS: sheet([{ booking_code: BK.code, date: "2026-11-06" }], ["booking_code", "date"]),
      BOOKINGS: sheet([{ code: BK.code, status: "DONEE", ops_code: "nobody" }]),
    }, existing({ bookings: [BK] }), TODAY);
    expect(p.issues.some((i) => i.tab === "PAYMENTS" && /Thiếu cột bắt buộc: amount, kind/.test(i.message))).toBe(true);
    expect(p.tabs.PAYMENTS).toBeUndefined();
    expect(p.issues.filter((i) => i.tab === "BOOKINGS").map((i) => i.message)).toEqual([expect.stringMatching(/không có tài khoản "nobody"/), expect.stringMatching(/status "DONEE"/)]);
  });
});

describe("xuất → nhập lại không đổi gì", () => {
  it("vòng xuất / nhập", () => {
    const ex = existing({
      requests: [{ ...REQ, bookingId: "b1", status: "WON" }],
      bookings: [{ ...BK, requestId: "r1", supportSalesId: "u2", opsOwnerId: "op", cutOffDate: "2026-12-01", commissionSnapshot: { finalizedAt: "2026-12-15", profit: 12_000_000, mainRate: 0.05, mainAmount: 600_000, supportRate: 0.03, supportAmount: 360_000 } }],
      followUps: [{ id: "f1", requestId: "r1", date: "2026-11-22", feedback: "Chờ vé", byId: "u2", channel: "CALL", noReply: false }],
      payments: [
        { id: "p1", bookingId: "b1", date: "2026-11-06", amount: 9_000_000, currency: "VND", kind: "DEPOSIT", accountId: "a1", method: "Wise" },
        { id: "p2", bookingId: "b1", date: "2026-12-01", amount: 2_550_000, currency: "USD", originalAmount: 100, fxRate: 25_500, kind: "BALANCE" },
      ],
      services: [{ id: "aaaaaaaa-1", bookingId: "b1", category: "HOTEL", description: "Hotel", supplierId: "s1", date: "2026-12-10", unitPrice: 1_000_000, quantity: 2, status: "BOOKED" }],
      documents: [{ id: "d1", bookingId: "b1", kind: "PROGRAM", url: "https://example.com/p", createdAt: "2026-11-05" }],
    });
    const rows = exportTripRows(ex);
    expect(TRIP_TABS.map((t) => rows[t].length)).toEqual([1, 1, 1, 2, 1]);
    const p = planTripImport(rowsToBook(rows), ex, TODAY);
    expect(p.issues).toEqual([]);
    for (const t of TRIP_TABS) expect(p.tabs[t], t).toMatchObject({ create: 0, update: 0 });
  });
});

describe("chuyển từ sheet cũ", () => {
  const REQUESTS = `Code Tour,Sales,Name,Email,Phone,Ref Packages,Travel Date,Loại khách,Ngày nhận request,No of pax,Days,Star,Notes của khách,Notes của Lead,Nguồn Request,Converted
101226-S5-BOB-6D-4P,sales_5,Bob Stone,,+63 917 000 2222,6D5N,10/12/2026,,01/11/2026,4,6,,Sapa,Khách quen,Website,TRUE
,sales_2,No Code,,,,,,02/11/2026,2,3,,,,Email,FALSE
`;
  const BOOKINGS = `Sales Hỗ Trợ,Code,Tên khách,Phone,Email,Số lượng khách,Ngày chốt booking,Thời gian đến,Thời gian đi,Quốc tịch,Status,Link Chương trình,Land tour VN,Land tour Nước ngoài,Vé máy bay,Tổng giá bán,Deposit Amount,Deposit Date,Deposit By,Note,Sales,Chi phí chuẩn,Lợi nhuận,Hoa hồng sales chính,Hoa hồng sales hỗ trợ
,101226-S5-BOB-6D-4P,Bob Stone,+63 917 000 2222,,4,05/11/2026,10/12/2026,15/12/2026,Philippines,Booked,https://docs.google.com/document/d/x,"30.000.000",,"10.000.000","40.000.000","9.000.000",06/11/2026,Wise,,sales_5,"28.000.000,00","12.000.000",,
sales_2,201026-S5-EVE-5D-2P,Eve Hayes,,,2,01/09/2026,20/10/2026,24/10/2026,Australia,Done,,,,,"20.000.000","6.000.000",02/09/2026,9pay,,sales_5,"15.000.000,00","5.000.000","250.000,00","150.000,00"
,201026-S5-EVE-5D-2P,Eve Hayes,,,2,01/09/2026,20/10/2026,24/10/2026,Australia,Cancel,,,,,"20.000.000",,,,,sales_5,,,,
`;
  const legacy = buildImportPlan({ requests: REQUESTS, bookings: BOOKINGS }, {
    from: "2026-01-01", today: TODAY,
    users: [{ id: "u5", name: "S5", salesCode: "sales_5", role: "SALES", rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 }, { id: "u2", name: "S2", salesCode: "sales_2", role: "SALES", rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 }],
  });
  const { rows, warnings } = legacyToTripRows(legacy);

  it("đổi sang các tab mẫu, bỏ request không code, booking trùng code giữ dòng chưa huỷ", () => {
    expect(rows.REQUESTS.map((r) => r.code)).toEqual(["101226-S5-BOB-6D-4P"]);
    expect(rows.REQUESTS[0].internal_note).toBe("Notes của Lead (Sheet): Khách quen");
    expect(rows.BOOKINGS.map((b) => [b.code, b.status, b.request_code])).toEqual([["101226-S5-BOB-6D-4P", "ACTIVE", "101226-S5-BOB-6D-4P"], ["201026-S5-EVE-5D-2P", "ACTIVE", null]]);
    expect(rows.BOOKINGS[1]).toMatchObject({ commission_main: 250_000, commission_support: 150_000, land_tour_vn: 20_000_000 });
    expect(rows.PAYMENTS.map((x) => [x.booking_code, x.kind, x.amount])).toEqual([
      ["101226-S5-BOB-6D-4P", "DEPOSIT", 9_000_000], ["201026-S5-EVE-5D-2P", "DEPOSIT", 6_000_000], ["201026-S5-EVE-5D-2P", "BALANCE", 14_000_000],
    ]);
    expect(rows.COSTS.map((x) => x.unit_price)).toEqual([28_000_000, 15_000_000]);
    expect(warnings.some((w) => /không có code/.test(w))).toBe(true);
    expect(warnings.some((w) => /trùng code/.test(w))).toBe(true);
  });
  it("file chuyển đổi nhập được không lỗi", () => {
    const p = planTripImport(rowsToBook(rows), existing(), TODAY);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(TRIP_TABS.map((t) => p.tabs[t]?.create)).toEqual([1, 0, 2, 3, 2]);
    expect(p.ops.bookings.find((b) => b.code.startsWith("1012"))?.programUrl).toBe("https://docs.google.com/document/d/x");
  });
});

describe("file .xlsx", () => {
  it("mẫu: ghi rồi đọc lại đúng tab / cột; đọc thô sheet cũ", async () => {
    vi.mock("server-only", () => ({}));
    const { buildSpecXlsx, readRawXlsx, readSpecXlsx } = await import("@/lib/import/xlsx");
    const { TRIP_XLSX_COLUMNS, tripRefLists } = await import("@/lib/import/trip-template");
    const ex = existing({ requests: [REQ], bookings: [BK] });
    const buf = await buildSpecXlsx({ title: "t", intro: [], tabs: TRIP_TABS, columns: TRIP_XLSX_COLUMNS, lists: tripRefLists(ex) }, exportTripRows(ex));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const { book, ignored } = await readSpecXlsx(ab, { tabs: TRIP_TABS, columns: TRIP_XLSX_COLUMNS });
    expect(ignored).toEqual([]);
    expect(book.REQUESTS.rows[0]).toMatchObject({ code: REQ.code, received_at: "2026-11-20", pax: "2" });
    expect(book.BOOKINGS.rows[0]).toMatchObject({ start_date: "2026-12-10", land_tour_vn: "30000000" });
    const p = planTripImport(book as TripBook, ex, TODAY);
    expect(p.issues).toEqual([]);
    expect(p.tabs.BOOKINGS).toMatchObject({ create: 0, update: 0, unchanged: 1 });
    const raw = await readRawXlsx(ab);
    expect(raw.map((s) => s.name)).toEqual(["HUONG_DAN", "_REF", ...TRIP_TABS]);
    expect(raw.find((s) => s.name === "BOOKINGS")!.rows[0][0]).toBe("booking_no");
  });
});

describe("mẫu request / booking: sửa theo mã (booking_no / request_id)", () => {
  it("booking_no làm khoá: đổi code tour được (cảnh báo), tiền / chi phí tìm theo booking_no", () => {
    const ex = existing({ bookings: [BK], services: [{ id: "bbbbbbbb-1", bookingId: "b1", category: "HOTEL", description: "Khách sạn", unitPrice: 1_000_000, quantity: 1, status: "BOOKED" } as OpsService] });
    const p = planTripImport({
      BOOKINGS: sheet([{ booking_no: "ea26-7", code: "111226-S5-BOB-6D-4P" }]),
      PAYMENTS: sheet([{ booking_no: "EA26-0007", date: "2026-11-06", amount: "5000000", kind: "DEPOSIT" }]),
      COSTS: sheet([{ booking_no: "EA26-0007", line_id: "bbbbbbbb-1", description: "Khách sạn", unit_price: "1200000" }]),
    }, ex, TODAY);
    expect(tripPlanHasErrors(p)).toBe(false);
    expect(p.ops.bookings).toEqual([expect.objectContaining({ id: "b1", values: { code: "111226-S5-BOB-6D-4P" } })]);
    expect(p.issues.some((i) => i.level === "warning" && i.message.includes("Đổi code"))).toBe(true);
    expect(p.ops.payments[0].bookingKey).toBe("b:b1");
    expect(p.ops.costs).toEqual([{ bookingKey: "b:b1", id: "bbbbbbbb-1", values: { unitPrice: 1_200_000 } }]);
    expect(p.refs.bookings["b:b1"]).toBe("b1");
  });

  it("tiền theo code tour cũ vẫn tìm được booking đã đổi code trong cùng file", () => {
    const p = planTripImport({
      BOOKINGS: sheet([{ booking_no: "EA26-0007", code: "111226-S5-BOB-6D-4P" }]),
      PAYMENTS: sheet([{ booking_code: "111226-s5-bob-6d-4p", date: "2026-11-06", amount: "5000000", kind: "DEPOSIT" }]),
    }, existing({ bookings: [BK] }), TODAY);
    expect(tripPlanHasErrors(p)).toBe(false);
    expect(p.ops.payments[0].bookingKey).toBe("b:b1");
  });

  it("lỗi: booking_no không có, code trùng booking khác đang chạy", () => {
    const other: Booking = { ...BK, id: "b2", bookingNo: "EA26-0008", code: "121226-S5-ANN-3D-2P" };
    const p = planTripImport({
      BOOKINGS: sheet([
        { booking_no: "EA26-0999", code: "X" },
        { booking_no: "EA26-0007", code: "121226-s5-ann-3d-2p" },
      ]),
    }, existing({ bookings: [BK, other] }), TODAY);
    expect(p.issues.filter((i) => i.level === "error").map((i) => i.row)).toEqual([2, 3]);
  });

  it("request_id làm khoá: đổi code request; follow-up / booking gắn theo request_id", () => {
    const p = planTripImport({
      REQUESTS: sheet([{ request_id: "r1", code: "NA0227-S2-ALICE-5D-2P" }]),
      FOLLOW_UPS: sheet([{ request_id: "r1", date: "2026-11-25", feedback: "Đã gọi" }]),
      BOOKINGS: sheet([{ code: "200227-S2-ALICE-5D-2P", request_id: "r1", sales_code: "sales_2", customer_name: "Alice", adults: "2", closed_at: "2026-12-01", start_date: "2027-02-20", end_date: "2027-02-24" }]),
    }, existing({ requests: [REQ] }), TODAY);
    expect(tripPlanHasErrors(p)).toBe(false);
    expect(p.ops.requests).toEqual([expect.objectContaining({ id: "r1", values: { code: "NA0227-S2-ALICE-5D-2P" } })]);
    expect(p.ops.followUps[0].requestKey).toBe("r:r1");
    expect(p.ops.bookings[0].linkRequestKey).toBe("r:r1");
    expect(p.refs.requests["r:r1"]).toBe("r1");
  });

  it("xuất có booking_no / request_id; request không code vẫn xuất được và nhập lại không đổi", () => {
    const noCode: Lead = { ...REQ, id: "r2", code: undefined, customerName: "Dan" };
    const ex = existing({ requests: [REQ, noCode], bookings: [{ ...BK, requestId: "r1" }] });
    const rows = exportTripRows(ex);
    expect(rows.REQUESTS.map((r) => r.request_id)).toEqual(["r1", "r2"]);
    expect(rows.BOOKINGS[0]).toMatchObject({ booking_no: "EA26-0007", request_id: "r1" });
    const p = planTripImport(rowsToBook(rows), ex, TODAY);
    expect(p.issues).toEqual([]);
    expect(p.tabs.REQUESTS).toMatchObject({ create: 0, update: 0, unchanged: 2 });
  });
});

describe("mẫu booking: tiền tệ giá bán (db/0150)", () => {
  it("xuất booking USD kèm currency + fx_rate (số theo USD)", () => {
    const rows = exportTripRows(existing({ bookings: [{ ...BK, currency: "USD", fxRate: 25_400, landTourVN: 1_200, airfare: 400 }] }));
    expect(rows.BOOKINGS[0]).toMatchObject({ currency: "USD", fx_rate: 25_400, land_tour_vn: 1_200, airfare: 400 });
  });
  it("tạo booking USD không có fx_rate → tỷ giá Thông số + cảnh báo; VND → tỷ giá 1", () => {
    const base = { sales_code: "sales_5", customer_name: "Dan", adults: "2", closed_at: "2026-11-01", start_date: "2027-01-10", end_date: "2027-01-12", land_tour_vn: "900" };
    const p = planTripImport({ BOOKINGS: sheet([{ ...base, code: "USD-DAN-1", currency: "USD" }, { ...base, code: "VND-DAN-2", currency: "" }]) }, existing(), TODAY);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(p.ops.bookings[0].values).toMatchObject({ currency: "USD", fxRate: 25_000, landTourVN: 900 });
    expect(p.ops.bookings[1].values).toMatchObject({ currency: "VND", fxRate: 1 });
    expect(p.issues.some((i) => i.level === "warning" && /fx_rate/.test(i.message))).toBe(true);
  });
  it("sửa booking USD sang VND → tỷ giá về 1", () => {
    const prev = { ...BK, currency: "USD" as const, fxRate: 25_400, landTourVN: 1_200, airfare: 400 };
    const p = planTripImport({ BOOKINGS: sheet([{ booking_no: "EA26-0007", code: "", currency: "VND", land_tour_vn: "30000000", airfare: "10000000" }]) }, existing({ bookings: [prev] }), TODAY);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(p.ops.bookings[0].values).toMatchObject({ currency: "VND", fxRate: 1, landTourVN: 30_000_000 });
  });
});
