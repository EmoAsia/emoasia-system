import { describe, expect, it } from "vitest";
import { timeGroup } from "@/lib/domain/booking-list";

const T = "2026-12-18";
const b = (startDate: string, endDate: string, status: "ACTIVE" | "CANCELLED" = "ACTIVE") => ({ status, startDate, endDate });

describe("timeGroup", () => {
  it("theo ngày đi so với hôm nay", () => {
    expect(timeGroup(b("2026-12-16", "2026-12-20"), T)).toBe("ONGOING");
    expect(timeGroup(b("2026-12-18", "2026-12-18"), T)).toBe("ONGOING");
    expect(timeGroup(b("2026-12-25", "2026-12-28"), T)).toBe("WEEK");
    expect(timeGroup(b("2026-12-26", "2026-12-28"), T)).toBe("MONTH");
    expect(timeGroup(b("2027-01-17", "2027-01-20"), T)).toBe("MONTH");
    expect(timeGroup(b("2027-01-18", "2027-01-20"), T)).toBe("LATER");
  });
  it("đã kết thúc / huỷ", () => {
    expect(timeGroup(b("2026-12-01", "2026-12-17"), T)).toBe("ENDED");
    expect(timeGroup(b("2026-12-25", "2026-12-28", "CANCELLED"), T)).toBe("CANCELLED");
  });
});

import { payPart } from "@/lib/domain/booking-list";
describe("payPart", () => {
  const pays = [
    { date: "2026-11-02", amount: 5_000_000, method: "Chuyển khoản", kind: "DEPOSIT" },
    { date: "2026-11-01", amount: 3_000_000, method: "Tiền mặt", kind: "DEPOSIT" },
    { date: "2026-12-10", amount: 20_000_000, method: "Chuyển khoản", kind: "BALANCE" },
    { date: "2026-12-12", amount: -1_000_000, kind: "REFUND" },
  ];
  it("gộp theo loại, ngày đầu / cuối, hình thức không trùng", () => {
    expect(payPart(pays, "DEPOSIT")).toEqual({ amount: 8_000_000, first: "2026-11-01", last: "2026-11-02", methods: ["Tiền mặt", "Chuyển khoản"] });
    expect(payPart(pays, "BALANCE").amount).toBe(20_000_000);
    expect(payPart([], "BALANCE")).toEqual({ amount: 0, first: "", last: "", methods: [] });
  });
});

import { bookingToVnd, pricesInBooking, sellingPrice, sellingPriceRaw, vndToBooking } from "@/lib/domain/finance";
import { defaultInvoiceLines } from "@/lib/domain/invoice";
describe("tiền tệ booking (db/0150)", () => {
  const usd = { currency: "USD" as const, fxRate: 25_000, landTourVN: 1_000, landTourIntl: 200, airfare: 300 };
  const vnd = { landTourVN: 25_000_000, landTourIntl: 0, airfare: 0 };
  it("quy VND theo tỷ giá booking; thiếu tiền tệ = VND", () => {
    expect(sellingPriceRaw(usd)).toBe(1_500);
    expect(sellingPrice(usd)).toBe(37_500_000);
    expect(sellingPrice(vnd)).toBe(25_000_000);
    expect(bookingToVnd({ currency: "VND", fxRate: 25_000 }, 100)).toBe(100);
  });
  it("giá báo giá (VND) → tiền tệ booking", () => {
    expect(vndToBooking(usd, 25_400_000)).toBe(1_016);
    expect(pricesInBooking(usd, { landTourVN: 25_000_000, landTourIntl: 0, airfare: 5_000_000 })).toEqual({ landTourVN: 1_000, landTourIntl: 0, airfare: 200 });
    expect(pricesInBooking({}, vnd)).toEqual(vnd);
  });
  it("dòng invoice: cùng tiền tệ giữ số, khác tiền tệ qua VND", () => {
    const b = { ...usd, adults: 2, children: 0, startDate: "2027-01-10", endDate: "2027-01-13" };
    expect(defaultInvoiceLines(b, 26_000, "USD")[0].unitPrice).toBe(500);
    expect(defaultInvoiceLines(b, 26_000, "VND")[0].unitPrice).toBe(12_500_000);
    expect(defaultInvoiceLines({ ...b, ...vnd, currency: undefined, fxRate: undefined }, 25_000, "USD")[0].unitPrice).toBe(500);
  });
});

import { bookingColumn, BOOKING_COLUMNS } from "@/lib/domain/booking-list";
import { BOARD_LIMIT, boardCols, pickView } from "@/lib/list-view";
describe("view Board", () => {
  const row = (o: Partial<Parameters<typeof bookingColumn>[0]> = {}) => ({ status: "ACTIVE" as const, depositState: "PAID" as const, opsStatus: "IN_PROGRESS" as const, startDate: "2027-01-10", endDate: "2027-01-15", ...o });
  it("mỗi booking đúng một cột theo chặng", () => {
    expect(bookingColumn(row({ depositState: "NONE", opsStatus: "NOT_SENT" }), T)).toBe("UNPAID");
    // Sales mới báo, Kế toán chưa xác nhận → vẫn chưa cọc
    expect(bookingColumn(row({ depositState: "WAITING" }), T)).toBe("UNPAID");
    // Giữ chỗ là cột riêng, kể cả đã gửi điều hành hay khách vừa báo trả
    expect(bookingColumn(row({ holdUntil: "2026-12-20", depositState: "WAITING" }), T)).toBe("HOLD");
    expect(bookingColumn(row({ opsStatus: "NOT_SENT" }), T)).toBe("NOT_SENT");
    expect(bookingColumn(row(), T)).toBe("OPERATING");
    // Đang đi / đã về xét trước tiền cọc
    expect(bookingColumn(row({ depositState: "NONE", startDate: T, endDate: "2026-12-20" }), T)).toBe("TRAVELING");
    expect(bookingColumn(row({ startDate: "2026-12-10", endDate: T }), T)).toBe("TRAVELING");
    expect(bookingColumn(row({ startDate: "2026-12-10", endDate: "2026-12-17" }), T)).toBe("ENDED");
    expect(bookingColumn(row({ startDate: "2026-12-10", endDate: "2026-12-17", opsStatus: "COMPLETED" }), T)).toBe("COMPLETED");
    expect(bookingColumn(row({ status: "CANCELLED", opsStatus: "COMPLETED" }), T)).toBeNull();
  });
  it("cột dài chỉ gửi các thẻ đầu, số đếm / tổng vẫn của cả cột", () => {
    const rows = Array.from({ length: BOARD_LIMIT + 5 }, (_, i) => ({ ...row(), i, price: 2 }));
    const { cols, totals } = boardCols([...rows, { ...row({ status: "CANCELLED" }), i: -1, price: 9 }], BOOKING_COLUMNS, (r) => bookingColumn(r, T), (a, b) => b.i - a.i, (r) => r.price);
    expect(cols.OPERATING).toHaveLength(BOARD_LIMIT);
    expect(cols.OPERATING[0].i).toBe(BOARD_LIMIT + 4);
    expect(totals.OPERATING).toEqual({ n: BOARD_LIMIT + 5, value: (BOARD_LIMIT + 5) * 2 });
    expect(cols.UNPAID).toEqual([]);
  });
  it("?view lạ → List", () => {
    expect(pickView("board", ["list", "board"])).toBe("board");
    expect(pickView("calendar", ["list", "board"])).toBe("list");
    expect(pickView(undefined, ["list", "board"])).toBe("list");
  });
});
