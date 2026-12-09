import { describe, expect, it } from "vitest";
import { aiAccessFor, aiAccessLabel } from "@/lib/mcp/access";

/** Đọc / Ghi của AI theo vai trò (Quản trị › Tính năng) */
describe("aiAccessFor", () => {
  it("chưa đặt: Đọc bật, Ghi tắt", () => {
    expect(aiAccessFor(undefined, "SALES")).toEqual({ read: true, write: false });
    expect(aiAccessFor({}, "ADMIN")).toEqual({ read: true, write: false });
  });
  it("theo cài đặt; Ghi cần Đọc", () => {
    const s = { mcpAccess: { SALES: { read: true, write: true }, OPERATOR: { read: false, write: true }, ACCOUNTANT: { read: false } } };
    expect(aiAccessFor(s, "SALES")).toEqual({ read: true, write: true });
    expect(aiAccessFor(s, "OPERATOR")).toEqual({ read: false, write: false });
    expect(aiAccessFor(s, "ACCOUNTANT")).toEqual({ read: false, write: false });
    expect(aiAccessFor(s, "MANAGER")).toEqual({ read: true, write: false });
  });
  it("nhãn", () => {
    expect(aiAccessLabel({ read: true, write: true })).toBe("Đọc + ghi");
    expect(aiAccessLabel({ read: true, write: false })).toBe("Chỉ đọc");
    expect(aiAccessLabel({ read: false, write: false })).toBe("Tắt");
  });
});
