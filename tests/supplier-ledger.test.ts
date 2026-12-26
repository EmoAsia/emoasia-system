import { describe, expect, it } from "vitest";
import { countsAsSupplierCost } from "@/lib/domain/finance";
import { isOutstanding, missingInvoice, outstandingBySupplier, statementPeriod, supplierLines, supplierOverpaid, supplierStatement } from "@/lib/domain/supplier-ledger";
import { depositAsk, IMPORT_COST_DESCRIPTION } from "@/lib/domain/suppliers";
import type { Booking, OpsService } from "@/lib/domain/types";

const bk = (id: string, p: Partial<Booking> = {}) => ({ id, code: id, status: "ACTIVE", opsStatus: "IN_PROGRESS", startDate: "2027-03-01", endDate: "2027-03-15", ...p }) as Booking;
const sv = (p: Partial<OpsService>) => ({ id: "s", bookingId: "b1", category: "HOTEL", description: "x", status: "BOOKED", unitPrice: 100, quantity: 1, ...p }) as OpsService;

describe("sổ công nợ NCC (một nguồn tính)", () => {
  it("quy tắc tính: chưa gửi điều hành, huỷ, NCC từ chối, chi phí chuẩn import → bỏ; phí huỷ → tính", () => {
    expect(countsAsSupplierCost(sv({}), bk("b", { opsStatus: "NOT_SENT" }))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "CANCELLED", category: "CANCELLATION" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "DECLINED" }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ status: "PENDING" }), bk("b"))).toBe(true);
    expect(countsAsSupplierCost(sv({ category: "CANCELLATION" }), bk("b"))).toBe(true);
    expect(countsAsSupplierCost(sv({ category: "OTHER", description: IMPORT_COST_DESCRIPTION }), bk("b"))).toBe(false);
    expect(countsAsSupplierCost(sv({ category: "OTHER", description: IMPORT_COST_DESCRIPTION, supplierId: "x" }), bk("b"))).toBe(true);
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

  it("trả đủ cọc thì phần còn lại theo điều khoản, không theo hạn cọc nữa", () => {
    const s = sv({ supplierId: "sup", unitPrice: 10e6, date: "2027-03-10", checkOut: "2027-03-12", depositDue: "2026-12-10" });
    const due = (paid: number, depositPct?: number) => supplierLines([s], paid ? [{ id: "p", opsServiceId: "s", date: "2026-12-09", amount: paid }] : [], [bk("b1")], () => ({ paymentMethod: "AFTER_SERVICE", paymentDays: 15, depositPct }))[0].dueDate;
    expect([due(0, 30), due(1e6, 30), due(3e6, 30), due(1e6)]).toEqual(["2026-12-10", "2026-12-10", "2027-03-27", "2027-03-27"]);
  });

  it("đối chiếu kỳ: đầu kỳ + phát sinh − đã trả = cuối kỳ, nối kỳ sau; cuối cùng = còn phải trả − NCC phải hoàn", () => {
    const services = [
      sv({ id: "1", unitPrice: 10e6, date: "2026-11-05" }), sv({ id: "2", unitPrice: 5e6, date: "2026-11-20" }), sv({ id: "3", unitPrice: 7e6, date: "2026-12-02" }),
      // Đã huỷ mà NCC còn giữ 2tr
      sv({ id: "4", unitPrice: 9e6, date: "2026-12-05", status: "CANCELLED" }),
    ];
    const payments = [{ id: "p", opsServiceId: "1", date: "2026-11-30", amount: 10e6 }, { id: "q", opsServiceId: "3", date: "2026-11-10", amount: 1e6 }, { id: "r", opsServiceId: "4", date: "2026-12-01", amount: 2e6 }];
    const run = (m: string, h?: string) => { const p = statementPeriod(m, h); return supplierStatement(services, payments, [bk("b1")], p.from, p.to); };
    const nov = run("2026-11"), dec = run("2026-12");
    expect([nov.opening, nov.incurred, nov.paid, nov.closing]).toEqual([0, 15e6, 11e6, 4e6]);
    expect([dec.opening, dec.incurred, dec.paid, dec.closing]).toEqual([4e6, 7e6, 2e6, 9e6]);
    const [a, b] = [run("2026-11", "1"), run("2026-11", "2")];
    expect([a.closing, b.opening, b.closing]).toEqual([9e6, 9e6, nov.closing]);
    expect([a.lines.map((l) => l.service.id), a.payments.map((x) => x.payment.id)]).toEqual([["1"], ["q"]]);
    const owed = outstandingBySupplier(services, payments, [bk("b1")]).reduce((t, g) => t + g.total, 0), over = supplierOverpaid(services, payments, [bk("b1")]).reduce((t, x) => t + x.over, 0);
    expect(dec.closing).toBe(owed - over);
  });

  it("đề nghị loại Cọc: % cọc của thành tiền trừ phần đã trả / đang đề nghị, làm tròn nghìn", () => {
    // thành tiền, còn lại, %
    expect([depositAsk(10e6, 10e6, 30), depositAsk(10e6, 9e6, 30), depositAsk(10e6, 7e6, 30), depositAsk(10e6, 5e6, 30), depositAsk(1_234_567, 1_234_567, 50), depositAsk(10e6, 10e6, 100)]).toEqual([3e6, 2e6, 0, 0, 617_000, 10e6]);
  });

  it("thiếu hoá đơn: đã xác nhận, đã dùng xong; bỏ guide, khách tự đặt, phí huỷ, không VAT", () => {
    const miss = (p: Partial<OpsService>) => missingInvoice(sv({ date: "2027-03-01", checkOut: "2027-03-05", ...p }), bk("b1"), "2027-03-06");
    expect(miss({})).toBe(true);
    expect([{ checkOut: "2027-03-06" }, { status: "PENDING" }, { invoiceReceivedAt: "2027-03-05" }, { resourceId: "g" }, { selfBooked: true }, { category: "CANCELLATION" }, { vat: "NO_VAT" }].map((p) => miss(p as Partial<OpsService>))).toEqual(Array(7).fill(false));
  });
});
