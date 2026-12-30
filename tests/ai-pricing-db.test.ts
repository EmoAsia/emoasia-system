import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Nút AI tính giá: vòng gọi công cụ + bản nháp tạm trên PGlite, Claude API trả lời theo kịch bản */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
const api = vi.hoisted(() => ({ create: undefined as unknown as (p: Record<string, unknown>) => unknown, sent: [] as Record<string, unknown>[] }));
vi.mock("@anthropic-ai/sdk", async (orig) => {
  const real = (await orig<typeof import("@anthropic-ai/sdk")>()).default;
  return { default: Object.assign(function () { return { messages: { create: async (p: Record<string, unknown>) => { api.sent.push(structuredClone(p)); return api.create(p); } } }; }, {
    APIError: real.APIError, APIConnectionTimeoutError: real.APIConnectionTimeoutError, RateLimitError: real.RateLimitError, AuthenticationError: real.AuthenticationError,
    PermissionDeniedError: real.PermissionDeniedError, BadRequestError: real.BadRequestError,
  }) };
});
import Anthropic from "@anthropic-ai/sdk";
import { aiSuggestServices, type ServiceAiDraft } from "@/app/actions/quote-ai";
import { citiesData } from "@/lib/data/cities";
import { dbWithCatalog, quoteParts } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { runAction } from "@/lib/mcp/actions";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
type Block = { type: string; [k: string]: unknown };
const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 5, output_tokens_details: { thinking_tokens: 2 } };
const use = (name: string, input: unknown, id = name): Block => ({ type: "tool_use", id, name, input });
const reply = (content: Block[], stop_reason = "tool_use") => ({ content, stop_reason, usage });
/** Kết quả công cụ gửi lại AI ở lượt thứ n */
const results = (n: number) => { const m = api.sent[n].messages as { role: string; content: Block[] }[]; return m[m.length - 1].content; };
const script = (...steps: (() => unknown)[]) => { let i = 0; api.create = () => steps[i++](); };

let admin: string, quoteId: string, draft: ServiceAiDraft, hotel: string, car: { id: string; name: string }, ticket: string;
const ask = (d: ServiceAiDraft = draft) => actAs(admin, () => aiSuggestServices(quoteId, d));

beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  const q = (await sql()).query;
  await q("UPDATE app.setting SET value = jsonb_set(jsonb_set(value, '{features,aiAssist}', 'true'), '{features,quotes}', 'true')");
  const d = await dbWithCatalog();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  const requestId = await insertRow(q, "request", { customerName: "Ms. Button", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax: 4, days: 3, travelStart: "2028-05-08", customerNotes: "Hotel 4*, call 0912345678" });
  await runAction(admin, d, "https://x", { action: "create_quote", args: { requestId } });
  quoteId = (await dbWithCatalog()).quotes.find((x) => x.requestId === requestId)!.id;
  const hn = (await citiesData()).find((x) => x.code === "HANOI")!;
  const add = async (name: string, category: string, unit: string, cost: number, more = {}) => {
    const id = await insertRow(q, "product", { name, category, unit, region: hn.region, active: true, cityIds: [hn.id], quoteSort: 1, ...more });
    await insertRow(q, "product_price", { productId: id, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost, currency: "VND" });
    return id;
  };
  hotel = await add("Quagga Hotel — Deluxe", "HOTEL", "ROOM_NIGHT", 1_000_000, { quoteSort: null });
  ticket = await add("Vé Quagga", "TICKET", "TICKET", 50_000);
  car = { id: await add("Tuyến Quagga", "SURCHARGE", "ITEM", 700_000), name: "Tuyến Quagga" };
  const { quoteLines } = await quoteParts([quoteId]);
  draft = {
    adults: 4, children: 0, infants: 0, startDate: "2028-05-08",
    days: [1, 2, 3].map((dayNo) => ({ dayNo, title: `Hanoi day ${dayNo}`, meals: "", overnight: "", cityId: hn.id, destCityIds: [], descriptionEn: "Stay at Quagga Hotel", imageUrl: "" })),
    lines: [...quoteLines.map((l, i) => ({
      dayNo: l.dayNo ?? null, sort: i, productId: l.productId ?? null, category: l.category, name: l.name, unit: l.unit, unitCost: l.unitCost, costManual: false, quantity: l.quantity, times: l.times, perPax: l.perPax ?? null, km: l.km ?? null, note: "",
    })), { dayNo: 1, sort: 99, productId: car.id, category: "SURCHARGE" as const, name: car.name, unit: "ITEM" as const, unitCost: 700_000, costManual: false, quantity: 1, times: 1, perPax: null, km: null, note: "" }],
  };
}, 120_000);
beforeEach(() => { api.sent = []; });

