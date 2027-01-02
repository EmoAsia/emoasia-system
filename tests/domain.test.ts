import { describe, expect, it } from "vitest";
import { buildTourCode, checkTourCode, bookingCodeError, codeTakenError, isUndatedCode, fullNameToken, isAutoTourCode, nameToken, parseTourCode, salesTag } from "@/lib/domain/code";
import { bookingCommission, periodsToRates, ratePeriodError, ratePeriods, ratesAt, visibleCommission, DEFAULT_KPI_TIERS, kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { bookingFinance, canCompleteOps, minMarginFor } from "@/lib/domain/finance";
import type { Booking, OpsService, Settings, User } from "@/lib/domain/types";

const settings: Settings = {
  usdRate: 25500, highMarginThreshold: 40, minMarginB2C: 17, minMarginGroup10: 15, minMarginGroup20: 12,
  requestSources: [], paymentMethods: [],
};

function user(id: string, p: Partial<User> = {}): User {
  return {
    id, email: `${id}@x`, name: id, role: "SALES", rateSolo: 0.08, ratePairMain: 0.05, ratePairSub: 0.03,
    kpiTarget: 120e6, loginMethods: ["google"], active: true, teams: [], ...p,
  } as User;
}

function booking(p: Partial<Booking>): Booking {
  return {
    id: "b1", bookingNo: "EA26-0001", code: "X", salesId: "s2", customerName: "A", adults: 2, children: 0, closedAt: "2026-07-14",
    startDate: "2026-11-14", endDate: "2026-11-21", status: "ACTIVE", landTourVN: 0, landTourIntl: 0, airfare: 0,
    opsStatus: "IN_PROGRESS", ...p,
  };
}

function svc(amount: number, p: Partial<OpsService> = {}): OpsService {
  return { id: `s${amount}`, bookingId: "b1", category: "OTHER", description: "x", status: "BOOKED", unitPrice: amount, quantity: 1, ...p };
}

describe("code tour", () => {
  it("bỏ danh xưng, dấu, lấy chữ đầu", () => {
    expect(nameToken("Ms. Alice Walker")).toBe("ALICE");
    expect(nameToken("Thảo Vy")).toBe("THAO");
    expect(nameToken("Mr.John Smith")).toBe("JOHN");
    expect(nameToken("Mr. Đức")).toBe("DUC");
  });
  it("sinh code đúng định dạng sheet", () => {
    expect(buildTourCode({ start: "2026-12-08", tag: "S5", name: "Ms. Alice Walker" })).toBe("081226S5ALICE");
    expect(buildTourCode({ month: "2027-02", tag: "S2", name: "Bella Stone" })).toBe("NA0227S2BELLA");
    expect(buildTourCode({ tag: "AN", name: "Mr. David" })).toBe("NAANDAVID");
    expect(["Mr.John Smith / Mr. Bob Lee", "Đào Thị Lan", "Ann-Marie O'Neil", "Mr."].map(fullNameToken)).toEqual(["JOHNSMITH", "DAOTHILAN", "ANNMARIEONEIL", "GUEST"]);
  });
  it("nhận code app sinh ở cả kiểu cũ và mới, tách được cả hai kiểu", () => {
    const i = { start: "2026-12-08", tag: "S5", name: "Ms. Alice Walker", days: 6, pax: 7 };
    expect(["081226S5ALICE", "081226-S5-ALICE-6D-7P", "081226S5ALICEWALKER", undefined].map((c) => isAutoTourCode(c, i))).toEqual([true, true, false, false]);
    expect(parseTourCode("081226-S5-ALICE-6D-7P")).toEqual({ tag: "S5", name: "ALICE", days: 6, pax: 7 });
    expect(parseTourCode("081226S5ALICEWALKER")).toEqual({ tag: "S5", name: "ALICEWALKER" });
    expect(parseTourCode("081226ANANNALEE", "Ms. Anna Lee")).toEqual({ tag: "AN", name: "ANNALEE" });
    expect(parseTourCode("081226ANANNA", "Ms. Anna Lee")).toEqual({ tag: "AN", name: "ANNA" });
    expect(parseTourCode("code cũ")).toBeUndefined();
  });
  it("trùng code request / booking khác thì báo, trừ chính chuyến đó và chuyến đã huỷ", () => {
    const d = {
      requests: [{ id: "r1", code: "081226S5ALICE", bookingId: "b1" }, { id: "r2", code: "NAS5BOB" }, { id: "r3", code: "090127S5CARA", bookingId: "b3" }],
      bookings: [{ id: "b1", code: "081226S5ALICE", status: "ACTIVE" }, { id: "b3", code: "090127S5CARA", status: "CANCELLED" }],
    };
    expect(codeTakenError(d, " nas5bob ")).toContain("request khác");
    expect(codeTakenError(d, "081226S5ALICE")).toContain("booking khác");
    expect(codeTakenError(d, "NAS5BOB", { requestId: "r2" })).toBeUndefined();
    expect(codeTakenError(d, "081226S5ALICE", { requestId: "r1", bookingId: "b1" })).toBeUndefined();
    expect([codeTakenError(d, "090127S5CARA"), codeTakenError(d, undefined), codeTakenError(d, "NAS5BOBLEE")]).toEqual([undefined, undefined, undefined]);
  });
  it("booking: code phải rõ ngày đến", () => {
    expect(["NAS7GRACE", "NA0427S7GRACE", "NA061027S7Grace", "NA0427-S7-GRACE-5D-2P", "na-s7-grace-0D-0P", "081226S5NANCY", "081226-S5-NANCY-6D-7P", undefined].map(isUndatedCode)).toEqual([true, true, true, true, true, false, false, false]);
    const d = { requests: [], bookings: [{ id: "b1", code: "081226S5ALICE", status: "ACTIVE" }] };
    expect(["NA0427S7GRACE", "081226S5ALICE", "081226S5BOB"].map((c) => bookingCodeError(d, c))).toEqual([expect.stringContaining("ngày đến"), expect.stringContaining("booking khác"), undefined]);
  });
  it("tag sales", () => {
    expect(salesTag({ salesCode: "sales_5" })).toBe("S5");
    expect(salesTag({ salesCode: "sales_ani" })).toBe("AN");
  });
  it("phát hiện code lệch như dữ liệu cũ", () => {
    expect(checkTourCode("081226-S5-ALICE-6D-7P", { start: "2026-12-08", days: 6, pax: 7 })).toEqual([]);
    expect(["081226S5ALICEWALKER", "NA0427S7GRACE", "NA061027S7Grace", "081226ANANNALEE"].flatMap((c) => checkTourCode(c, { start: c.startsWith("NA") ? undefined : "2026-12-08", days: 6, pax: 7 }))).toEqual([]);
    expect(checkTourCode("081226S5ALICEWALKER", { start: "2026-12-09" })).toEqual(["DATE_MISMATCH"]);
    expect(checkTourCode("240127-FELIX-S5-7D-2P")).toEqual(["FORMAT"]);
    expect(checkTourCode("111126-S3 ANNA-5D-5P")).toEqual(["FORMAT"]);
    expect(checkTourCode("061126-S2-CINDY-7D-5P", { start: "2026-11-04" })).toEqual(["DATE_MISMATCH"]);
    expect(checkTourCode("041126-AN-Mr.David-6D-2P")).toEqual([]);
  });
});

describe("tài chính & hoa hồng — đối chiếu số liệu sheet Manage Bookings", () => {
  const users = new Map([
    ["ani", user("ani", { rateSolo: 0.03, ratePairMain: 0, ratePairSub: 0 })],
    ["s2", user("s2")],
    ["s5", user("s5")],
  ]);

  it("Booking mẫu 1 (đối tác sales_ani, solo 3%): LN 339.000, 6,56%, hoa hồng = 10.170", () => {
    const b = booking({ salesId: "ani", landTourVN: 5_169_000, endDate: "2025-12-15", opsStatus: "COMPLETED" });
    const f = bookingFinance(b, [svc(4_830_000)], [], [], settings, "2026-11-30");
    expect(f.profit).toBe(339_000);
    expect(f.marginPct!.toFixed(2)).toBe("6.56");
    const c = bookingCommission(b, f, users);
    expect(c.main.amount).toBeCloseTo(10_170, 2);
    expect(c.state).toBe("FINAL");
    expect(c.month).toBe("2025-12");
  });

  it("bảng tỷ lệ: theo ngày tour kết thúc, không theo ngày chốt; khoảng không có dòng nào = 0", () => {
    const r = (solo: number, from?: string, to?: string) => ({ solo, main: 0.05, support: 0.03, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    const ps = [r(0.07, "2027-01-01"), r(0.08, undefined, "2026-07-31")]; // nghỉ 31/07, người mới từ 01/01
    const u: User = { ...users.get("s5")!, ...periodsToRates(ps) };
    const amount = (endDate: string) => {
      const b = booking({ salesId: "s5", landTourVN: 20_000_000, closedAt: "2026-05-01", endDate });
      return Math.round(bookingCommission(b, bookingFinance(b, [svc(10_000_000)], [], [], settings, "2026-11-30"), new Map([[u.id, u]])).main.amount);
    };
    expect(["2026-07-31", "2026-08-01", "2026-12-31", "2027-01-01"].map(amount)).toEqual([800_000, 0, 0, 700_000]);
    expect([ratesAt(u, "2026-07-31").support, ratesAt(u, "2026-08-01").support]).toEqual([0.03, 0]);
    expect(ratePeriods(u)).toEqual([ps[1], ps[0]]);
  });

  it("bảng tỷ lệ: lưu rồi đọc lại đúng các dòng; báo ngược ngày, chồng ngày", () => {
    const x = { solo: 0.08, main: 0.05, support: 0.03 }, y = { solo: 0.07, main: 0.05, support: 0.02 };
    for (const ps of [[], [x], [{ ...x, to: "2026-10-31" }, { ...y, from: "2026-11-01" }], [{ ...x, from: "2026-03-01", to: "2026-03-31" }], [{ ...x, from: "2026-01-01", to: "2026-01-31" }, { ...y, from: "2026-03-01", to: "2026-03-01" }]])
      expect(ratePeriods(periodsToRates(ps))).toEqual(ps);
    expect(periodsToRates([{ solo: 0, main: 0, support: 0 }])).toEqual({ rateSolo: 0, ratePairMain: 0, ratePairSub: 0, rateHistory: [] });
    expect(ratePeriodError([{ ...x, to: "2026-10-31" }, { ...y, from: "2026-11-01" }])).toBeUndefined();
    expect(ratePeriodError([{ ...x, to: "2026-07-31" }, y])).toBe("hai dòng chồng ngày"); // sheet từng cộng thành 16%
    expect(ratePeriodError([x, { ...y, from: "2026-11-01" }])).toBe("hai dòng chồng ngày");
    expect(ratePeriodError([{ ...x, from: "2026-02-01", to: "2026-01-01" }])).toBe("Đến ngày trước Từ ngày");
  });

  it("Booking mẫu 2 (cặp đôi s2 + s5): 593.399 và 356.039,64", () => {
    const b = booking({ salesId: "s2", supportSalesId: "s5", landTourVN: 60_216_000 });
    const f = bookingFinance(b, [svc(48_348_012)], [], [], settings, "2026-11-30");
    expect(f.profit).toBe(11_867_988);
    expect(f.marginPct!.toFixed(2)).toBe("19.71");
    const c = bookingCommission(b, f, users);
    expect(c.main.amount).toBeCloseTo(593_399.4, 1);
    expect(c.support!.amount).toBeCloseTo(356_039.64, 2);
    expect(c.state).toBe("ESTIMATED"); // điều hành chưa "Điều xong"
  });

  it("chưa nhập chi phí: hoa hồng 0, không lấy cả giá bán làm lãi; hoàn tất rồi thì theo số thật", () => {
    const b = booking({ salesId: "s2", landTourVN: 50_000_000 });
    const c = (o: Partial<Booking>) => bookingCommission({ ...b, ...o }, bookingFinance({ ...b, ...o }, [], [], [], settings, "2026-11-30"), users);
    expect(c({})).toMatchObject({ noCost: true, profit: 0, main: { amount: 0 } });
    expect(c({ opsStatus: "COMPLETED" }).profit).toBe(50_000_000);
  });

  it("sales chỉ thấy phần hoa hồng của mình, người xem được tất cả thấy cả hai", () => {
    const b = booking({ salesId: "s2", supportSalesId: "s5", landTourVN: 60_216_000 });
    const c = bookingCommission(b, bookingFinance(b, [svc(48_348_012)], [], [], settings, "2026-11-30"), users);
    const seen = (id: string, all = false) => { const v = visibleCommission(c, id, all); return v && [v.main, v.support, v.total].map((x) => (x === undefined ? "" : Math.round(x))); };
    expect(seen("s2")).toEqual([593_399, "", 593_399]);
    expect(seen("s5")).toEqual(["", 356_040, 356_040]);
    expect(seen("acc", true)).toEqual([593_399, 356_040, 949_439]);
    expect(seen("khac")).toBeUndefined();
  });

  it("chi phí gồm giá vốn vé MB, bỏ dịch vụ huỷ; công nợ theo tiền thực trả", () => {
    const b = booking({ landTourVN: 78_205_100, airfare: 28_912_500, startDate: "2026-12-20", endDate: "2026-12-26" });
    const f = bookingFinance(
      b,
      [svc(50_000_000), svc(27_000_000, { category: "FLIGHT", id: "f" }), svc(9_000_000, { status: "CANCELLED", id: "c" })],
      [{ id: "p", bookingId: "b1", date: "2026-02-13", amount: 52_374_030, currency: "VND", kind: "DEPOSIT" }],
      [],
      settings,
      "2026-11-30",
    );
    expect(f.price).toBe(107_117_600);
    expect(f.cost).toBe(77_000_000);
    expect(f.receivable).toBe(107_117_600 - 52_374_030);
    expect(f.holding).toBe(52_374_030 - 28_912_500);
  });

  it("cảnh báo margin cao khi chưa điều xong, thấp khi dưới chuẩn", () => {
    const high = bookingFinance(booking({ landTourVN: 100e6 }), [svc(10e6)], [], [], settings, "2026-11-30");
    expect(high.marginFlag).toBe("HIGH");
    const low = bookingFinance(booking({ landTourVN: 100e6, opsStatus: "COMPLETED" }), [svc(90e6)], [], [], settings, "2026-11-30");
    expect(low.marginFlag).toBe("LOW");
    expect(minMarginFor(12, settings)).toBe(15);
    expect(minMarginFor(25, settings)).toBe(12);
  });

  it("không cho Điều xong khi còn dịch vụ Pending", () => {
    expect(canCompleteOps([svc(1, { status: "PENDING" })]).ok).toBe(false);
    expect(canCompleteOps([svc(1)]).ok).toBe(true);
  });
});

describe("KPI theo tháng chốt booking", () => {
  it("cộng giá bán theo closedAt, bỏ cancelled", () => {
    const bs = [
      booking({ id: "a", closedAt: "2026-11-02", landTourVN: 100e6 }),
      booking({ id: "b", closedAt: "2026-11-20", landTourVN: 60e6, status: "CANCELLED" }),
      booking({ id: "c", closedAt: "2026-10-30", landTourVN: 70e6 }),
    ];
    expect(kpiRevenue(bs, "s2", "2026-11")).toBe(100e6);
  });
  it("doanh thu KPI không tính vé máy bay", () => {
    const bs = [booking({ id: "a", closedAt: "2026-11-05", landTourVN: 80e6, landTourIntl: 20e6, airfare: 50e6 })];
    expect(kpiRevenue(bs, "s2", "2026-11")).toBe(100e6);
  });
  it("bậc thưởng", () => {
    expect(kpiTier(100e6, DEFAULT_KPI_TIERS).bonus).toBe(0);
    expect(kpiTier(393_650_000, DEFAULT_KPI_TIERS).tier!.name).toBe("KPI 6");
    expect(kpiTier(1_200_000_000, DEFAULT_KPI_TIERS).bonus).toBe(12_000_000);
  });
});
