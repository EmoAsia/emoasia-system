import { describe, expect, it } from "vitest";
import {
  describeFlightChanges, flightErrors, flightLabel, flightsOnDay, flightTravellers, flightWarnings, hasArrivalAndDeparture, normalizeFlightNo, normalizeTime,
  type Flight, type FlightInput,
} from "@/lib/domain/flights";
import { serviceRequestLock } from "@/lib/domain/ops";
import type { Traveller } from "@/lib/domain/types";

const base: FlightInput = {
  direction: "ARRIVAL", flightNo: "VN782", depAirport: "SYD", arrAirport: "HAN", depDate: "2027-03-09", depTime: "23:55", arrDate: "2027-03-10", arrTime: "06:55",
  travellerIds: [], bookedBy: "CUSTOMER",
};
const F = (p: Partial<Flight>): Flight => ({ id: "f", bookingId: "b", ...base, ...p });
const T = (id: string): Traveller => ({ id, bookingId: "b", name: id.toUpperCase() });
const trip = { startDate: "2027-03-10", endDate: "2027-03-14" };

describe("chuyến bay: nhập chặt", () => {
  it("chuẩn hoá mã chuyến / giờ", () => {
    expect(normalizeFlightNo(" vn 123 ")).toBe("VN123");
    expect(normalizeFlightNo("vj-1234")).toBe("VJ1234");
    expect(normalizeTime("9:05")).toBe("09:05");
    expect(normalizeTime("13h15")).toBe("13:15");
  });
  it("lỗi chặn lưu theo từng trường", () => {
    expect(flightErrors(base)).toEqual({});
    expect(flightErrors({ ...base, flightNo: "5J741" })).toEqual({});
    expect(flightErrors({ ...base, flightNo: "1234" }).flightNo).toBeTruthy();
    expect(flightErrors({ ...base, flightNo: "VN12345" }).flightNo).toBeTruthy();
    expect(flightErrors({ ...base, flightNo: "" }).flightNo).toBe("Nhập mã chuyến bay");
    expect(flightErrors({ ...base, depAirport: "SY" }).depAirport).toBeTruthy();
    expect(flightErrors({ ...base, depAirport: "HAN" }).arrAirport).toBe("Sân bay đến trùng sân bay đi");
    expect(flightErrors({ ...base, depTime: "24:00" }).depTime).toBeTruthy();
    expect(flightErrors({ ...base, arrDate: "" }).arrDate).toBe("Nhập ngày hạ cánh");
    expect(flightErrors({ ...base, arrDate: "2027-03-20" }).arrDate).toBe("Ngày hạ cánh lệch quá xa ngày cất cánh");
    // Chuyến đến VN phải hạ cánh ở VN; chuyến rời VN phải cất cánh ở VN
    expect(flightErrors({ ...base, arrAirport: "BKK" }).arrAirport).toBeTruthy();
    expect(flightErrors({ ...base, direction: "DEPARTURE" }).depAirport).toBeTruthy();
  });
});

describe("chuyến bay: cảnh báo theo lịch tour (vẫn lưu được)", () => {
  const ts = [T("a"), T("b"), T("c")];
  it("đủ đến / về, đúng ngày → không cảnh báo", () => {
    const fs = [F({ id: "1" }), F({ id: "2", direction: "DEPARTURE", flightNo: "VN783", depAirport: "HAN", arrAirport: "SYD", depDate: "2027-03-14", arrDate: "2027-03-15" })];
    expect(flightWarnings(fs, trip, ts)).toEqual([]);
    expect(hasArrivalAndDeparture(fs)).toBe(true);
  });
  it("lệch ngày, thiếu chuyến về, khách chưa có chuyến, nội địa giờ vô lý", () => {
    const fs = [
      F({ id: "1", arrDate: "2027-03-11", depDate: "2027-03-10", travellerIds: ["a", "b"] }),
      F({ id: "2", direction: "DOMESTIC", flightNo: "VN161", depAirport: "HAN", arrAirport: "DAD", depDate: "2027-03-12", depTime: "10:00", arrDate: "2027-03-12", arrTime: "09:00" }),
    ];
    const w = flightWarnings(fs, trip, ts);
    expect(w).toContain("VN782 hạ cánh 11/03/2027, tour bắt đầu 10/03/2027");
    expect(w).toContain("VN161: giờ hạ cánh không sau giờ cất cánh");
    expect(w).toContain("Chưa có chuyến về");
    expect(w).toContain("1 khách chưa có chuyến đến: C");
    expect(hasArrivalAndDeparture(fs)).toBe(false);
  });
  it("khách trên chuyến: rỗng = cả đoàn", () => {
    expect(flightTravellers(F({}), ts)).toHaveLength(3);
    expect(flightTravellers(F({ travellerIds: ["b"] }), ts).map((t) => t.name)).toEqual(["B"]);
  });
});

describe("chuyến bay: hiển thị, đón tiễn, báo thay đổi", () => {
  it("nhãn ghi ngày hạ cánh khi khác ngày", () => {
    expect(flightLabel(base)).toBe("VN782 · SYD 23:55 → HAN 06:55 (10/03/2027) · 09/03/2027");
  });
  it("đón theo ngày hạ cánh, tiễn theo ngày cất cánh", () => {
    const fs = [F({ id: "1" }), F({ id: "2", direction: "DEPARTURE", depAirport: "HAN", arrAirport: "SYD", depDate: "2027-03-14", arrDate: "2027-03-15" })];
    expect(flightsOnDay(fs, "2027-03-10").pickups.map((f) => f.id)).toEqual(["1"]);
    expect(flightsOnDay(fs, "2027-03-09").dropoffs).toEqual([]);
    expect(flightsOnDay(fs, "2027-03-14").dropoffs.map((f) => f.id)).toEqual(["2"]);
    expect(flightsOnDay(fs, "2027-03-15").pickups).toEqual([]);
  });
  it("liệt kê thay đổi để báo bên kia", () => {
    const names = (ids: string[]) => (ids.length ? ids.join(",") : "cả đoàn");
    expect(describeFlightChanges(base, { ...base, arrTime: "08:10", travellerIds: ["a"] }, names)).toEqual([
      "hạ cánh 10/03/2027 06:55 → 10/03/2027 08:10",
      "khách cả đoàn → a",
    ]);
    expect(describeFlightChanges(base, { ...base }, names)).toEqual([]);
  });
});

describe("yêu cầu dịch vụ của sales", () => {
  it("chỉ sửa / bỏ được khi điều hành chưa gửi NCC, chưa trả tiền", () => {
    const s = { id: "s1", status: "PENDING" as const };
    expect(serviceRequestLock(s, [])).toBeUndefined();
    expect(serviceRequestLock({ ...s, status: "REQUESTED" }, [])).toBeTruthy();
    expect(serviceRequestLock({ ...s, requestedAt: "2027-01-01" }, [])).toBeTruthy();
    expect(serviceRequestLock(s, [{ opsServiceId: "s1" }])).toMatch(/trả tiền/);
  });
});
