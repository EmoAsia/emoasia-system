import { describe, expect, it } from "vitest";
import { codeKey, parseCsv, parseDate, parseIntLoose, parseMoney, readTable } from "@/lib/import/parse";
import { buildImportPlan, reconcileDiff, type ImportUser } from "@/lib/import/plan";

// Dữ liệu GIẢ, cùng cấu trúc cột với các sheet đang dùng
const REQUESTS = `Today's requests:,3
Code Tour,Sales,Name,Email,Phone,Ref Packages,Travel Date,Loại khách,Ngày nhận request,No of pax,Days,Star,Notes của khách,Notes của Lead,__SYSTEM_END__,Nguồn Request,Ad-id,Converted
NA0127-S2-ALICE-5D-2P,sales_2,Alice Walker,alice@example.com,+63 917 000 1111,5D4N,jan,,20/11/2026,2,5,,"Hanoi, Halong",,,FB Ads,,FALSE
101226-S5-BOB-6D-4P,sales_5,Bob Stone,,+63 917 000 2222,6D5N,10/12/2026,,01/11/2026,4,6,,Sapa,,,Website,,TRUE
NA0326-S2-CARA-4D-3P,sales_2,Cara Lee,,,4D3N,march,,05/02/2026,3-4,4,,Hanoi,,,Email,,FALSE
NA0127-S9-OLD-4D-2P,sales_9,Old Lead,,,4D3N,dec,,05/05/2025,2,4,,Hanoi,,,Email,,FALSE
NA0127-S2-DAN-5D-2P,sales_2,Dan Brooks,,+63 917 000 3333,5D4N,,,25/11/2026,2,5,,,,,Fanpage,,FALSE
,sales_2,,,,,,,,,,,,,,,,
`;

const FOLLOWUPS = `
,Code ,Sales ,Name,Status,Travel month,Notes,Dates Follow up 1,Dates  Follow up 2
,NA0127-S2-ALICE-5D-2P,sales_2,Alice Walker,Follow up 2 ,jan,khách chờ vé máy bay,22/11/2026,26/11/2026
,NA0127-S2-DAN-5D-2P,sales_2,Dan Brooks,Booked with others,,,27/11/2026,
,NA9999-S2-GHOST-4D-2P,sales_2,Ghost,Follow up 1,,,27/11/2026,
`;

const BOOKINGS = `,,,,,2,,,,,,,"12.000.000",,,"14.000.000"
Sales Hỗ Trợ,Code,Tên khách,Phone,Email,Số lượng khách,Ngày chốt booking,Thời gian đến,Thời gian đi,Quốc tịch,Status,Link Chương trình,Land tour VN,Land tour Nước ngoài,Vé máy bay,Tổng giá bán,Deposit Amount,Deposit Date,Deposit By,Remaining Balance,Bank Slip (Bank Account Company),Ngày phát sinh,Số tiền phát sinh,Note,Sales,Chi phí chuẩn,Lợi nhuận,Tỷ suất lợi nhuận (%),Hoa hồng sales chính,Hoa hồng sales hỗ trợ
,101226-S5-BOB-6D-4P,Bob Stone,+63 917 000 2222,,4,05/11/2026,10/12/2026,15/12/2026,Philippines,Booked,https://docs.google.com/document/d/x,"30.000.000",,"10.000.000","40.000.000","9.000.000",06/11/2026,Wise,,,,,,sales_5,"28.000.000,00","12.000.000","30,00","960.000,00",
sales_2,201026-S5-EVE-5D-2P,Eve Hayes,,,2,01/09/2026,20/10/2026,24/10/2026,Australia,Done,,,,,"20.000.000","6.000.000",02/09/2026,9pay,,,,,,sales_5,"15.000.000,00","5.000.000","25,00","250.000,00","150.000,00"
,201026-S5-EVE-5D-2P,Eve Hayes,,,2,01/09/2026,20/10/2026,24/10/2026,Australia,Done,,,,,"20.000.000",,,,,,,,,sales_5,,,,,
,150625-S2-OLDT-4D-2P,Old Tour,,,2,01/05/2025,15/06/2025,18/06/2025,India,Done,,"10.000.000",,,"10.000.000",,,,,,,,,sales_2,"8.000.000",,,,
,BAD-CODE,Fay Morgan,,,3,,abc,,India,Done,,,,,"5.000.000",,,,,,,,,sales_2,,,,,
`;

