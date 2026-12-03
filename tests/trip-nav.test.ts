import { describe, expect, it } from "vitest";
import { requestUrl, sectionFromTab, tripNavItems } from "@/lib/trip-nav";

describe("địa chỉ + thanh chuyến đi theo giai đoạn", () => {
  it("lead: /requests/<id>, chỉ tổng quan, báo giá, tài liệu", () => {
    const it = tripNavItems({ requestId: "r", showQuotes: true, quotesCount: 2 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Báo giá (2)", "Tài liệu"]);
    expect(it.map((x) => x.href)).toEqual(["/requests/r", "/requests/r/quotes", "/requests/r/docs"]);
  });
  it("booking đã gửi điều hành: mọi mục dưới /bookings/<id>", () => {
    const it = tripNavItems({ requestId: "r", bookingId: "b", sentToOps: true, showQuotes: true, canSettle: true, docsCount: 3 });
    expect(it.map((x) => x.key)).toEqual(["overview", "quotes", "payments", "invoices", "ops", "rooming", "settlement", "docs"]);
    expect(it.every((x) => x.href.startsWith("/bookings/b"))).toBe(true);
    expect(it.find((x) => x.key === "payments")!.href).toBe("/bookings/b/payments");
  });
  it("booking cũ không có request: thanh toán / tài liệu là đoạn trong trang; chưa gửi điều hành thì không có phiếu", () => {
    const it = tripNavItems({ bookingId: "b", sentToOps: false });
    expect(it.map((x) => x.key)).toEqual(["overview", "payments", "invoices", "docs"]);
    expect(it.find((x) => x.key === "docs")!.href).toBe("/bookings/b#docs");
  });
  it("link request: đã chốt → booking; ?tab cũ → mục mới", () => {
    expect(requestUrl({ id: "r", bookingId: "b" })).toBe("/bookings/b");
    expect(requestUrl({ id: "r" }, "quotes")).toBe("/requests/r/quotes");
    expect(requestUrl({ id: "r" }, "payments")).toBe("/requests/r");
    expect(sectionFromTab("payments")).toBe("payments");
    expect(sectionFromTab("ops")).toBe("ops");
    expect(sectionFromTab("overview")).toBeUndefined();
  });
});
