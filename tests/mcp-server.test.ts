import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { todayISO } from "@/lib/domain/dates";
import { createMcpServer } from "@/lib/mcp/server";
import type { ToolCtx } from "@/lib/mcp/tools";

/** MCP server qua client thật của SDK: danh sách tool, gọi tool, lỗi quyền, ghi nhật ký */
async function connect(user = createSeed().users[0], role?: ToolCtx["user"]["role"]) {
  const d = createSeed();
  const u = { ...user, role: role ?? user.role };
  const calls: { tool: string; args: unknown }[] = [];
  const server = createMcpServer(async () => ({ user: u, d, today: todayISO(), baseUrl: "https://x" }), async (tool, args) => { calls.push({ tool, args }); });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, calls, d };
}

describe("MCP server", () => {
  it("chỉ có tool đọc, có hướng dẫn cho AI", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["follow_ups_due", "get_booking", "get_request", "receivables", "search_bookings", "search_requests", "today_tasks", "upcoming_departures", "whoami"].sort(),
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(client.getInstructions()).toContain("chỉ đọc");
  });

  it("gọi tool → JSON + ghi nhật ký", async () => {
    const { client, calls, d } = await connect();
    const r = await client.callTool({ name: "get_booking", arguments: { idOrCode: d.bookings[0].code } });
    expect(r.isError).toBeFalsy();
    const body = JSON.parse((r.content as { text: string }[])[0].text);
    expect(body.code).toBe(d.bookings[0].code);
    expect(calls).toEqual([{ tool: "get_booking", args: { idOrCode: d.bookings[0].code } }]);
  });

  it("không có quyền → isError, không ghi nhật ký", async () => {
    const { client, calls } = await connect(undefined, "OPERATOR");
    const r = await client.callTool({ name: "receivables", arguments: {} });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0].text).toContain("không xem được công nợ");
    expect(calls).toHaveLength(0);
  });

  it("tham số sai → lỗi kiểm tra đầu vào", async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: "search_bookings", arguments: { startFrom: "15/12/2026" } });
    expect(r.isError).toBe(true);
  });
});
