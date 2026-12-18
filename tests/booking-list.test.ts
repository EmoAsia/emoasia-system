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
