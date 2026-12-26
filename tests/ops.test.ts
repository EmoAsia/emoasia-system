import { describe, expect, it } from "vitest";
import {
  addMonths, allServicesBooked, departureChecklist, describeGuestInfoChanges, groupBySupplier, handoffChecklist, holdExpiring, isOpenService,
  passportExpiring, supplierRequestMessage,
} from "@/lib/domain/ops";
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
    expect(t).toContain("10/03/2027 → 12/03/2027 · 1 phòng × 2 đêm");
    expect(t).toContain("Alice Walker, Tom Walker");
    expect(t).toContain("1 vegetarian");
    expect(t).toContain("https://x/s/abc");
  });
  it("checklist trước khởi hành", () => {
    const today = "2027-03-05";
    const c = departureChecklist({
      booking: { adults: 2, children: 0, startDate: "2027-03-10", endDate: "2027-03-14" },
      travellers: [{ name: "A", passportNo: "P1" }],
      flights: [{ direction: "ARRIVAL" }],
      services: [S({ status: "BOOKED", description: "Lan Ha cruise" }), S({ status: "ON_HOLD", holdUntil: "2027-03-06" })],
      paid: 100,
      today,
    });
    const by = Object.fromEntries(c.map((x) => [x.key, x.ok]));
    expect(by).toEqual({ travellers: false, passports: true, visa: false, flights: false, services: false, holds: false, deposit: true, final: false });
    expect(holdExpiring(S({ status: "ON_HOLD", holdUntil: "2027-03-07" }), today)).toBe(true);
  });
});

describe("bàn giao sales → điều hành", () => {
  const booking = { adults: 2, children: 1 };
  it("danh sách kiểm tra lúc gửi điều hành (chỉ cảnh báo)", () => {
    const c = handoffChecklist({ booking, travellers: [{ name: "A" }], flights: [], services: [], paid: 0 });
    expect(c.map((x) => `${x.key}:${x.ok}`)).toEqual(["deposit:false", "services:false", "travellers:false", "visa:false", "flights:false"]);
    expect(c.find((x) => x.key === "visa")!.detail).toBe("chưa rõ 1");
    // Sales đã ghi tiền cọc, Kế toán chưa xác nhận: vẫn chưa xong nhưng nói rõ đang chờ ai
    expect(handoffChecklist({ booking, travellers: [], flights: [], services: [], paid: 0, awaiting: 5 })[0]).toMatchObject({ ok: false, detail: "chờ kế toán xác nhận" });
    expect(c.find((x) => x.key === "flights")!.detail).toBe("chưa có");
    expect(handoffChecklist({ booking, travellers: [], flights: [{ direction: "DEPARTURE" }], services: [], paid: 0 }).find((x) => x.key === "flights")!.detail).toBe("thiếu chuyến đến");
    expect(c.find((x) => x.key === "travellers")!.detail).toBe("1/3");
    // Báo giá giá tay: không có dòng dịch vụ nhưng có chương trình theo ngày → coi như đã có
    expect(handoffChecklist({ booking, travellers: [], flights: [], services: [], hasProgram: true, paid: 0 }).find((x) => x.key === "services")).toMatchObject({ ok: true, detail: "theo chương trình" });
    const full = handoffChecklist({
      booking,
      travellers: [{ name: "A", visaStatus: "EXEMPT" }, { name: "B", visaStatus: "HAVE" }, { name: "C", visaStatus: "EVISA_SELF" }],
      flights: [{ direction: "ARRIVAL" }, { direction: "DEPARTURE" }],
      services: [S({ status: "PENDING" }), S({ status: "CANCELLED" })],
      paid: 100,
    });
    expect(full.every((x) => x.ok)).toBe(true);
    expect(full.find((x) => x.key === "services")!.detail).toBe("1 dịch vụ");
  });
  it("hộ chiếu phải còn ≥ 6 tháng từ ngày đến", () => {
    expect(addMonths("2026-12-20", 6)).toBe("2027-06-20");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    const ts = [{ id: "1", passportExpiry: "2027-06-19" }, { id: "2", passportExpiry: "2027-06-20" }, { id: "3" }, { id: "4", passportExpiry: "sai" }];
    expect(passportExpiring(ts, "2026-12-20").map((t) => t.id)).toEqual(["1"]);
  });
  it("đặt xong toàn bộ dịch vụ (bỏ dịch vụ huỷ; không có dịch vụ thì chưa)", () => {
    expect(allServicesBooked([])).toBe(false);
    expect(allServicesBooked([S({ status: "BOOKED" }), S({ status: "CANCELLED" })])).toBe(true);
    expect(allServicesBooked([S({ status: "BOOKED" }), S({ status: "ON_HOLD" })])).toBe(false);
  });
  it("chuyến bay / visa / ăn uống: chỉ liệt kê phần đổi", () => {
    expect(describeGuestInfoChanges({ flightsInfo: "VN1", visaInfo: null, dietary: "Chay" }, { flightsInfo: "VN1 ", visaInfo: "E-visa", dietary: undefined })).toEqual(["Ghi chú visa: E-visa", "Ăn uống: (xoá)"]);
    expect(describeGuestInfoChanges({ otherNotes: "" }, { otherNotes: "Sinh nhật ngày 3" })).toEqual(["Lưu ý khác: Sinh nhật ngày 3"]);
    expect(describeGuestInfoChanges({ flightsInfo: "A" }, { flightsInfo: "A" })).toEqual([]);
  });
});
