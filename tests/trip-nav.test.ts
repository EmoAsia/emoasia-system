import { describe, expect, it } from "vitest";
import { activeNav, bookingActiveKey, bookingNavItems, bookingSectionLabel, bookingPhaseQuotes, leadQuoteUrl, leadUrl, paymentsUrl, quoteUrl, requestNavItems, requestUrl } from "@/lib/trip-nav";

describe("request: hồ sơ lead ở /requests/<id> (trước hay sau khi chốt)", () => {
  it("tổng quan, chương trình & báo giá, follow-up, tài liệu", () => {
    const it = requestNavItems({ requestId: "r", showQuotes: true, quotesCount: 2, followUpCount: 3 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Chương trình & báo giá", "Follow-up", "Tài liệu"]);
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
  it("đã gửi điều hành: Tổng quan · Chương trình · Booking form · Phiếu điều tour · Tài chính · Chat", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: true, showQuotes: true, chatCount: 2 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Chương trình", "Booking form", "Phiếu điều tour", "Tài chính", "Chat"]);
    expect(it.every((x) => x.href.startsWith("/bookings/b"))).toBe(true);
    expect(it.some((x) => x.key === "follow-up" || x.key === "docs")).toBe(false);
    expect(it.find((x) => x.label === "Phiếu điều tour")).toMatchObject({ key: "ops", href: "/bookings/b/ops" });
    expect(it.find((x) => x.label === "Booking form")!.children!.map((x) => x.href)).toEqual(["/bookings/b/services", "/bookings/b/travellers", "/bookings/b/rooming"]);
    const fin = it.find((x) => x.label === "Tài chính")!;
    expect(fin.href).toBe("/bookings/b/payments");
    expect(fin.children!.map((x) => x.label)).toEqual(["Invoice", "Thu", "Chi"]);
    expect(fin.children!.map((x) => x.href)).toEqual(["/bookings/b/payments", "/bookings/b/receipts", "/bookings/b/costs"]);
  });
  it("chưa gửi điều hành: chưa có Phiếu điều tour; Booking form mở Dịch vụ", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: false, servicesCount: 4, travellersCount: 2 });
    expect(it.some((x) => x.key === "ops")).toBe(false);
    const form = it.find((x) => x.label === "Booking form")!;
    expect(form).toMatchObject({ key: "services", href: "/bookings/b/services" });
    expect(form.children!.map((x) => x.count)).toEqual([4, 2, undefined]);
  });
  it("booking cũ không có request: không có Chương trình / Chat", () => {
    const it = bookingNavItems({ bookingId: "b", showQuotes: true, chatCount: 3 });
    expect(it.map((x) => x.label)).toEqual(["Tổng quan", "Booking form", "Tài chính"]);
  });
  it("mục con đang mở → tô nhóm chứa nó", () => {
    const it = bookingNavItems({ bookingId: "b", requestId: "r", sentToOps: true });
    expect(activeNav(it, "rooming").top!.label).toBe("Booking form");
    expect(activeNav(it, "travellers").sub!.map((x) => x.key)).toEqual(["services", "travellers", "rooming"]);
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
    expect(quoteUrl({ id: "r" }, 2)).toBe("/requests/r/quotes/2");
    expect(quoteUrl({ id: "r", bookingId: "b" }, 3)).toBe("/bookings/b/quotes/3");
    expect(leadQuoteUrl({ id: "r" }, 1)).toBe("/requests/r/quotes/1");
    expect(paymentsUrl({ id: "b1" })).toBe("/bookings/b1/payments");
  });
});

describe("bookingPhaseQuotes", () => {
  const q = (revision: number, status: string, createdAt: string) => ({ revision, status, createdAt });
  it("bản đã chốt + các bản sau", () => {
    const qs = [q(1, "DECLINED", "2026-10-01"), q(2, "ACCEPTED", "2026-10-05"), q(3, "DRAFT", "2026-11-01")];
    expect(bookingPhaseQuotes(qs, "2026-10-10").map((x) => x.revision)).toEqual([2, 3]);
  });
  it("booking nhập tay (không có bản chốt): các bản tạo từ ngày chốt", () => {
    const qs = [q(1, "SENT", "2026-10-01T08:00:00.000Z"), q(2, "DRAFT", "2026-10-10T09:00:00.000Z")];
    expect(bookingPhaseQuotes(qs, "2026-10-10").map((x) => x.revision)).toEqual([2]);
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
  it("tên mục trên đầu trang", () => {
    expect(bookingSectionLabel([])).toBe("Tổng quan");
    expect(bookingSectionLabel(["quotes", "3"])).toBe("Chương trình · RV3");
    expect(bookingSectionLabel(["invoices", "x"])).toBe("Invoice");
    expect(bookingSectionLabel(["ops"])).toBe("Phiếu điều tour");
    expect(bookingSectionLabel(["docs"])).toBe("Tài liệu");
  });
});
