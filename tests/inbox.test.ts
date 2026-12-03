import { describe, expect, it } from "vitest";
import { avatarTone, initials, neighbors, relTime } from "@/lib/inbox";

describe("hộp thư Lead từ Pancake", () => {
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
