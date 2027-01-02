import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import type { User } from "@/lib/domain/types";
import { todayISO } from "@/lib/domain/dates";
import type { ToolCtx } from "@/lib/mcp/tools";
import { ToolError } from "@/lib/mcp/tools";
import { getChat, listLeads, type ChatLoaders } from "@/lib/mcp/chat-tools";
import type { ChatLead } from "@/lib/integrations/leads";
import type { ChatConversationView } from "@/lib/integrations/chat";

/** Tool MCP đọc chat Pancake: quyền như trang Pancake chat, che SĐT / email */
const today = todayISO();
const d = createSeed(today);
const admin = d.users[0];
const mk = (id: string, role: User["role"]): User => ({ ...admin, id, name: id, email: `${id}@x`, role, teams: [] });
const sales = mk("u_sales", "SALES");
const other = mk("u_other", "SALES");
const marketing = mk("u_mkt", "MARKETING");
d.users.push(sales, other, marketing);
const req = { ...d.requests[0], id: "r_chat", code: "REQ-CHAT-1", salesId: sales.id, bookingId: undefined };
d.requests.push(req);

const C1 = "11111111-1111-4111-8111-111111111111"; // chưa gắn, gán cho sales
const C2 = "22222222-2222-4222-8222-222222222222"; // chưa gắn, gán cho người khác
const C3 = "33333333-3333-4333-8333-333333333333"; // gắn request của sales
const assigned: Record<string, string> = { [C1]: sales.id, [C2]: other.id };

const lead = (id: string, name: string, body: string, extra: Partial<ChatLead> = {}): ChatLead => ({
  id, channelName: "Fanpage", externalId: id, type: "INBOX", customerName: name, phone: "0901234567", email: "a@b.com",
  customerMessageCount: 2, status: "NEW", assignees: [{ name: assigned[id] ?? "" } as never], tags: [],
  messages: [{ fromCustomer: true, body, sentAt: "2026-12-14T01:00:00Z", hasAttachment: false }], ...extra,
});
const LEADS = [
  lead(C1, "Guest One", "Hi, call me +63 917 123 4567 or mail guest@mail.com, arriving 2027-04-15"),
  lead(C2, "Guest Two", "Tour Hanoi 5 days?"),
];
const conv = (id: string, requestId?: string): ChatConversationView => ({
  id, externalId: id, type: "INBOX", channelName: "Fanpage", pageId: "p", customerName: "Guest", phone: "0901234567", email: "a@b.com",
  status: requestId ? "LINKED" : "NEW", requestId, awaiting: false, assignees: [], tags: [{ text: "FO3" } as never], tagOptions: [],
  messages: [
    { id: "m1", fromCustomer: true, body: "My number is 0901 234 567", attachments: [], sentAt: "2026-12-14T01:00:00Z" } as never,
    { id: "m2", fromCustomer: false, sentByName: "Staff", body: "Thanks!", attachments: [{ type: "photo", url: "u" }], sentAt: "2026-12-14T01:05:00Z" } as never,
  ],
});
const CONVS = [conv(C1), conv(C2), conv(C3, req.id)];

const L: ChatLoaders = {
  leads: async (f) => LEADS.filter((l) => !f.assignedTo || assigned[l.id] === f.assignedTo),
  conversations: async (f) => CONVS.filter((c) => (f.ids ? f.ids.includes(c.id) : c.requestId === f.requestId)),
  assignedTo: async (id, userId) => assigned[id] === userId,
};
const ctx = (user: User): ToolCtx => ({ user, d, today, baseUrl: "https://app.example.com" });

describe("list_leads", () => {
  it("quản lý thấy mọi hội thoại, sales chỉ hội thoại gán cho mình, marketing bị chặn", async () => {
    expect((await listLeads(ctx(admin), L, {})).total).toBe(2);
    expect((await listLeads(ctx(sales), L, {})).results.map((r) => r.conversationId)).toEqual([C1]);
    await expect(listLeads(ctx(marketing), L, {})).rejects.toBeInstanceOf(ToolError);
  });
  it("total = tổng số hội thoại như số trên tab, không phải số dòng trả về", async () => {
    const counts = async () => ({ NEW: 300, LEAD: 4, LINKED: 5, IGNORED: 7 });
    const out = await listLeads(ctx(admin), { ...L, counts }, { limit: 1 });
    expect(out).toMatchObject({ total: 300, shown: 1 });
    expect((await listLeads(ctx(admin), { ...L, counts }, { status: "DONE" })).total).toBe(9);
  });
  it("che SĐT / email, không trả trường liên hệ", async () => {
    const out = JSON.stringify(await listLeads(ctx(admin), L, {}));
    expect(out).not.toContain("917 123");
    expect(out).not.toContain("guest@mail.com");
    expect(out).not.toContain("0901234567");
    expect(out).toContain("2027-04-15");
    expect(out).toContain("/leads?c=" + C1);
  });
  it("tìm chữ: giao cho DB tìm mọi trạng thái, không tự lọc trong số hội thoại mới nhất", async () => {
    const calls: Parameters<ChatLoaders["leads"]>[0][] = [];
    const found = [lead(C1, "Guest One", "Hi"), lead(C2, "Guest Two", "Hi", { status: "LINKED" })];
    const S: ChatLoaders = { ...L, leads: async (f) => (calls.push(f), found) };
    const ids = async (a: Parameters<typeof listLeads>[2], u = admin) => (await listLeads(ctx(u), S, a)).results.map((r) => r.conversationId);
    expect(await ids({ query: " Guest " })).toEqual([C1, C2]);
    expect(await ids({ query: "Guest", status: "ALL" })).toEqual([C1, C2]);
    expect(await ids({ query: "Guest", status: "NEW" })).toEqual([C1]);
    expect(await ids({ query: "Guest", status: "DONE" })).toEqual([C2]);
    expect(await listLeads(ctx(admin), S, { query: "Guest", limit: 1 })).toMatchObject({ total: 2, shown: 1 });
    await ids({ query: "Guest" }, sales);
    expect(calls[0]).toMatchObject({ q: "Guest", assignedTo: undefined });
    expect(calls.at(-1)).toMatchObject({ q: "Guest", assignedTo: sales.id });
  });
});

