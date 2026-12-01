import { describe, expect, it } from "vitest";
import { departureChecklist, groupBySupplier, holdExpiring, isOpenService, supplierRequestMessage } from "@/lib/domain/ops";
import { canCompleteOps } from "@/lib/domain/finance";
import type { OpsService } from "@/lib/domain/types";

const S = (p: Partial<OpsService>): OpsService => ({ id: "s", bookingId: "b", category: "HOTEL", description: "KS", status: "PENDING", unitPrice: 0, quantity: 1, ...p }) as OpsService;

describe("điều hành với nhà cung cấp", () => {
  it("dịch vụ còn mở và chặn Điều xong", () => {
    expect(isOpenService(S({ status: "ON_HOLD" }))).toBe(true);
    expect(isOpenService(S({ status: "BOOKED" }))).toBe(false);
    expect(canCompleteOps([S({ status: "BOOKED" }), S({ status: "REQUESTED" })]).ok).toBe(false);
    expect(canCompleteOps([S({ status: "BOOKED" }), S({ status: "CANCELLED" })]).ok).toBe(true);
  });
  it("gom theo NCC (bỏ dịch vụ huỷ)", () => {
    const g = groupBySupplier([
      S({ id: "1", supplierId: "x", supplierName: "Xe Minh Phát" }),
      S({ id: "2", supplierId: "x", supplierName: "Xe Minh Phát" }),
      S({ id: "3", supplierName: "Mây Núi Lodge" }),
      S({ id: "4", supplierName: "Mây Núi Lodge", status: "CANCELLED" }),
    ]);
    expect(g.map((x) => [x.supplierName, x.services.length])).toEqual([["Mây Núi Lodge", 1], ["Xe Minh Phát", 2]]);
  });
  it("tin đặt dịch vụ có ngày, số đêm, danh sách khách và link xác nhận", () => {
    const t = supplierRequestMessage({
      booking: { code: "X1", customerName: "Ms. Alice Walker", adults: 2, children: 1, dietary: "1 vegetarian" },
      services: [{ category: "HOTEL", description: "Deluxe TWN", date: "2027-03-10", checkOut: "2027-03-12", quantity: 2 }],
      travellers: [{ name: "Alice Walker" }, { name: "Tom Walker" }],
      operator: { name: "Hoàng Văn Điều", phone: "0900" },
      link: "https://x/s/abc",
    });
    expect(t).toContain("3 khách (1 trẻ em)");
    expect(t).toContain("10/03/2027 → 12/03/2027 (2 đêm)");
    expect(t).toContain("Alice Walker, Tom Walker");
    expect(t).toContain("1 vegetarian");
    expect(t).toContain("https://x/s/abc");
  });
  it("checklist trước khởi hành", () => {
    const today = "2027-03-05";
    const c = departureChecklist({
      booking: { adults: 2, children: 0, flightsInfo: "", startDate: "2027-03-10" },
      travellers: [{ name: "A", passportNo: "P1" }],
      services: [S({ status: "BOOKED", description: "Lan Ha cruise" }), S({ status: "ON_HOLD", holdUntil: "2027-03-06" })],
      paid: 100,
      today,
    });
    const by = Object.fromEntries(c.map((x) => [x.key, x.ok]));
    expect(by).toEqual({ travellers: false, passports: true, flights: false, services: false, holds: false, deposit: true, final: false });
    expect(holdExpiring(S({ status: "ON_HOLD", holdUntil: "2027-03-07" }), today)).toBe(true);
  });
});
