import { describe, expect, it } from "vitest";
import {
  addMonths, allServicesBooked, departureChecklist, extraDetail, describeGuestInfoChanges, groupBySupplier, handoffChecklist, holdExpiring, isOpenService,
  nightGaps, passportExpiring, reconfirmReset, roomMismatch, supplierChangeMessage, supplierRequestMessage, timeText,
} from "@/lib/domain/ops";
import { canCompleteOps } from "@/lib/domain/finance";
import type { Flight } from "@/lib/domain/flights";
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
    expect(t).toContain("3 khách (1 trẻ em 4–9 tuổi)");
    expect(t).toContain("10/03/2027 → 12/03/2027 · 1 phòng × 2 đêm");
    expect(t).toContain("Alice Walker, Tom Walker");
    expect(t).toContain("1 vegetarian");
    expect(t).toContain("https://x/s/abc");
  });
  it("loại xe đã có trong tên thì không ghi lần nữa", () => {
    expect(extraDetail({ description: "Đón/tiễn sân bay · 16 chỗ", detail: "16 chỗ" })).toBeUndefined();
    expect(extraDetail({ description: "Guide Hoa", detail: "English" })).toBe("English");
  });
  it("checklist trước khởi hành", () => {
    const today = "2027-03-05";
    const c = departureChecklist({
      booking: { adults: 2, children: 0, startDate: "2027-03-10", endDate: "2027-03-14" },
      travellers: [{ name: "A", passportNo: "P1" }],
      flights: [{ direction: "ARRIVAL", depDate: "2027-03-10", arrDate: "2027-03-10" }],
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

describe("giờ, chỗ nghỉ, tin gửi NCC", () => {
  it("giờ gõ tự do", () => {
    expect(["8h30", "8:30", "0830", "8", "2pm", "12am", "23.05"].map(timeText)).toEqual(["08:30", "08:30", "08:30", "08:00", "14:00", "00:00", "23:05"]);
    expect(["25:00", "sáng", "8h75"].map(timeText)).toEqual([null, null, null]);
    expect(timeText("  ")).toBeUndefined();
  });
  it("đêm thiếu chỗ nghỉ: khách sạn, khách tự đặt, tàu đêm đều tính là có", () => {
    const b = { startDate: "2027-03-10", endDate: "2027-03-14" };
    const h = (date: string, checkOut: string, x: Partial<OpsService> = {}) => S({ date, checkOut, ...x });
    expect(nightGaps([h("2027-03-10", "2027-03-11"), h("2027-03-12", "2027-03-14")], b)).toEqual(["2027-03-11"]);
    expect(nightGaps([h("2027-03-10", "2027-03-11"), S({ category: "FLIGHT", description: "Tàu đêm Hà Nội – Lào Cai", date: "2027-03-11" }), h("2027-03-12", "2027-03-14", { selfBooked: true })], b)).toEqual([]);
    expect(nightGaps([h("2027-03-10", "2027-03-14", { pendingAction: "CANCEL" }), S({ category: "MEAL" })], b)).toHaveLength(4);
    // Chưa đủ dữ liệu để kết luận
    expect(nightGaps([h("2027-03-10", "2027-03-11"), S({ category: "HOTEL" })], b)).toEqual([]);
    expect(nightGaps([], b)).toEqual([]);
    // Khách tự lo chỗ ở, công ty chỉ làm xe + guide
    expect(nightGaps([S({ category: "TRANSPORT", date: "2027-03-10" })], b)).toEqual([]);
  });
  it("số phòng đặt lệch Rooming (cộng cả 2 hạng phòng cùng đêm)", () => {
    const t = [{ room: "R1" }, { room: "R1" }, { room: "R2" }];
    const h = (q: number) => S({ date: "2027-03-10", checkOut: "2027-03-12", quantity: q });
    expect(roomMismatch([h(2), h(2)], t, 3)).toBeUndefined();
    expect(roomMismatch([h(6)], t, 3)).toBe("đêm 10/03 đặt 3 phòng, Rooming 2 phòng");
    expect(roomMismatch([h(6)], [{ room: "R1" }, {}], 3)).toBeUndefined();
  });
  const booking = { code: "X1", customerName: "Ms. Alice", adults: 2, children: 0 };
  it("xe đón sân bay có giờ, chuyến bay, khách sạn; khách sạn có chia phòng", () => {
    const hotel = S({ id: "h", supplierName: "Hoa Sen Hotel", date: "2027-03-10", checkOut: "2027-03-12", quantity: 2 });
    const car = S({ id: "c", category: "TRANSPORT", description: "Đón sân bay Nội Bài", detail: "xe 7 chỗ", date: "2027-03-10", startTime: "17:00", quantity: 1 });
    const flight = { id: "f", bookingId: "b", direction: "ARRIVAL", flightNo: "VN780", depAirport: "SGN", arrAirport: "HAN", depDate: "2027-03-10", depTime: "14:30", arrDate: "2027-03-10", arrTime: "16:35", travellerIds: [], bookedBy: "CUSTOMER" } as Flight;
    const travellers = [{ id: "1", name: "Alice", room: "R1 DBL" }, { id: "2", name: "Tom", room: "R1 DBL" }] as never[];
    const t = supplierRequestMessage({ booking, services: [car, hotel], travellers, trip: { flights: [flight], services: [hotel, car], travellers } });
    expect(t).toContain("1. Đón sân bay Nội Bài – xe 7 chỗ · 17:00 10/03/2027 · 1 xe\n   Chuyến bay: VN780 · SGN 14:30 → HAN 16:35 · 10/03/2027\n   Khách ở: Hoa Sen Hotel");
    expect(t).toContain("1 phòng × 2 đêm\n   Chia phòng: R1 DBL (2 khách)");
  });
  it("tin đổi / huỷ kèm mã đặt chỗ và phần cũ → mới", () => {
    const s = S({ description: "Hotel A", bookingRef: "HS-777", pendingAction: "CHANGE", date: "2027-03-10", checkOut: "2027-03-12", quantity: 4, note: "nội bộ" });
    const t = supplierChangeMessage({ booking, service: s, changes: ["Số lượng: 2 phòng × 2 đêm → 3 phòng × 2 đêm"] });
    expect(t).toMatch(/xin ĐỔI dịch vụ.*mã đặt chỗ HS-777/);
    expect(t).toContain("→ 3 phòng × 2 đêm");
    expect(t).not.toContain("nội bộ");
    expect(supplierChangeMessage({ booking, service: { ...s, pendingAction: "CANCEL" }, changes: [] })).toMatch(/xin HUỶ/);
  });
  it("chốt lại NCC mất khi đổi ngày / số lượng, giữ khi chỉ sửa ghi chú", () => {
    const s = S({ reconfirmedAt: "2027-03-08T01:00:00Z", date: "2027-03-10", quantity: 2 });
    expect(reconfirmReset(s, { note: "x", quantity: 2 })).toEqual({});
    expect(reconfirmReset(s, { date: "2027-03-11" })).toEqual({ reconfirmedAt: null });
    expect(reconfirmReset(S({}), { date: "2027-03-11" })).toEqual({});
  });
});
