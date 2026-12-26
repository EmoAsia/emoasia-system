import { describe, expect, it } from "vitest";
import {
  agingBuckets, bookingContact, codeSlug, contractState, currentContract, maskAccount, missingInfo, selectableSupplier, suggestSupplierCode,
  supplierDueDate, supplierStatus, supplierTypes, SUPPLIER_CODE_RE, needsSupplier, paymentTermsLabel, payBank,
} from "@/lib/domain/suppliers";

describe("NCC chuẩn (D22)", () => {
  it("loại NCC: dùng types, NCC cũ suy từ category", () => {
    expect(supplierTypes({ types: ["HOTEL", "RESTAURANT"], category: "TRANSPORT" })).toEqual(["HOTEL", "RESTAURANT"]);
    expect(supplierTypes({ types: [], category: "TICKET" })).toEqual(["ATTRACTION"]);
    expect(supplierTypes({ category: "SURCHARGE" })).toEqual(["OTHER"]);
    expect(supplierTypes({})).toEqual([]);
  });

  it("trạng thái: thiếu status thì theo active; nháp vẫn chọn được, ngưng / chặn thì không", () => {
    expect(supplierStatus({ active: false })).toBe("INACTIVE");
    expect(selectableSupplier({ status: "DRAFT", active: true })).toBe(true);
    expect(selectableSupplier({ status: "BLOCKED", active: false })).toBe(false);
  });

  it("gợi ý mã: bỏ dấu + từ loại hình, thêm số khi trùng, đúng quy ước", () => {
    expect(codeSlug("Khách sạn Hoa Sen Hà Nội")).toBe("HOASENHANOI");
    expect(codeSlug("Xe Minh Phát")).toBe("MINHPHAT");
    const c = suggestSupplierCode("Xe Minh Phát", "TRANSPORT", "hanoi", []);
    expect(c).toBe("TRN-HANOI-MINHPHAT");
    expect(SUPPLIER_CODE_RE.test(c)).toBe(true);
    expect(suggestSupplierCode("Xe Minh Phát", "TRANSPORT", "HANOI", ["trn-hanoi-minhphat"])).toBe("TRN-HANOI-MINHPHAT-2");
    expect(suggestSupplierCode("Đối tác", undefined, undefined, [])).toBe("OTH-DOITAC");
  });

  it("hạn trả theo điều khoản; hạn cọc nhập tay được ưu tiên", () => {
    expect(supplierDueDate({ paymentMethod: "AFTER_SERVICE", paymentDays: 15 }, { date: "2027-03-20" })).toBe("2027-04-04");
    // Khách sạn 7 đêm: "sau dịch vụ" tính từ ngày trả phòng; ở vắt tháng thì cuối tháng của ngày trả phòng
    expect(supplierDueDate({ paymentMethod: "AFTER_SERVICE", paymentDays: 15 }, { date: "2027-03-01", checkOut: "2027-03-08" })).toBe("2027-03-23");
    expect(supplierDueDate({ paymentMethod: "MONTHLY" }, { date: "2027-03-30", checkOut: "2027-04-02" })).toBe("2027-04-30");
    expect(supplierDueDate({ paymentMethod: "PREPAY", paymentDays: 7 }, { date: "2027-03-10", checkOut: "2027-03-12" })).toBe("2027-03-03");
    expect(supplierDueDate({ paymentMethod: "MONTHLY", paymentDays: 10 }, { date: "2027-02-05" })).toBe("2027-03-10");
    expect(supplierDueDate({ paymentMethod: "PREPAY" }, { date: "2027-02-05" })).toBe("2027-02-05");
    expect(supplierDueDate(undefined, { date: "2027-02-05" })).toBe("2027-02-05");
    expect(supplierDueDate({ paymentMethod: "MONTHLY", paymentDays: 10 }, { date: "2027-02-05" }, "2027-01-20")).toBe("2027-01-20");
    expect(supplierDueDate({ paymentMethod: "MONTHLY" }, {})).toBeUndefined();
  });

  it("tuổi nợ", () => {
    const b = agingBuckets([{ due: 100, dueDate: "2027-01-10" }, { due: 200, dueDate: "2026-12-20" }, { due: 300, dueDate: "2026-10-01" }, { due: 50 }], "2027-01-05");
    expect(b).toEqual({ notDue: 150, d1_30: 200, d31_60: 0, d60: 300 });
  });

  it("hợp đồng: sắp hết hạn ≤ 60 ngày, hợp đồng hiện hành", () => {
    const today = "2027-01-01";
    expect(contractState({ validFrom: "2026-01-01", validTo: "2027-02-01", active: true }, today)).toBe("EXPIRING");
    expect(contractState({ validFrom: "2026-01-01", validTo: "2027-12-31", active: true }, today)).toBe("ACTIVE");
    expect(contractState({ validFrom: "2026-01-01", validTo: "2026-12-31", active: true }, today)).toBe("EXPIRED");
    expect(contractState({ validFrom: "2027-06-01", validTo: "2027-12-31", active: true }, today)).toBe("FUTURE");
    const list = [
      { id: "old", validFrom: "2026-01-01", validTo: "2026-12-31", active: true },
      { id: "now", validFrom: "2027-01-01", validTo: "2027-12-31", active: true },
      { id: "next", validFrom: "2028-01-01", validTo: "2028-12-31", active: true },
    ];
    expect(currentContract(list, today)?.id).toBe("now");
    expect(currentContract(list.slice(2), today)?.id).toBe("next");
  });

  it("che số tài khoản, người liên hệ đặt dịch vụ, thông tin còn thiếu", () => {
    expect(maskAccount("0123 4567 8901")).toBe("•••• 8901");
    expect(maskAccount("12")).toBe("••••");
    const cs = [
      { id: "a", role: "ACCOUNTING" as const, isPrimary: true },
      { id: "b", role: "RESERVATION" as const, isPrimary: false },
    ];
    expect(bookingContact(cs)?.id).toBe("b");
    expect(bookingContact([cs[0]])?.id).toBe("a");
    expect(missingInfo({ types: [] }, [])).toEqual(["loại NCC", "người liên hệ", "điều khoản thanh toán"]);
  });
});

describe("điều tour cần NCC & điều khoản", () => {
  it("cần NCC khi gửi yêu cầu / giữ chỗ / xác nhận, trừ phí huỷ & chi phí import", () => {
    expect(needsSupplier({ category: "HOTEL", status: "PENDING" })).toBe(false);
    expect(needsSupplier({ category: "HOTEL", status: "REQUESTED" })).toBe(true);
    expect(needsSupplier({ category: "TRANSPORT", status: "BOOKED" })).toBe(true);
    expect(needsSupplier({ category: "CANCELLATION", status: "BOOKED" })).toBe(false);
    expect(needsSupplier({ category: "OTHER", status: "BOOKED", description: "Chi phí chuẩn (import)" })).toBe(false);
  });
  it("điều khoản dạng chữ + tài khoản trả tiền", () => {
    expect(paymentTermsLabel({ paymentMethod: "AFTER_SERVICE", paymentDays: 15, depositPct: 30 })).toBe("Trả sau dịch vụ 15 ngày · cọc 30%");
    expect(paymentTermsLabel({ paymentMethod: "PREPAY", paymentDays: 5 })).toBe("Trả trước 5 ngày");
    expect(paymentTermsLabel({ paymentTerms: "CK sau tour" })).toBe("CK sau tour");
    expect(payBank([{ id: "a", isDefault: false }, { id: "b", isDefault: true }])?.id).toBe("b");
  });
});
