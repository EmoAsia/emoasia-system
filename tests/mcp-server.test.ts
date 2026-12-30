import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createSeed } from "@/lib/data/seed";
import { todayISO } from "@/lib/domain/dates";
import { createMcpServer, type McpServerOpts } from "@/lib/mcp/server";
import type { ToolCtx } from "@/lib/mcp/tools";
import type { Tx } from "@/lib/mcp/write-tools";

/** MCP server qua client thật của SDK: khai báo tool, gọi tool, lỗi quyền, ghi nhật ký */
async function connect(o: { role?: ToolCtx["user"]["role"]; tx?: Tx; runAction?: McpServerOpts["runAction"]; loaders?: McpServerOpts["loaders"]; mail?: McpServerOpts["mail"] } = {}) {
  const d = createSeed();
  const u = { ...d.users[0], role: o.role ?? d.users[0].role };
  const calls: { tool: string; args: unknown }[] = [];
  const server = createMcpServer(
    async () => ({ user: u, d, today: todayISO(), baseUrl: "https://x" }),
    async (tool, args) => { calls.push({ tool, args }); },
    { tx: o.tx, runAction: o.runAction, loaders: o.loaders, mail: o.mail },
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, calls, d };
}
const READ_TOOLS = ["follow_ups_due", "get_booking", "get_request", "receivables", "search_bookings", "search_requests", "today_tasks", "upcoming_departures", "whoami"];
const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name).sort();

describe("MCP server", () => {
  it("không có transaction → chỉ tool đọc", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(READ_TOOLS.sort());
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(client.getInstructions()).toContain("vai trò của họ");
  });

  it("có transaction → thêm tool ghi, đánh dấu không chỉ đọc", async () => {
    const tx: Tx = async () => { throw new Error("không gọi"); };
    const { client } = await connect({ tx });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["add_follow_up", "add_internal_note", "create_request", ...READ_TOOLS].sort());
    expect(tools.find((t) => t.name === "add_follow_up")?.annotations?.readOnlyHint).toBe(false);
  });

  it("cầu nối action: list_actions / run_action chỉ khi được Ghi; tool đọc phục vụ ghi khi có loaders", async () => {
    const seen: unknown[] = [];
    const { client, calls } = await connect({
      runAction: async (_c, input) => { seen.push(input); return { ok: true }; },
      loaders: { cities: async () => [], tours: async () => [], tour: async () => undefined, tourDays: async () => ({ tours: [], days: [], lines: [] }) },
    });
    const ns = await names(client);
    expect(ns).toEqual(expect.arrayContaining(["list_actions", "run_action", "get_quote_for_edit", "get_tour_for_edit", "search_catalog", "price_sheet", "find_tour_days", "set_quote_services", "list_items"]));
    const la = JSON.parse(((await client.callTool({ name: "list_actions", arguments: { action: "update_request" } })).content as { text: string }[])[0].text);
    expect(la.actions[0].fields.some((f: { name: string }) => f.name === "customerName")).toBe(true);
    const r = await client.callTool({ name: "run_action", arguments: { action: "add_ops_log", args: { bookingId: "b" }, fields: { content: "x" } } });
    expect(r.isError).toBeFalsy();
    expect(seen).toEqual([{ action: "add_ops_log", args: { bookingId: "b" }, fields: { content: "x" } }]);
    expect(calls.at(-1)?.tool).toBe("run_action:add_ops_log");
    expect(await names((await connect()).client)).not.toContain("run_action");
  });

  it("send_team_email chỉ khai báo khi được Ghi và có bộ gửi thư", async () => {
    const mail: McpServerOpts["mail"] = { config: () => ({ mode: "log", domains: [] }), deliver: async () => ({ status: "LOGGED" }) };
    const tx: Tx = async () => { throw new Error("không gọi"); };
    expect(await names((await connect({ tx, mail })).client)).toContain("send_team_email");
    expect(await names((await connect({ mail })).client)).not.toContain("send_team_email");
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
