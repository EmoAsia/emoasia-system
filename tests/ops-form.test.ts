import { describe, expect, it } from "vitest";
import { groupBySupplier, hotelRooms, serviceQtyText } from "@/lib/domain/ops";
import { opsTasks } from "@/lib/domain/ops-tasks";
import { needsSupplier } from "@/lib/domain/suppliers";
import { parseLooseDate, parseTravellers, samePerson } from "@/lib/domain/traveller-paste";
import type { Booking, OpsService } from "@/lib/domain/types";

const today = new Date("2026-06-15T00:00:00Z");
const svc = (o: Partial<OpsService>) => ({ id: "s", bookingId: "b", category: "HOTEL", description: "KS Mẫu", status: "PENDING", unitPrice: 0, quantity: 1, ...o }) as OpsService;

describe("số phòng × số đêm", () => {
  it("tách số lượng theo ngày ở", () => {
    expect(hotelRooms(svc({ quantity: 4, date: "2026-07-01", checkOut: "2026-07-03" }))).toEqual({ rooms: 2, nights: 2 });
    expect(serviceQtyText(svc({ quantity: 4, date: "2026-07-01", checkOut: "2026-07-03" }))).toBe("2 phòng × 2 đêm");
  });
  it("không chia hết / thiếu ngày / ngày ngược → không tự đoán số phòng", () => {
    for (const o of [{ quantity: 3, date: "2026-07-01", checkOut: "2026-07-03" }, { quantity: 3 }, { quantity: 2, date: "2026-07-03", checkOut: "2026-07-01" }]) {
      expect(hotelRooms(svc(o))).toBeUndefined();
    }
    expect(serviceQtyText(svc({ quantity: 3, date: "2026-07-01", checkOut: "2026-07-03" }))).toBe("SL 3 (phòng × đêm, ở 2 đêm)");
    expect(serviceQtyText(svc({ quantity: 3 }))).toBe("SL 3 (phòng × đêm)");
    expect(serviceQtyText(svc({ category: "TRANSPORT", quantity: 2 }))).toBe("2 xe");
  });
});

describe("khách tự đặt", () => {
  it("không cần NCC, không gom vào yêu cầu NCC", () => {
    const s = svc({ selfBooked: true, status: "BOOKED", supplierName: "KS Mẫu" });
    expect(needsSupplier(s)).toBe(false);
    expect(groupBySupplier([s])).toHaveLength(0);
    expect(needsSupplier(svc({ status: "BOOKED" }))).toBe(true);
  });
});

describe("dán danh sách khách", () => {
  it("đọc ngày nhiều kiểu", () => {
    expect(parseLooseDate("31/12/1990")).toBe("1990-12-31");
    expect(parseLooseDate("1990-12-31")).toBe("1990-12-31");
    expect(parseLooseDate("31 Dec 1990")).toBe("1990-12-31");
    expect(parseLooseDate("05DEC30", { future: true })).toBe("2030-12-05");
    expect(parseLooseDate("05/12/85", { today })).toBe("1985-12-05");
    expect(parseLooseDate("31/02/1990")).toBeUndefined();
    expect(parseLooseDate("abc")).toBeUndefined();
  });
  it("có dòng tiêu đề, thứ tự cột bất kỳ", () => {
    const { rows, skipped } = parseTravellers("STT\tHộ chiếu\tHọ và tên\tNgày sinh\tNgày hết hạn\tQuốc tịch\tGiới tính\n1\tX1234567\tNguyen Test\t01/02/1990\t03/04/2030\tAustralian\tNữ\n2\t\t\t\t\t\t", today);
    expect(rows).toEqual([expect.objectContaining({ name: "NGUYEN TEST", passportNo: "X1234567", dob: "1990-02-01", passportExpiry: "2030-04-03", nationality: "Australia", sex: "F" })]);
    expect(skipped).toHaveLength(1);
  });
  it("không tiêu đề: tự nhận theo nội dung", () => {
    const { rows } = parseTravellers("1\tMr. John Sample\t01/02/1990\tP7654321\t03/04/2031\tUK\tDBL\tăn chay", today);
    expect(rows[0]).toMatchObject({ name: "JOHN SAMPLE", sex: "M", dob: "1990-02-01", passportNo: "P7654321", passportExpiry: "2031-04-03", room: "DBL", note: "ăn chay" });
  });
  it("mỗi dòng 1 tên; ô không đọc được chuyển vào ghi chú", () => {
    expect(parseTravellers("1. Ann Test\n2. Bob Test", today).rows.map((r) => r.name)).toEqual(["ANN TEST", "BOB TEST"]);
    expect(parseTravellers("Name\tDOB\nAnn Test\tkhoảng 1990", today).rows[0].note).toBe("Ngày sinh: khoảng 1990");
  });
  it("trùng khách theo hộ chiếu, không có thì theo tên", () => {
    expect(samePerson({ name: "A B", passportNo: "X1" }, { name: "C", passportNo: "x1" })).toBe(true);
    expect(samePerson({ name: "A B", passportNo: "X1" }, { name: "A B", passportNo: "X2" })).toBe(false);
    expect(samePerson({ name: "Á B" }, { name: "A B", passportNo: "X2" })).toBe(true);
  });
});

