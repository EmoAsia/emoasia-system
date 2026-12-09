import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { todayISO } from "@/lib/domain/dates";
import { AI_SCOPES, type AiScope } from "@/lib/mcp/scopes";
import { createMcpServer } from "@/lib/mcp/server";
import type { ToolCtx } from "@/lib/mcp/tools";
import type { Tx } from "@/lib/mcp/write-tools";

/** MCP server qua client thật của SDK: tool theo nhóm quyền, gọi tool, lỗi quyền, ghi nhật ký */
async function connect(o: { role?: ToolCtx["user"]["role"]; scopes?: readonly AiScope[]; tx?: Tx } = {}) {
  const d = createSeed();
  const u = { ...d.users[0], role: o.role ?? d.users[0].role };
  const scopes = new Set(o.scopes ?? AI_SCOPES);
  const calls: { tool: string; args: unknown }[] = [];
  const server = createMcpServer(
    async () => ({ user: u, d, today: todayISO(), baseUrl: "https://x", scopes }),
    async (tool, args) => { calls.push({ tool, args }); },
    { scopes, tx: o.tx },
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, calls, d };
}
const READ_TOOLS = ["follow_ups_due", "get_booking", "get_request", "receivables", "search_bookings", "search_requests", "today_tasks", "upcoming_departures", "whoami"];
const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name).sort();

describe("MCP server", () => {
  it("đủ nhóm đọc, không có transaction → chỉ tool đọc", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS.sort());
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(client.getInstructions()).toContain("Quản trị đã cấp cho AI");
  });

  it("chỉ khai báo tool thuộc nhóm được cấp", async () => {
    expect(await names((await connect({ scopes: ["bookings"] })).client)).toEqual(["get_booking", "search_bookings", "upcoming_departures", "whoami"]);
    expect(await names((await connect({ scopes: [] })).client)).toEqual(["whoami"]);
  });

  it("tool ghi: cần cả nhóm ghi và transaction; đánh dấu không chỉ đọc", async () => {
    const tx: Tx = async () => { throw new Error("không gọi"); };
    expect(await names((await connect({ scopes: ["followup_write", "note_write"] })).client)).toEqual(["whoami"]);
    const { client } = await connect({ scopes: ["followup_write", "note_write"], tx });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_follow_up", "add_internal_note", "whoami"]);
    expect(tools.find((t) => t.name === "add_follow_up")?.annotations?.readOnlyHint).toBe(false);
  });

  it("gọi tool → JSON + ghi nhật ký", async () => {
    const { client, calls, d } = await connect();
    const r = await client.callTool({ name: "get_booking", arguments: { idOrCode: d.bookings[0].code } });
    expect(r.isError).toBeFalsy();
    const body = JSON.parse((r.content as { text: string }[])[0].text);
    expect(body.code).toBe(d.bookings[0].code);
    expect(calls).toEqual([{ tool: "get_booking", args: { idOrCode: d.bookings[0].code } }]);
  });

  it("vai trò không có quyền → isError, không ghi nhật ký", async () => {
    const { client, calls } = await connect({ role: "OPERATOR" });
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
