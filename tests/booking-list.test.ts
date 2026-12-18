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