describe("việc cần làm của điều hành", () => {
  const b = (o: Partial<Booking>) => ({ id: "b", customerName: "K", bookingNo: "N", startDate: "2026-06-20", endDate: "2026-06-25", opsStatus: "IN_PROGRESS", status: "CONFIRMED", ...o }) as Booking;
  const run = (o: Partial<Booking>, services: OpsService[], deadlines: never[] = []) => opsTasks([{ booking: b(o), services, deadlines }], "2026-06-15").map((t) => t.kind);
  it("sắp đi còn dịch vụ chưa xác nhận, NCC từ chối, ghi chú", () => {
    expect(run({ opsTodo: "gọi KS" }, [svc({}), svc({ status: "DECLINED" }), svc({ status: "BOOKED" })]).sort()).toEqual(["DECLINED", "TODO", "UNCONFIRMED"]);
  });
  it("tour còn xa chưa nhắc xác nhận; tour về rồi chỉ nhắc hoàn tất", () => {
    expect(run({ startDate: "2026-08-01", endDate: "2026-08-05" }, [svc({})])).toEqual([]);
    expect(run({ startDate: "2026-06-01", endDate: "2026-06-10" }, [svc({})])).toEqual(["COMPLETE"]);
  });
  it("tour còn xa: nhận booking 2 ngày chưa gửi NCC, NCC im 2 ngày thì nhắc; vừa nhận thì chưa", () => {
    const far = { startDate: "2026-08-01", endDate: "2026-08-05", sentToOpsAt: "2026-06-13" };
    const xs = [svc({}), svc({ status: "REQUESTED", requestedAt: "2026-06-13T02:00:00Z" })];
    expect(run(far, xs).sort()).toEqual(["NO_REPLY", "UNSENT"]);
    expect(run({ ...far, sentToOpsAt: "2026-06-14" }, [svc({}), svc({ status: "REQUESTED", requestedAt: "2026-06-14T02:00:00Z" })])).toEqual([]);
    // Khách tự đặt không phải gửi ai; dòng gửi NCC lúc 23h UTC là sáng hôm sau giờ Việt Nam
    expect(run(far, [svc({ selfBooked: true, status: "BOOKED" }), svc({ status: "REQUESTED", requestedAt: "2026-06-13T18:00:00Z" })])).toEqual([]);
  });
  it("ngày về hôm nay vẫn còn việc của hôm nay; hôm sau mới nhắc hoàn tất", () => {
    expect(run({ startDate: "2026-06-12", endDate: "2026-06-15" }, [svc({ category: "TRANSPORT", date: "2026-06-15" })])).toEqual(["UNCONFIRMED"]);
    expect(run({ startDate: "2026-06-12", endDate: "2026-06-14" }, [svc({})])).toEqual(["COMPLETE"]);
  });
  it("sắp đi: thiếu chỗ nghỉ, chưa gọi lại NCC; đề nghị thanh toán bị từ chối", () => {
    const stay = svc({ category: "HOTEL", status: "BOOKED", date: "2026-06-17", checkOut: "2026-06-18" });
    expect(run({ startDate: "2026-06-17", endDate: "2026-06-19" }, [stay]).sort()).toEqual(["NIGHT", "RECONFIRM"]);
    expect(run({ startDate: "2026-06-17", endDate: "2026-06-18" }, [{ ...stay, reconfirmedAt: "2026-06-15T01:00:00Z" }])).toEqual([]);
    expect(opsTasks([{ booking: b({ startDate: "2026-08-01", endDate: "2026-08-05" }), services: [], deadlines: [], rejected: ["KS A"] }], "2026-06-15").map((t) => [t.kind, t.detail])).toEqual([["REJECTED", "KS A"]]);
  });
  it("hạn NCC trong 3 ngày", () => {
    const dl = [{ kind: "HOLD", date: "2026-06-17", label: "KS" }, { kind: "DEPOSIT", date: "2026-06-30", label: "Xe" }] as never[];
    expect(run({ startDate: "2026-08-01", endDate: "2026-08-05" }, [], dl)).toEqual(["HOLD"]);
  });
  it("đã hoàn tất → không có việc; booking huỷ → chỉ còn huỷ với NCC, xong thì hoàn tất", () => {
    expect(run({ status: "CANCELLED" }, [svc({ pendingAction: "CANCEL" }), svc({})])).toEqual(["CANCEL"]);
    expect(run({ status: "CANCELLED" }, [svc({ status: "CANCELLED" })])).toEqual(["COMPLETE"]);
    expect(run({ opsStatus: "COMPLETED" }, [svc({})])).toEqual([]);
  });
});
