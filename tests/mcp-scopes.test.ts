import { describe, expect, it } from "vitest";
import { ROLES } from "@/lib/domain/types";
import { AI_SCOPES, AI_WRITE_SCOPES, DEFAULT_AI_SCOPES, TOOL_SCOPE, aiScopesFor, roleSupportsScope } from "@/lib/mcp/scopes";

/** Quyền AI theo vai trò: Quản trị chọn nhóm, không bao giờ vượt quyền vai trò trong app */
describe("nhóm quyền AI", () => {
  it("chưa đặt → mọi nhóm đọc vai trò làm được, không nhóm ghi", () => {
    expect(DEFAULT_AI_SCOPES.some((x) => AI_WRITE_SCOPES.includes(x))).toBe(false);
    expect(aiScopesFor(undefined, "ADMIN")).toEqual(["today", "requests", "bookings", "ops", "finance"]);
    expect(aiScopesFor({}, "OPERATOR")).toEqual(["today", "bookings", "ops"]);
    expect(aiScopesFor({}, "MARKETING")).toEqual(["today", "requests"]);
    expect(aiScopesFor({}, "USER")).toEqual(["today"]);
  });
  it("theo cài đặt của Quản trị, bỏ nhóm vai trò không làm được và chuỗi lạ", () => {
    const s = { mcpScopes: { SALES: ["requests", "followup_write", "xyz"], OPERATOR: ["finance", "followup_write", "note_write"] } };
    expect(aiScopesFor(s, "SALES")).toEqual(["requests", "followup_write"]);
    expect(aiScopesFor(s, "OPERATOR")).toEqual(["note_write"]);
    // Vai trò chưa có trong cài đặt → mặc định
    expect(aiScopesFor(s, "ACCOUNTANT")).toEqual(["today", "bookings", "ops", "finance"]);
    // Đặt rỗng = không cấp gì
    expect(aiScopesFor({ mcpScopes: { SALES: [] } }, "SALES")).toEqual([]);
  });
  it("ghi follow-up chỉ cho vai trò sửa được request", () => {
    expect(ROLES.filter((r) => roleSupportsScope(r, "followup_write"))).toEqual(["ADMIN", "MANAGER", "SALES_MANAGER", "SALES"]);
    expect(roleSupportsScope("OPS_MANAGER", "followup_write")).toBe(false);
    expect(roleSupportsScope("USER", "note_write")).toBe(false);
  });
  it("mọi nhóm đều có tool, trừ ops (chỉ bật phần dịch vụ trong get_booking / upcoming_departures)", () => {
    for (const x of AI_SCOPES.filter((s) => s !== "ops")) expect(Object.values(TOOL_SCOPE)).toContain(x);
    expect(Object.values(TOOL_SCOPE)).not.toContain("ops");
  });
});
