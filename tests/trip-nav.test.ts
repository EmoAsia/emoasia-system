import { describe, expect, it } from "vitest";
import { tripNavItems } from "@/lib/trip-nav";

describe("thanh chuyến đi", () => {
  it("request chưa có booking: tổng quan, báo giá, tài liệu", () => {
    expect(tripNavItems({ requestId: "r", showQuotes: true, quotesCount: 2 }).map((x) => x.label)).toEqual(["Tổng quan", "Báo giá (2)", "Tài liệu"]);
  });
  it("booking đã gửi điều hành, có request: tab trên trang Chuyến đi + trang con", () => {
    const it = tripNavItems({ requestId: "r", bookingId: "b", sentToOps: true, showQuotes: true, canSettle: true, docsCount: 3 });
    expect(it.map((x) => x.key)).toEqual(["overview", "quotes", "payments", "invoices", "ops", "opsSheet", "rooming", "settlement", "docs"]);
    expect(it.find((x) => x.key === "payments")!.href).toBe("/trips/r?tab=payments");
    expect(it.find((x) => x.key === "opsSheet")!.href).toBe("/bookings/b/ops");
  });
  it("booking cũ không có request: mục là đoạn trong trang booking; chưa gửi điều hành thì không có phiếu", () => {
    const it = tripNavItems({ bookingId: "b", sentToOps: false });
    expect(it.map((x) => x.key)).toEqual(["overview", "payments", "invoices", "docs"]);
    expect(it[0].href).toBe("/bookings/b");
    expect(it.find((x) => x.key === "docs")!.href).toBe("/bookings/b#docs");
  });
});
