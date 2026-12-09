import { describe, expect, it } from "vitest";
import { countsAsSupplierCost, isOutstanding, outstandingBySupplier, supplierLines, supplierReconciliation } from "@/lib/domain/supplier-ledger";
import type { Booking, OpsService } from "@/lib/domain/types";

const bk = (id: string, p: Partial<Booking> = {}) => ({ id, code: id, status: "RECEIVED", opsStatus: "IN_PROGRESS", startDate: "2027-03-01", endDate: "2027-03-15", ...p }) as Booking;
const sv = (p: Partial<OpsService>) => ({ id: "s", bookingId: "b1", category: "HOTEL", description: "x", status: "BOOKED", unitPrice: 100, quantity: 1, ...p }) as OpsService;

describe("sổ công nợ NCC (một nguồn tính)", () => {
  it("quy tắc tính: chưa gửi điều hành → bỏ; huỷ → bỏ trừ dòng phí huỷ", () => {
    expect(countsAsSupplierCost(sv({}), bk("b", { opsStatus: "NOT_SENT" }))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED", category: "CANCELLATION" }), bk("b"))).toBe(true);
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

  it("đối chiếu tháng: phát sinh / đã trả / còn nợ / thiếu hoá đơn — cùng dòng với trang Trả NCC", () => {
    const services = [
      sv({ id: "1", unitPrice: 10e6, supplierName: "Xe Minh Phát", date: "2026-11-05", vat: "VAT" }),
      sv({ id: "2", unitPrice: 5e6, supplierName: "xe minh phat", date: "2026-11-20", vat: "VAT", invoiceNo: "001" }),
      sv({ id: "3", unitPrice: 7e6, supplierName: "KS A", date: "2026-12-02" }),
    ];
    const payments = [{ id: "p", opsServiceId: "1", date: "2026-11-30", amount: 10e6 }];
    const bookings = [bk("b1")];
    const rows = supplierReconciliation("2026-11", supplierLines(services, payments, bookings));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ incurred: 15e6, paidInPeriod: 10e6, balance: 5e6, vatServices: 2, missingInvoices: 1 });
    // Luỹ kế đến hiện tại khớp tổng còn nợ ở trang Trả NCC
    const all = supplierReconciliation("2026-12", supplierLines(services, payments, bookings)).reduce((t, r) => t + r.balance, 0);
    const owed = outstandingBySupplier(services, payments, bookings).reduce((t, g) => t + g.total, 0);
    expect(all).toBe(owed);
  });
});
