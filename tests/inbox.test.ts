import { describe, expect, it } from "vitest";
import { avatarTone, currentThread, dayHoursSince, initials, neighbors, relTime } from "@/lib/inbox";

describe("hộp thư Pancake chat", () => {
  const now = Date.parse("2026-12-03T10:00:00Z"); // 17:00 giờ VN
  it("thời gian ngắn", () => {
    expect(relTime("2026-12-03T09:59:40Z", now)).toBe("vừa xong");
    expect(relTime("2026-12-03T09:55:00Z", now)).toBe("5 phút");
    expect(relTime("2026-12-03T02:00:00Z", now)).toBe("8 giờ");
    expect(relTime("2026-12-02T10:00:00Z", now)).toBe("hôm qua");
    expect(relTime("2026-11-20T10:00:00Z", now)).toBe("20/11");
    expect(relTime("2025-11-20T10:00:00Z", now)).toBe("20/11/25");
    expect(relTime(undefined, now)).toBe("");
  });
  it("avatar", () => {
    expect(initials("Ms. Emma Carter")).toBe("EC");
    expect(initials("Liam")).toBe("LI");
    expect(initials("")).toBe("?");
    expect(avatarTone("abc")).toBe(avatarTone("abc"));
  });
  it("hội thoại kế tiếp sau khi xử lý", () => {
    expect(neighbors(["a", "b", "c"], "b")).toEqual({ prev: "a", next: "c", after: "c" });
    expect(neighbors(["a", "b", "c"], "c")).toEqual({ prev: "b", next: undefined, after: "b" });
    expect(neighbors(["a"], "a").after).toBeUndefined();
    expect(neighbors(["a", "b"], "x")).toEqual({ next: "a", after: "a" });
    expect(neighbors([], undefined)).toEqual({ next: undefined, after: undefined });
  });
});

describe("đợt trao đổi hiện tại", () => {
  const m = (sentAt: string, fromCustomer = true) => ({ sentAt, fromCustomer });
  const at = (xs: { sentAt: string }[]) => xs[0]?.sentAt;
  it("khách cũ hỏi lại sau hơn 30 ngày im lặng → tính từ tin mới, bỏ tin mở đầu của trang", () => {
    const xs = [m("2025-11-01T01:00:00Z"), m("2025-11-02T01:00:00Z", false), m("2026-12-20T01:00:00Z", false), m("2026-12-21T01:00:00Z"), m("2026-12-21T02:00:00Z")];
    expect(at(currentThread(xs))).toBe("2026-12-21T01:00:00Z");
  });
  it("nhắn lại sau lần xử lý trước (dù chưa tới 30 ngày) → tính từ sau lần đó", () => {
    const xs = [m("2026-12-01T01:00:00Z"), m("2026-12-10T01:00:00Z")];
    expect(at(currentThread(xs, "2026-12-02T00:00:00Z"))).toBe("2026-12-10T01:00:00Z");
    expect(at(currentThread(xs, "2026-12-11T00:00:00Z"))).toBe("2026-12-01T01:00:00Z");
    expect(at(currentThread(xs))).toBe("2026-12-01T01:00:00Z");
  });
  it("đợt cuối chỉ có tin của trang → lấy đợt trước; không có tin khách → rỗng", () => {
    expect(at(currentThread([m("2026-01-01T01:00:00Z"), m("2026-06-01T01:00:00Z", false)]))).toBe("2026-01-01T01:00:00Z");
    expect(currentThread([m("2026-01-01T01:00:00Z", false)])).toEqual([]);
  });
});

describe("webhook im lặng", () => {
  it("chỉ tính giờ ban ngày 8–22h giờ Việt Nam", () => {
    // 21h hôm trước → 9h hôm sau (giờ VN) = 1h + 1h
    expect(dayHoursSince("2026-12-02T14:00:00Z", Date.parse("2026-12-03T02:00:00Z"))).toBe(2);
    expect(dayHoursSince("2026-12-03T02:00:00Z", Date.parse("2026-12-03T09:00:00Z"))).toBe(7);
    expect(dayHoursSince("2026-12-01T02:00:00Z", Date.parse("2026-12-03T02:00:00Z"))).toBe(28);
    expect(dayHoursSince("2026-12-03T09:00:00Z", Date.parse("2026-12-03T02:00:00Z"))).toBe(0);
  });
});

describe("thời gian ở hàng chờ", () => {
  const now = Date.parse("2026-12-10T08:00:00Z"), h = (n: number) => new Date(now - n * 3_600_000).toISOString();
  it("sắp hết hạn → còn bao lâu; trong ngày → đã chờ; lâu hơn → ngày", async () => {
    const { replyLeft, waitTime } = await import("@/lib/inbox");
    expect(waitTime(h(21.5), true, now)).toBe("còn 2 giờ");
    expect(waitTime(h(23.5), true, now)).toBe("còn 30 phút");
    expect(waitTime(h(3), false, now)).toBe("chờ 3 giờ");
    expect(waitTime(h(0), false, now)).toBe("vừa xong");
    expect(waitTime(h(24 * 5), false, now)).toBe("05/12");
    expect([replyLeft(24), replyLeft(undefined)]).toEqual([undefined, undefined]);
  });
});
