import { describe, expect, it } from "vitest";
import { groupBySupplier, supplierDeadlines } from "@/lib/domain/ops";
import { outstandingBySupplier } from "@/lib/domain/supplier-ledger";
import { GUIDE_PAYEE_CATEGORIES, guideIdOf, missingPayee, needsSupplier, payeeKey } from "@/lib/domain/suppliers";
import { PRODUCT_TO_SERVICE } from "@/lib/domain/catalog";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { SERVICE_CATEGORIES, type Booking, type OpsService } from "@/lib/domain/types";

const sv = (x: Partial<OpsService>): OpsService => ({ id: "s1", bookingId: "b1", category: "HOTEL", description: "DV", status: "PENDING", unitPrice: 1_000_000, quantity: 1, ...x });

describe("dịch vụ gắn guide trong danh bạ", () => {
  it("xác nhận / trả tiền được mà không cần hồ sơ NCC", () => {
    expect(needsSupplier({ category: "GUIDE", status: "BOOKED" })).toBe(true);
    expect(needsSupplier({ category: "GUIDE", status: "BOOKED", resourceId: "g1" })).toBe(false);
    expect(needsSupplier({ category: "TICKET", status: "BOOKED", resourceId: "g1" })).toBe(false);
    expect(missingPayee({ category: "TICKET" })).toBe(true);
    expect(missingPayee({ category: "TICKET", resourceId: "g1" })).toBe(false);
  });
  it("khoá người nhận: NCC trước, rồi guide", () => {
    expect(payeeKey({ supplierId: "n1", resourceId: "g1" })).toBe("n1");
    expect(guideIdOf(payeeKey({ resourceId: "g1" }))).toBe("g1");
    expect(guideIdOf("n1")).toBeUndefined();
  });
  it("công nợ + nhóm NCC gom theo guide, không lẫn với NCC cùng tên", () => {
    const xs = [
      sv({ id: "a", category: "GUIDE", resourceId: "g1", supplierName: "Minh" }),
      sv({ id: "b", category: "TICKET", resourceId: "g1", supplierName: "Minh" }),
      sv({ id: "c", category: "OTHER", supplierId: "n1", supplierName: "Minh" }),
    ];
    expect(groupBySupplier(xs).map((g) => [g.key, g.services.length]).sort()).toEqual([["guide:g1", 2], ["n1", 1]]);
    const b = { id: "b1", opsStatus: "IN_PROGRESS", startDate: "2026-01-01", endDate: "2026-01-05" } as Booking;
    expect(outstandingBySupplier(xs, [], [b]).find((g) => g.key === "guide:g1")?.total).toBe(2_000_000);
  });
});

describe("hạn giữ chỗ / hạn cọc NCC", () => {
  it("xếp gần nhất trước, chỉ lấy việc còn phải lo", () => {
    const xs = [
      sv({ id: "dep", status: "BOOKED", depositDue: "2026-01-10", supplierName: "KS A" }),
      sv({ id: "hold", status: "ON_HOLD", holdUntil: "2026-01-05", supplierName: "KS B" }),
      sv({ id: "old-hold", status: "BOOKED", holdUntil: "2026-01-01" }),
      sv({ id: "cancel", status: "CANCELLED", holdUntil: "2026-01-01", depositDue: "2026-01-01" }),
      sv({ id: "declined", status: "DECLINED", depositDue: "2026-01-01" }),
    ];
    expect(supplierDeadlines(xs, new Map()).map((x) => [x.kind, x.serviceId, x.label])).toEqual([["HOLD", "hold", "KS B"], ["DEPOSIT", "dep", "KS A"]]);
  });
  it("đủ cọc thì hết nhắc hạn cọc, nhắc phần còn lại theo điều khoản NCC", () => {
    const x = sv({ status: "BOOKED", supplierId: "sup", depositDue: "2026-01-10", date: "2026-02-01" });
    const due = (done: number, terms?: object) => supplierDeadlines([x], new Map([["s1", done]]), { startDate: "2026-02-01" }, () => terms as never).map((d) => d.date);
    expect(due(1_000_000, { paymentMethod: "PREPAY", paymentDays: 7 })).toEqual([]);
    expect(due(300_000, { paymentMethod: "PREPAY", paymentDays: 7, depositPct: 50 })).toEqual(["2026-01-10"]);
    expect(due(500_000, { paymentMethod: "PREPAY", paymentDays: 7, depositPct: 50 })).toEqual(["2026-01-25"]);
    // NCC chưa ghi % cọc: có trả là đã cọc; chưa ghi điều khoản thì không nhắc phần còn lại
    expect([due(0), due(300_000)]).toEqual([["2026-01-10"], []]);
  });
});

describe("loại Bữa ăn / Visa", () => {
  it("dịch vụ danh mục vào đúng loại; loại nào cũng có nhãn", () => {
    expect([PRODUCT_TO_SERVICE.MEAL, PRODUCT_TO_SERVICE.EVISA, PRODUCT_TO_SERVICE.WATER]).toEqual(["MEAL", "VISA", "OTHER"]);
    for (const c of SERVICE_CATEGORIES) expect(SERVICE_CATEGORY_LABEL[c]).toBeTruthy();
  });
  it("guide trả hộ bữa ăn được, visa thì cần NCC", () => {
    expect(GUIDE_PAYEE_CATEGORIES.includes("MEAL")).toBe(true);
    expect(GUIDE_PAYEE_CATEGORIES.includes("VISA")).toBe(false);
    expect(needsSupplier({ category: "VISA", status: "BOOKED" })).toBe(true);
  });
});