const OPS = `,Sales,CODE,COD (Cut of date),BKK status,Notes
FALSE,Sales 5 - Thư,101226-S5-BOB-6D-4P,01/12/2026,Booked,Không lấy VAT
`;

const users: ImportUser[] = [
  { id: "u2", name: "Thương", salesCode: "sales_2", role: "SALES", rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 },
  { id: "u5", name: "Thư", salesCode: "sales_5", role: "SALES", rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03 },
];

describe("đọc CSV & chuẩn hoá", () => {
  it("CSV có ngoặc kép, dấu phẩy, xuống dòng trong ô", () => {
    expect(parseCsv('a,"b, c","d ""x"""\n1,"2\n3",4')).toEqual([["a", "b, c", 'd "x"'], ["1", "2\n3", "4"]]);
  });
  it("tìm dòng tiêu đề bên dưới dòng tổng", () => {
    const t = readTable("tổng,1\nCode,Tên\nA,B\n,\n", ["Code"]);
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0].get("tên")).toBe("B");
    expect(t.rows[0].line).toBe(3);
  });
  it("số tiền kiểu VN / Mỹ", () => {
    expect(parseMoney("12.981.500.655")).toBe(12981500655);
    expect(parseMoney("4.830.000,00")).toBe(4830000);
    expect(parseMoney("10.170,00")).toBe(10170);
    expect(parseMoney("1,234,567")).toBe(1234567);
    expect(parseMoney("17,91")).toBe(17.91);
    expect(parseMoney("")).toBe(0);
    expect(parseMoney("457 USD/ Jul 31")).toBeNull();
  });
  it("ngày", () => {
    expect(parseDate("06/06/2026")).toBe("2026-06-06");
    expect(parseDate("6/6/26")).toBe("2026-06-06");
    expect(parseDate("46217")).toBe("2026-07-14");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("dec")).toBeNull();
    expect(parseIntLoose("20-25")).toBe(20);
    expect(codeKey(" 111126-s3 anna ")).toBe("111126-S3-ANNA");
  });
});