describe("AI tính giá", () => {
  it("tra phòng → chọn → sửa lỗi → kết thúc; trả dòng mới để duyệt, không ghi vào báo giá, không đụng dòng sales đã chọn", async () => {
    const before = JSON.stringify(await quoteParts([quoteId]));
    script(
      () => reply([use("find_rooms", { query: "Quagga Hotel" })]),
      () => reply([use("set_quote_services", { add: [{ ref: hotel, days: [1, 2] }, { ref: ticket, days: [9] }] }, "s1"), use("set_quote_services", { remove: [{ ref: car.id }] }, "s2"), use("set_quote_services", { nope: 1, add: [{ ref: "x" }] }, "s3")]),
      () => reply([use("set_quote_services", { add: [{ ref: hotel, days: [1, 2] }, { ref: ticket, days: [2] }, { ref: car.id, days: [1], quantity: 9 }], custom: [{ name: "Show lạ", category: "TICKET", days: [2] }] })]),
      () => reply([use("finish", { assumptions: ["Ngày 1: chọn phòng Deluxe"], questions: ["Ngày 2: giá Show lạ?"] })]),
    );
    const r = await ask();
    expect(r.error).toBeUndefined();
    expect(r.picks!.map((p) => [p.name, p.days, p.cost, !!p.noPrice])).toEqual([
      ["Quagga Hotel — Deluxe", [1, 2], 4_000_000, false], ["Vé Quagga", [2], 200_000, false], ["Show lạ", [2], 0, true],
    ]);
    expect(r.picks!.find((p) => p.name === "Show lạ")!.lines[0].quantity).toBe(4);
    expect(r).toMatchObject({ assumptions: ["Ngày 1: chọn phòng Deluxe"], questions: ["Ngày 2: giá Show lạ?"] });
    expect(r.partial).toBeUndefined();
    // Lượt đầu có bảng giá, chương trình, yêu cầu khách (che số điện thoại)
    const first = JSON.stringify(api.sent[0].messages);
    expect(first).toContain("Vé Quagga");
    expect(first).toContain("Hotel 4*");
    expect(first).not.toContain("0912345678");
    expect(JSON.stringify(results(1))).toContain("1000000");
    // Ngày sai, bỏ dòng của sales, tham số sai: trả lỗi cho AI, đủ kết quả cho mọi lần gọi
    expect(results(2).map((x) => [x.tool_use_id, x.is_error])).toEqual([["s1", true], ["s2", true], ["s3", true]]);
    expect(String(results(2)[1].content)).toContain("sales đã chọn");
    expect(JSON.stringify(await quoteParts([quoteId]))).toBe(before);
    const [log] = await (await sql()).query<{ detail: Record<string, unknown> }>("SELECT detail FROM app.audit_log WHERE action = 'quote_ai_services' ORDER BY created_at DESC LIMIT 1");
    expect(log.detail).toMatchObject({ turns: 4, input: 620, cached: 200, output: 40 });
    // Bấm lại, không đổi gì → kết quả cũ, không gọi AI
    api.sent = [];
    expect(await ask()).toMatchObject({ cached: true, questions: ["Ngày 2: giá Show lạ?"] });
    expect(api.sent).toHaveLength(0);
  });
  it("hết giờ sau khi đã chọn được → trả phần đã có, báo chưa đủ và không dùng lại; hỏng ngay lượt đầu → báo lỗi", async () => {
    const d = { ...draft, adults: 2 };
    script(() => reply([use("set_quote_services", { add: [{ ref: ticket, days: [2] }] })]), () => { throw new Anthropic.APIConnectionTimeoutError(); });
    expect(await ask(d)).toMatchObject({ partial: true, picks: [{ name: "Vé Quagga" }] });
    script(() => { throw new Anthropic.APIConnectionTimeoutError(); });
    expect((await ask(d)).error).toContain("thử lại");
    script(() => reply([use("set_quote_services", { add: [] })], "max_tokens"));
    expect((await ask(d)).error).toContain("thử lại");
  });
  it("chương trình chưa có nơi nghỉ → nói rõ, không gọi AI", async () => {
    expect((await ask({ ...draft, days: draft.days.map((x) => ({ ...x, cityId: null })) })).error).toContain("nơi nghỉ");
    expect(api.sent).toHaveLength(0);
  });
});
