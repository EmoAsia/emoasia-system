import { describe, expect, it } from "vitest";
import { tripDays } from "@/lib/domain/trip-days";
import type { OpsService } from "@/lib/domain/types";

const svc = (id: string, x: Partial<OpsService>): OpsService =>
  ({ id, bookingId: "b", category: "OTHER", description: id, quantity: 1, unitPrice: 0, status: "BOOKED", ...x }) as OpsService;
const b = { startDate: "2027-01-03", endDate: "2027-01-06" };

describe("tripDays", () => {
  it("khách sạn hiện ở mọi đêm ở lại, không hiện ngày trả phòng", () => {
    const { days } = tripDays(b, [], [svc("h", { category: "HOTEL", date: "2027-01-03", checkOut: "2027-01-05", supplierName: "KS A" })]);
    expect(days.map((x) => x.services.length)).toEqual([1, 1, 0, 0]);
    expect(days.map((x) => x.overnight)).toEqual(["KS A", "KS A", undefined, undefined]);
  });
  it("nơi nghỉ lấy theo chương trình trước, khách sạn thiếu ngày trả phòng chỉ tính ngày nhận", () => {
    const { days } = tripDays(b, [{ dayNo: 1, title: "Arrival", meals: "D", overnight: "Hanoi" }], [svc("h", { category: "HOTEL", date: "2027-01-03", supplierName: "KS A" })]);
    expect(days[0]).toMatchObject({ dayNo: 1, title: "Arrival", meals: "D", overnight: "Hanoi" });
    expect(days[1].services).toEqual([]);
  });
  it("bỏ dòng huỷ / phí huỷ; dịch vụ chưa có ngày hoặc ngoài ngày tour xuống phần khác", () => {
    const { days, other } = tripDays(b, [], [
      svc("x", { date: "2027-01-04", status: "CANCELLED" }), svc("fee", { date: "2027-01-04", category: "CANCELLATION" }),
      svc("none", {}), svc("late", { date: "2027-01-09" }), svc("ok", { date: "2027-01-06" }),
    ]);
    expect(days[1].services).toEqual([]);
    expect(days[3].services.map((s) => s.id)).toEqual(["ok"]);
    expect(other.map((s) => s.id)).toEqual(["late", "none"]);
  });
  it("tour 1 ngày và ngày về nhập sai", () => {
    expect(tripDays({ startDate: "2027-01-03", endDate: "2027-01-03" }, [], []).days).toHaveLength(1);
    expect(tripDays({ startDate: "2027-01-03", endDate: "2029-01-03" }, [], []).days).toHaveLength(60);
  });
});
