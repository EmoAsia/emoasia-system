import { describe, expect, it, vi } from "vitest";
import { listItems } from "@/lib/mcp/edit-data";
import type { ToolCtx } from "@/lib/mcp/tools";

vi.mock("server-only", () => ({}));

const user = (id: string, name: string, nickname?: string) => ({ id, name, nickname, role: "SALES", teams: ["SALES"], active: true });
const c = { d: { users: [user("a", "Phạm Ngọc Anh", "Annie"), user("b", "Vũ Đức Long")] } } as unknown as ToolCtx;
const staff = (query?: string) => listItems(c, { tours: [], cities: [] }, "staff", query) as { id: string; nickname: string | null }[];

describe("list_items staff", () => {
  it("trả tên gửi khách, trống là null", () => {
    expect(staff().map((u) => u.nickname)).toEqual(["Annie", null]);
  });
  it("tìm được theo tên gửi khách", () => {
    expect(staff("annie").map((u) => u.id)).toEqual(["a"]);
  });
});
