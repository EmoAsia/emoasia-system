import { describe, expect, it } from "vitest";
import { conflictsFor, describeBookingChanges, isAvailable, needsReconfirm, shiftDates, type Assignment } from "@/lib/domain/resources";

const A = (p: Partial<Assignment>): Assignment => ({ id: "a", resourceId: "g1", bookingId: "b1", dateFrom: "2027-03-10", dateTo: "2027-03-12", ...p });

describe("guide / tài xế", () => {
  it("phát hiện trùng lịch cùng người", () => {
    const all = [A({ id: "x", bookingId: "b2", dateFrom: "2027-03-12", dateTo: "2027-03-13" }), A({ id: "y", resourceId: "g2" }), A({ id: "z", bookingId: "b3", dateFrom: "2027-03-13", dateTo: "2027-03-14" })];
    expect(conflictsFor(A({}), all).map((x) => x.id)).toEqual(["x"]);
    expect(isAvailable("g1", "2027-03-14", "2027-03-15", all)).toBe(false);
    expect(isAvailable("g1", "2027-03-15", "2027-03-16", all)).toBe(true);
    expect(isAvailable("g1", "2027-03-12", "2027-03-12", all, "b2")).toBe(true);
  });
  it("dời ngày và đánh dấu cần xác nhận lại", () => {
    expect(shiftDates({ date: "2027-03-10", checkOut: "2027-03-12", holdUntil: undefined, description: "KS" }, ["date", "checkOut", "holdUntil"], 2)).toEqual({ date: "2027-03-12", checkOut: "2027-03-14" });
    expect(needsReconfirm({ status: "BOOKED" })).toBe(true);
    expect(needsReconfirm({ status: "PENDING" })).toBe(false);
  });
  it("mô tả thay đổi booking", () => {
    expect(describeBookingChanges({ adults: 5, startDate: "2027-01-20", note: null }, { adults: 6, startDate: "2027-01-21", note: "" })).toEqual(["Người lớn 5 → 6", "Ngày đến 20/01/2027 → 21/01/2027"]);
  });
});

import { boardForDay, serviceTime, sortDayServices } from "@/lib/domain/board";
import type { Booking, OpsService } from "@/lib/domain/types";
describe("bảng điều hành theo ngày", () => {
  const bk = (p: Partial<Booking>): Booking => ({ id: "b1", bookingNo: "EA27-0001", code: "X", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2027-01-01", startDate: "2027-03-10", endDate: "2027-03-12", status: "RECEIVED", landTourVN: 0, landTourIntl: 0, airfare: 0, opsStatus: "IN_PROGRESS", ...p });
  const sv = (p: Partial<OpsService>): OpsService => ({ id: "s", bookingId: "b1", category: "TRANSPORT", description: "Xe", status: "BOOKED", unitPrice: 0, quantity: 1, ...p }) as OpsService;
  it("ngày đến: cảnh báo chưa có tài xế, chưa có chuyến bay; đêm nay ở đâu", () => {
    const e = boardForDay("2027-03-10", [bk({}), bk({ id: "b2", startDate: "2027-03-20", endDate: "2027-03-22" })], [
      sv({ id: "1", date: "2027-03-10" }),
      sv({ id: "2", category: "HOTEL", description: "KS", date: "2027-03-10", checkOut: "2027-03-12" }),
      sv({ id: "3", category: "GUIDE", description: "Guide", date: "2027-03-10", status: "REQUESTED" }),
    ], [{ id: "a", resourceId: "g", bookingId: "b1", dateFrom: "2027-03-10", dateTo: "2027-03-12" }], [{ id: "g", kind: "GUIDE", name: "Bình", active: true }]);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dayNo: 1, arriving: true, departing: false });
    expect(e[0].stay?.description).toBe("KS");
    expect(e[0].staff.map((x) => x.resource.name)).toEqual(["Bình"]);
    expect(e[0].alerts).toEqual(["1 dịch vụ hôm nay chưa được NCC xác nhận", "Có xe nhưng chưa phân công tài xế", "Chưa có chuyến bay đến"]);
  });
});

describe("giờ dịch vụ trong ngày", () => {
  const sv = (p: Partial<OpsService>): OpsService => ({ id: "s", bookingId: "b1", category: "TRANSPORT", description: "Xe", status: "BOOKED", unitPrice: 0, quantity: 1, ...p }) as OpsService;
  it("đọc giờ từ mô tả / ghi chú", () => {
    expect(serviceTime(sv({ description: "Đón 8h30 tại KS" }))).toBe("08:30");
    expect(serviceTime(sv({ description: "Xe", note: "14:00 trả khách" }))).toBe("14:00");
    expect(serviceTime(sv({ description: "Hanoi → Sapa 5h by limousine" }))).toBeUndefined();
    expect(serviceTime(sv({ description: "Xe 7 chỗ 2N1Đ" }))).toBeUndefined();
  });
  it("sắp theo giờ, không giờ thì theo loại", () => {
    const list = sortDayServices([sv({ id: "h", category: "HOTEL" }), sv({ id: "t", category: "TICKET", description: "Vé 9:00" }), sv({ id: "x" })]);
    expect(list.map((x) => x.id)).toEqual(["t", "x", "h"]);
  });
});
