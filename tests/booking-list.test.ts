import { describe, expect, it } from "vitest";
import { timeGroup } from "@/lib/domain/booking-list";

const T = "2026-12-18";
const b = (startDate: string, endDate: string, status: "PENDING" | "CANCELLED" = "PENDING") => ({ status, startDate, endDate });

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
