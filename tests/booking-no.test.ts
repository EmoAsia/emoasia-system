import { describe, expect, it } from "vitest";
import { codeEq, findBookingByRef, findRequestByRef, formatBookingNo, nextBookingNo, normalizeBookingNo } from "@/lib/domain/code";
import { invoiceNumber, nextInvoiceNumber } from "@/lib/domain/invoice";
import { shortIds } from "@/lib/import/trip-template";

describe("số booking", () => {
  it("định dạng theo năm khởi hành, đếm lại mỗi năm", () => {
    expect(formatBookingNo("2026-12-08", 142)).toBe("EA26-0142");
    expect(nextBookingNo([], "2027-01-05")).toBe("EA27-0001");
    expect(nextBookingNo(["EA26-0001", "EA26-0009", "EA27-0003"], "2026-05-01")).toBe("EA26-0010");
    expect(nextBookingNo(["EA26-9999"], "2026-05-01")).toBe("EA26-10000");
  });

  it("nhận số người dùng gõ", () => {
    expect(normalizeBookingNo(" ea26-142 ")).toBe("EA26-0142");
    expect(normalizeBookingNo("EA260142")).toBe("EA26-0142");
    expect(normalizeBookingNo("081226-S5-ALICE-6D-7P")).toBeUndefined();
  });

  it("invoice ghép từ số booking", () => {
    expect(nextInvoiceNumber("EA26-0142", [invoiceNumber("EA26-0142", 1), "EA26-0143-INV1"])).toBe("EA26-0142-INV2");
  });
});

describe("tìm booking / request theo chuỗi nhập", () => {
  const bk = (id: string, bookingNo: string, code: string, status = "RECEIVED") => ({ id, bookingNo, code, status });
  const bookings = [bk("b1", "EA26-0001", "081226-S5-ALICE-6D-7P", "CANCELLED"), bk("b2", "EA26-0002", "081226-S5-ALICE-6D-7P"), bk("b3", "EA26-0003", "NA-S5-JOHN-0D-0P")];

  it("so code không phân biệt hoa thường / khoảng trắng", () => {
    expect(codeEq(" abc-1 ", "ABC-1")).toBe(true);
    expect(codeEq(undefined, "")).toBe(false);
  });

  it("booking: số booking trước; code trùng booking huỷ → lấy booking đang chạy", () => {
    expect(findBookingByRef(bookings, "ea26-1")).toMatchObject({ id: "b1" });
    expect(findBookingByRef(bookings, "081226-s5-alice-6d-7p")).toMatchObject({ id: "b2" });
    expect(findBookingByRef([...bookings, bk("b4", "EA26-0004", "081226-S5-ALICE-6D-7P")], "081226-S5-ALICE-6D-7P")).toBe("AMBIGUOUS");
    expect(findBookingByRef(bookings, "khong-co")).toBeUndefined();
  });

  it("request: id, số booking, code request (trùng → AMBIGUOUS), code booking", () => {
    const requests = [
      { id: "r1", code: "NA-S5-JOHN-0D-0P", bookingId: "b3" },
      { id: "r2", code: "NA-S5-JOHN-0D-0P" },
      { id: "r3", code: "OTHER", bookingId: "b2" },
    ];
    expect(findRequestByRef(requests, bookings, "r2")).toMatchObject({ id: "r2" });
    expect(findRequestByRef(requests, bookings, "EA26-0002")).toMatchObject({ id: "r3" });
    expect(findRequestByRef(requests, bookings, "na-s5-john-0d-0p")).toBe("AMBIGUOUS");
    expect(findRequestByRef(requests, bookings, "081226-S5-ALICE-6D-7P")).toMatchObject({ id: "r3" });
  });
});

describe("mã rút gọn cho file import", () => {
  it("8 ký tự, dài thêm khi trùng", () => {
    const m = shortIds(["aaaaaaaa-1111", "aaaaaaaa-2222", "bbbbbbbb-1111"]);
    expect([...m.values()]).toEqual(["aaaaaaaa-1", "aaaaaaaa-2", "bbbbbbbb"]);
  });
});