describe("get_chat", () => {
  it("chưa có trong app: tìm theo tên ra danh bạ Pancake, pancakeRef thì tải về đọc; Sales chỉ trong phạm vi của mình", async () => {
    const seen: (string | undefined)[] = [];
    const P: ChatLoaders = {
      ...L, leads: async () => [],
      pancake: {
        search: async (_, mine) => { seen.push(mine); return { total: 1, hits: [{ ref: "p_9", name: "Guest Old", type: "INBOX", channelName: "Fanpage", lastAt: "2026-05-02T00:00:00Z" }], coverage: { from: "2026-01-01", done: true } }; },
        open: async (ref, mine) => { seen.push(mine); return ref === "p_9" ? { id: C1 } : { error: "Không đọc được" }; },
      },
    };
    expect(await listLeads(ctx(admin), P, { query: "guest old" })).toMatchObject({ total: 0, onPancake: { total: 1, results: [{ pancakeRef: "p_9" }] } });
    expect((await listLeads(ctx(admin), P, {})).onPancake).toBeUndefined();
    expect(await getChat(ctx(sales), P, { pancakeRef: "p_9" })).toMatchObject({ conversationId: C1 });
    expect(seen).toEqual([undefined, sales.id]);
    await expect(getChat(ctx(admin), P, { pancakeRef: "x" })).rejects.toThrow("Không đọc được");
    await expect(getChat(ctx(marketing), P, { pancakeRef: "p_9" })).rejects.toBeInstanceOf(ToolError);
    await expect(getChat(ctx(other), P, { pancakeRef: "p_9" })).rejects.toBeInstanceOf(ToolError);
  });
  it("chưa có tin cũ: tải từ Pancake rồi đọc lại; đã tải rồi hoặc không có quyền thì không gọi", async () => {
    const old = { id: "m0", fromCustomer: true, body: "Old message", attachments: [], sentAt: "2026-10-01T01:00:00Z" } as never;
    const called: string[] = [];
    let store = conv(C1);
    const H: ChatLoaders = {
      ...L, conversations: async () => [store],
      history: async (v) => { called.push(v.id); store = { ...store, historySyncedAt: "2027-01-01T00:00:00Z", messages: [old, ...store.messages] }; return true; },
    };
    await expect(getChat(ctx(other), H, { conversationId: C1 })).rejects.toBeInstanceOf(ToolError);
    expect(called).toEqual([]);
    expect(await getChat(ctx(sales), H, { conversationId: C1 })).toMatchObject({ totalMessages: 3, tags: ["FO3"] });
    await getChat(ctx(sales), H, { conversationId: C1 });
    expect(called).toEqual([C1]);
  });
  it("sales xem được hội thoại gán cho mình và chat của request mình; không xem hội thoại người khác", async () => {
    const v = (await getChat(ctx(sales), L, { conversationId: C1 })) as { messages: { text?: string }[] };
    expect(v.messages).toHaveLength(2);
    await expect(getChat(ctx(sales), L, { conversationId: C2 })).rejects.toBeInstanceOf(ToolError);
    const byReq = (await getChat(ctx(sales), L, { requestIdOrCode: "req-chat-1" })) as { conversations: unknown[] };
    expect(byReq.conversations).toHaveLength(1);
    await expect(getChat(ctx(other), L, { conversationId: C3 })).rejects.toBeInstanceOf(ToolError);
  });
  it("che SĐT trong tin, giới hạn số tin", async () => {
    const v = await getChat(ctx(admin), L, { conversationId: C1, maxMessages: 1 });
    const out = JSON.stringify(v);
    expect(out).not.toContain("0901");
    expect((v as { messages: unknown[] }).messages).toHaveLength(1);
  });
});
