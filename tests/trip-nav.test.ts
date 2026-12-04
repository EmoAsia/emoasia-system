import { describe, expect, it } from "vitest";
import { paymentsUrl, quoteUrl, requestUrl, tripNavItems } from "@/lib/trip-nav";

describe("địa chỉ + thanh chuyến đi theo giai đoạn", () => {
  it("lead: /requests/<id>, tổng quan, chương trình & báo giá, follow-up, tài liệu", () => {
    const it = tripNavItems({ requestId: "r", showQuotes: true, quotesCount: 2, followUpCount: 3 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Chương trình & báo giá", "Follow-up", "Tài liệu"]);
    expect(it.map((x) => x.count)).toEqual([undefined, 2, 3, undefined]);
    expect(it.map((x) => x.href)).toEqual(["/requests/r", "/requests/r/quotes", "/requests/r/follow-up", "/requests/r/docs"]);
    expect(tripNavItems({ requestId: "r" }).find((x) => x.key === "follow-up")!.count).toBeUndefined();
  });
  it("follow-up: booking đã chốt chỉ hiện khi có lịch sử; booking cũ không có request thì không có", () => {
    expect(tripNavItems({ requestId: "r", bookingId: "b" }).some((x) => x.key === "follow-up")).toBe(false);
    expect(tripNavItems({ requestId: "r", bookingId: "b", followUpCount: 2 }).find((x) => x.key === "follow-up")).toMatchObject({ label: "Follow-up", count: 2, href: "/bookings/b/follow-up" });
    expect(tripNavItems({ bookingId: "b", followUpCount: 2 }).some((x) => x.key === "follow-up")).toBe(false);
    expect(requestUrl({ id: "r" }, "follow-up")).toBe("/requests/r/follow-up");
    expect(requestUrl({ id: "r", bookingId: "b" }, "follow-up")).toBe("/bookings/b/follow-up");
  });
  it("booking đã gửi điều hành: mọi mục dưới /bookings/<id>", () => {
    const it = tripNavItems({ requestId: "r", bookingId: "b", sentToOps: true, showQuotes: true, canSettle: true, docsCount: 3 });
    expect(it.map((x) => x.key)).toEqual(["overview", "quotes", "payments", "travellers", "rooming", "services", "ops", "settlement", "docs"]);
    expect(it.every((x) => x.href.startsWith("/bookings/b"))).toBe(true);
    expect(it.find((x) => x.key === "payments")!.href).toBe("/bookings/b/payments");
  });
  it("booking cũ không có request: thanh toán / tài liệu là trang riêng; chưa gửi điều hành thì không có phiếu", () => {
    const it = tripNavItems({ bookingId: "b", sentToOps: false });
    expect(it.map((x) => x.key)).toEqual(["overview", "payments", "travellers", "rooming", "services", "docs"]);
    expect(it.find((x) => x.key === "payments")!.href).toBe("/bookings/b/payments");
    expect(it.find((x) => x.key === "docs")!.href).toBe("/bookings/b/docs");
  });
  it("danh sách khách + rooming có ngay khi chốt (trước khi gửi điều hành), kèm số khách đã nhập", () => {
    const it = tripNavItems({ requestId: "r", bookingId: "b", sentToOps: false, travellersCount: 3 });
    expect(it.find((x) => x.key === "travellers")).toMatchObject({ label: "Danh sách khách", count: 3, href: "/bookings/b/travellers" });
    expect(it.find((x) => x.key === "rooming")!.href).toBe("/bookings/b/rooming");
    expect(it.some((x) => x.key === "ops" || x.key === "settlement")).toBe(false);
    expect(tripNavItems({ requestId: "r" }).some((x) => x.key === "travellers")).toBe(false);
  });
  it("link request: đã chốt → booking", () => {
    expect(requestUrl({ id: "r", bookingId: "b" })).toBe("/bookings/b");
    expect(requestUrl({ id: "r" }, "quotes")).toBe("/requests/r/quotes");
    expect(requestUrl({ id: "r" }, "payments")).toBe("/requests/r");
  });
  it("mục Chat chỉ hiện khi có hội thoại Pancake gắn với request", () => {
    expect(tripNavItems({ requestId: "r", chatCount: 0 }).some((x) => x.key === "chat")).toBe(false);
    const lead = tripNavItems({ requestId: "r", chatCount: 1 });
    expect(lead.map((x) => x.key)).toEqual(["overview", "follow-up", "chat", "docs"]);
    expect(lead.find((x) => x.key === "chat")!.href).toBe("/requests/r/chat");
    const bk = tripNavItems({ requestId: "r", bookingId: "b", chatCount: 2 });
    expect(bk.find((x) => x.key === "chat")).toMatchObject({ label: "Chat", count: 2, href: "/bookings/b/chat" });
    expect(tripNavItems({ bookingId: "b", chatCount: 3 }).some((x) => x.key === "chat")).toBe(false);
    expect(requestUrl({ id: "r" }, "chat")).toBe("/requests/r/chat");
  });
  it("trang báo giá nằm trong chuyến đi: /requests|/bookings/<id>/quotes/<rv>", () => {
    expect(quoteUrl({ id: "r" }, 2)).toBe("/requests/r/quotes/2");
    expect(quoteUrl({ id: "r", bookingId: "b" }, 3)).toBe("/bookings/b/quotes/3");
  });
});

describe("paymentsUrl", () => {
  it("booking có request hay booking cũ đều có trang Thanh toán riêng", () => {
    expect(paymentsUrl({ id: "b1" })).toBe("/bookings/b1/payments");
    expect(paymentsUrl({ id: "b1" })).toBe("/bookings/b1/payments");
  });
});
