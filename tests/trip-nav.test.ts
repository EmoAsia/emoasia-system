import { describe, expect, it } from "vitest";
import { activeNav, bookingActiveKey, bookingNavItems, bookingQuoteUrl, openRevision, leadQuoteUrl, leadUrl, paymentsUrl, quoteHref, requestNavItems, requestUrl } from "@/lib/trip-nav";

describe("request: hồ sơ lead ở /requests/<id> (trước hay sau khi chốt)", () => {
  it("tổng quan, chương trình & báo giá, follow-up, tài liệu", () => {
    const it = requestNavItems({ requestId: "r", showQuotes: true, quotesCount: 2, followUpCount: 3 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Itinerary & Pricing", "Follow-up", "Tài liệu"]);
    expect(it.map((x) => x.count)).toEqual([undefined, 2, 3, undefined]);
    expect(it.map((x) => x.href)).toEqual(["/requests/r", "/requests/r/quotes", "/requests/r/follow-up", "/requests/r/docs"]);
  });
  it("Chat chỉ hiện khi có hội thoại Pancake", () => {
    expect(requestNavItems({ requestId: "r", chatCount: 0 }).some((x) => x.key === "chat")).toBe(false);
    const it = requestNavItems({ requestId: "r", chatCount: 1 });
    expect(it.map((x) => x.key)).toEqual(["overview", "follow-up", "chat", "docs"]);
    expect(it.find((x) => x.key === "chat")!.href).toBe("/requests/r/chat");
  });
  it("Chat luôn hiện khi được gắn chat (chưa có hội thoại → không có số đếm)", () => {
    expect(requestNavItems({ requestId: "r", chatAlways: true }).find((x) => x.key === "chat")).toMatchObject({ label: "Chat", count: undefined });
    expect(bookingNavItems({ bookingId: "b", requestId: "r", chatAlways: true }).some((x) => x.key === "chat")).toBe(true);
    expect(bookingNavItems({ bookingId: "b", chatAlways: true }).some((x) => x.key === "chat")).toBe(false);
  });
});

describe("booking: chỉ nghiệp vụ sau chốt, gom nhóm", () => {
  it("đã gửi điều hành: Tổng quan · Chương trình · Booking form · Danh sách khách · Rooming · Phiếu điều tour · Tài chính · Chat", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: true, showQuotes: true, chatCount: 2 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Itinerary & Pricing", "Booking form", "Danh sách khách", "Rooming", "Phiếu điều tour", "Tài chính", "Chat"]);
    expect(it.every((x) => x.href.startsWith("/bookings/b"))).toBe(true);
    expect(it.some((x) => x.key === "follow-up" || x.key === "docs")).toBe(false);
    expect(it.find((x) => x.label === "Phiếu điều tour")).toMatchObject({ key: "ops", href: "/bookings/b/ops" });
    expect(it.slice(2, 5).map((x) => x.href)).toEqual(["/bookings/b/services", "/bookings/b/travellers", "/bookings/b/rooming"]);
    const fin = it.find((x) => x.label === "Tài chính")!;
    expect(fin.href).toBe("/bookings/b/payments");
    expect(fin.children!.map((x) => x.label)).toEqual(["Thu", "Chi"]);
    expect(fin.children!.map((x) => x.href)).toEqual(["/bookings/b/payments", "/bookings/b/costs"]);
  });
  it("chưa gửi điều hành: chưa có Phiếu điều tour; Booking form, Danh sách khách là mục riêng có số đếm", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: false, servicesCount: 4, travellersCount: 2 });
    expect(it.some((x) => x.key === "ops")).toBe(false);
    const form = it.find((x) => x.label === "Booking form")!;
    expect(form).toMatchObject({ key: "services", href: "/bookings/b/services", count: 4 });
    expect(form.children).toBeUndefined();
    expect(it.find((x) => x.key === "travellers")!.count).toBe(2);
  });
  it("booking cũ không có request: vẫn có Chương trình (của booking), không có Chat", () => {
    const it = bookingNavItems({ bookingId: "b", showQuotes: true, chatCount: 3 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Itinerary & Pricing", "Booking form", "Danh sách khách", "Rooming", "Tài chính"]);
  });
  it("mục con đang mở → tô nhóm chứa nó", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: true });
    expect(activeNav(it, "rooming").top!.label).toBe("Rooming");
    expect(activeNav(it, "travellers").sub).toBeUndefined();
    expect(activeNav(it, "costs").top!.label).toBe("Tài chính");
    expect(activeNav(it, "ops").sub).toBeUndefined();
    expect(activeNav(it, "overview").sub).toBeUndefined();
  });
});

describe("địa chỉ", () => {
  it("leadUrl luôn là hồ sơ request; requestUrl = nơi đang làm việc", () => {
    expect(leadUrl({ id: "r" })).toBe("/requests/r");
    expect(requestUrl({ id: "r", bookingId: "b" })).toBe("/bookings/b");
    expect(requestUrl({ id: "r", bookingId: "b" }, "chat")).toBe("/bookings/b/chat");
    expect(requestUrl({ id: "r", bookingId: "b" }, "follow-up")).toBe("/requests/r/follow-up");
    expect(requestUrl({ id: "r", bookingId: "b" }, "docs")).toBe("/requests/r/docs");
    expect(requestUrl({ id: "r" }, "quotes")).toBe("/requests/r/quotes");
    expect(requestUrl({ id: "r" }, "payments")).toBe("/requests/r");
  });
  it("báo giá: đã chốt → trong booking; lịch sử chào giá → trong request", () => {
    expect(bookingQuoteUrl({ id: "b" }, 3)).toBe("/bookings/b/quotes/3");
    expect(quoteHref({ requestId: "r", revision: 2 })).toBe("/requests/r/quotes/2");
    expect(quoteHref({ bookingId: "b", revision: 3 })).toBe("/bookings/b/quotes/3");
    expect(leadQuoteUrl({ id: "r" }, 1)).toBe("/requests/r/quotes/1");
    expect(paymentsUrl({ id: "b1" })).toBe("/bookings/b1/payments");
  });
});

describe("khung chung booking: mục đang mở theo địa chỉ", () => {
  it("đoạn địa chỉ → mục", () => {
    expect(bookingActiveKey([])).toBe("overview");
    expect(bookingActiveKey(["services"])).toBe("services");
    expect(bookingActiveKey(["quotes", "3"])).toBe("quotes");
    expect(bookingActiveKey(["invoices", "abc"])).toBe("payments");
    expect(bookingActiveKey(["costs"])).toBe("costs");
    expect(bookingActiveKey(["docs"])).toBe("overview");
    expect(bookingActiveKey(["la"])).toBe("overview");
  });
  it("mục Itinerary & Pricing mở thẳng bản chính, bản khách chốt, rồi bản mới nhất còn dùng", () => {
    const q = [{ id: "a", revision: 1, status: "ACCEPTED" }, { id: "b", revision: 2, status: "SENT" }, { id: "c", revision: 3, status: "DECLINED" }];
    expect(openRevision(q, "b")).toBe(2);
    expect(openRevision(q)).toBe(1);
    expect(openRevision(q.slice(1))).toBe(2);
    expect(openRevision([])).toBeUndefined();
    expect(bookingNavItems({ bookingId: "b", showQuotes: true, quoteRevision: 2 }).find((x) => x.key === "quotes")!.href).toBe("/bookings/b/quotes/2");
    expect(requestNavItems({ requestId: "r", showQuotes: true }).find((x) => x.key === "quotes")!.href).toBe("/requests/r/quotes");
  });
});
