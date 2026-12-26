import { describe, expect, it } from "vitest";
import { countsAsSupplierCost } from "@/lib/domain/finance";
import { isOutstanding, outstandingBySupplier, supplierLines } from "@/lib/domain/supplier-ledger";
import type { Booking, OpsService } from "@/lib/domain/types";

const bk = (id: string, p: Partial<Booking> = {}) => ({ id, code: id, status: "ACTIVE", opsStatus: "IN_PROGRESS", startDate: "2027-03-01", endDate: "2027-03-15", ...p }) as Booking;
const sv = (p: Partial<OpsService>) => ({ id: "s", bookingId: "b1", category: "HOTEL", description: "x", status: "BOOKED", unitPrice: 100, quantity: 1, ...p }) as OpsService;

describe("sổ công nợ NCC (một nguồn tính)", () => {
  it("quy tắc tính: chưa gửi điều hành → bỏ; huỷ → bỏ, cả dòng phí huỷ đã huỷ (NCC miễn phí)", () => {
    expect(countsAsSupplierCost(sv({}), bk("b", { opsStatus: "NOT_SENT" }))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED", category: "CANCELLATION" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ category: "CANCELLATION" }), bk("b"))).toBe(true);
    // Huỷ booking không tự huỷ dịch vụ: còn dịch vụ chưa huỷ thì vẫn là nợ
    expect(countsAsSupplierCost(sv({}), bk("b", { status: "CANCELLED" }))).toBe(true);
    expect(countsAsSupplierCost(sv({}), undefined)).toBe(false);
  });

  it("còn phải trả theo NCC, bỏ huỷ và khoản đã trả đủ; hạn = hạn cọc → ngày dịch vụ → ngày khởi hành", () => {
    const g = outstandingBySupplier(
      [
        sv({ id: "a", supplierName: "KS A", date: "2027-03-10" }),
        sv({ id: "b", supplierName: "KS A", depositDue: "2027-02-01" }),
        sv({ id: "c", supplierName: "Xe", status: "CANCELLED" }),
        sv({ id: "d", supplierName: "Xe", bookingId: "b2" }),
        sv({ id: "e", supplierName: "Xe" }),
      ],
      [{ id: "p", opsServiceId: "a", date: "2027-01-01", amount: 40 }, { id: "q", opsServiceId: "e", date: "2027-01-01", amount: 100 }],
      [bk("b1"), bk("b2", { opsStatus: "NOT_SENT" })],
    );
    expect(g.map((x) => [x.name, x.total, x.items.map((i) => [i.service.id, i.dueDate])])).toEqual([["KS A", 160, [["b", "2027-02-01"], ["a", "2027-03-10"]]]]);
  });

  it("gom theo hồ sơ NCC; chưa gắn hồ sơ thì theo tên chuẩn hoá", () => {
    const ls = supplierLines(
      [sv({ id: "1", supplierName: "Xe Minh Phát" }), sv({ id: "2", supplierName: "xe minh phat" }), sv({ id: "3", supplierName: "Tên cũ", supplierId: "sup" }), sv({ id: "4", supplierName: "Tên mới", supplierId: "sup" })],
      [],
      [bk("b1")],
    );
    expect(new Set(ls.map((l) => l.key))).toEqual(new Set(["name:xeminhphat", "sup"]));
    expect(ls.every(isOutstanding)).toBe(true);
  });

  it("hạn theo điều khoản thanh toán của NCC", () => {
    const [l] = supplierLines([sv({ supplierId: "sup", date: "2027-03-10" })], [], [bk("b1")], () => ({ paymentMethod: "AFTER_SERVICE", paymentDays: 7 }));
    expect(l.dueDate).toBe("2027-03-17");
  });
});