describe("kế hoạch import", () => {
  const plan = buildImportPlan({ requests: REQUESTS, followUps: FOLLOWUPS, bookings: BOOKINGS, opsList: OPS }, { from: "2026-01-01", today: "2026-12-01", users });
  const req = (name: string) => plan.requests.find((r) => r.customerName === name)!;
  const bkg = (code: string) => plan.bookings.find((b) => b.code === code)!;

  it("lọc theo phạm vi ngày", () => {
    expect(plan.requests.map((r) => r.customerName)).toEqual(["Alice Walker", "Bob Stone", "Cara Lee", "Dan Brooks"]);
    expect(plan.skipped.requests).toBe(1);
    expect(plan.bookings.some((b) => b.code.startsWith("150625"))).toBe(false);
  });

  it("trạng thái request", () => {
    expect(req("Alice Walker")).toMatchObject({ status: "FOLLOW_UP", travelDateText: "jan" });
    expect(req("Bob Stone")).toMatchObject({ status: "WON", travelStart: "2026-12-10", bookingKey: bkg("101226-S5-BOB-6D-4P").key });
    expect(req("Cara Lee")).toMatchObject({ status: "LOST", pax: 3 }); // > 90 ngày không hoạt động
    expect(req("Dan Brooks")).toMatchObject({ status: "LOST", lostReason: "Khách đặt bên khác" });
  });

  it("follow-up: ngày + ghi chú ở lần cuối", () => {
    const fus = plan.followUps.filter((f) => f.requestKey === req("Alice Walker").key);
    expect(fus).toEqual([
      { requestKey: req("Alice Walker").key, date: "2026-11-22", salesCode: "sales_2", feedback: "Follow up 1 (import)" },
      { requestKey: req("Alice Walker").key, date: "2026-11-26", salesCode: "sales_2", feedback: "khách chờ vé máy bay" },
    ]);
    expect(plan.issues.some((i) => i.sheet === "Follow up" && i.message.includes("Không tìm thấy request"))).toBe(true);
  });

  it("booking sắp đi: tiền, cọc, điều hành từ LIST OF BOOKINGS", () => {
    expect(bkg("101226-S5-BOB-6D-4P")).toMatchObject({
      status: "RECEIVED", landTourVN: 30_000_000, airfare: 10_000_000, cost: 28_000_000, opsStatus: "IN_PROGRESS",
      bkkStatus: "Booked", cutOffDate: "2026-12-01", otherNotes: "Không lấy VAT", commissionSnapshot: undefined,
      payments: [{ date: "2026-11-06", amount: 9_000_000, kind: "DEPOSIT", method: "Wise", note: "Import từ sheet" }],
    });
  });

  it("booking đã xong: giữ tổng giá bán, thu đủ, chốt hoa hồng theo sheet", () => {
    const b = bkg("201026-S5-EVE-5D-2P");
    expect(b).toMatchObject({ landTourVN: 20_000_000, supportSalesCode: "sales_2", opsStatus: "COMPLETED", opsCompletedAt: "2026-10-24" });
    expect(b.payments.map((p) => [p.kind, p.amount])).toEqual([["DEPOSIT", 6_000_000], ["BALANCE", 14_000_000]]);
    expect(b.commissionSnapshot).toMatchObject({ profit: 5_000_000, mainAmount: 250_000, supportAmount: 150_000 });
  });

  it("lỗi: trùng code, ngày hỏng", () => {
    expect(plan.issues.filter((i) => i.level === "error").map((i) => i.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("Trùng code"), expect.stringContaining("Ngày đến/đi không đọc được")]),
    );
    expect(plan.bookings).toHaveLength(2);
  });

  it("tài khoản: mã chưa gắn được báo", () => {
    expect(plan.salesCodes.find((s) => s.code === "sales_2")).toMatchObject({ userId: "u2" });
    expect(plan.issues.some((i) => i.sheet === "Tài khoản")).toBe(false);
    const p2 = buildImportPlan({ requests: REQUESTS }, { from: "2026-01-01", today: "2026-12-01", users: [] });
    expect(p2.issues.filter((i) => i.sheet === "Tài khoản").map((i) => i.code).sort()).toEqual(["sales_2", "sales_5"]);
  });

  it("khách hàng gộp theo SĐT", () => {
    expect(req("Bob Stone").customerKey).toBe("p:170002222");
  });

  it("đối chiếu khớp với sheet", () => {
    expect(plan.reconcile.length).toBeGreaterThan(0);
    for (const r of plan.reconcile) expect(reconcileDiff(r), JSON.stringify(r)).toBe(false);
  });
});

describe("import: dòng không phải request + ghép theo khách", () => {
  const head = "Code Tour,Sales,Name,Email,Phone,Ref Packages,Travel Date,Loại khách,Ngày nhận request,No of pax,Days";
  const reqs = `${head}\nNA1226-S2-GINA-4D-2P,sales_2,Ms. Gina Reed,,+63 917 555 0001,,dec,,2026-10-01,2,4\nNA1226-S2-X-4D-2P,sales_2,Revise Row,,,,,,revise,2,4\n,sales_2,Training,,,,,,TRAINING,,\n`;
  const bkgs = `Sales Hỗ Trợ,Code,Tên khách,Phone,Email,Số lượng khách,Ngày chốt booking,Thời gian đến,Thời gian đi,Status,Tổng giá bán,Sales,Chi phí chuẩn\n,101226-S2-GINA-4D-2P,Gina Reed,,,2,2026-10-20,2026-12-10,2026-12-13,Booked,20000000,sales_2,15000000\n`;
  const p = buildImportPlan({ requests: reqs, bookings: bkgs }, { from: "2026-01-01", today: "2026-12-01", users });
  it("bỏ qua revise / training, không báo lỗi", () => {
    expect(p.requests).toHaveLength(1);
    expect(p.issues.filter((i) => i.level === "error")).toHaveLength(0);
    expect(p.assumptions.some((a) => a.includes("revise"))).toBe(true);
  });
  it("code đổi sau khi chốt → ghép theo tên khách + cùng sales", () => {
    expect(p.requests[0]).toMatchObject({ status: "WON", bookingKey: p.bookings[0].key });
    expect(p.bookings[0].requestKey).toBe(p.requests[0].key);
  });
});
