import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Báo giá trọn chuỗi: request → chương trình → tính giá → tin nháp trên PGlite, Claude API trả lời theo kịch bản */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "app.test"]]), cookies: async () => new Map() }));
const bg = vi.hoisted(() => ({ jobs: [] as (() => Promise<unknown>)[] }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (f: () => Promise<unknown>) => { bg.jobs.push(f); } }));
const api = vi.hoisted(() => ({ parse: [] as ((p: Record<string, unknown>) => unknown)[], create: [] as (() => unknown)[], sent: [] as Record<string, unknown>[] }));
vi.mock("@anthropic-ai/sdk", async (orig) => {
  const real = (await orig<typeof import("@anthropic-ai/sdk")>()).default;
  return { default: Object.assign(function () {
    return { messages: {
      create: async (p: Record<string, unknown>) => { api.sent.push(structuredClone(p)); return api.create.shift()!(); },
      parse: async (p: Record<string, unknown>) => { api.sent.push({ system: p.system, messages: p.messages }); return { stop_reason: "end_turn", parsed_output: api.parse.shift()!(p), usage: { input_tokens: 10, output_tokens: 5 } }; },
    } };
  }, { APIError: real.APIError, APIConnectionTimeoutError: real.APIConnectionTimeoutError, RateLimitError: real.RateLimitError, AuthenticationError: real.AuthenticationError, PermissionDeniedError: real.PermissionDeniedError, BadRequestError: real.BadRequestError }) };
});
import { aiQuoteStatus, redraftAiQuote, sendAiQuote, startAiQuote, stopAiQuote } from "@/app/actions/ai-quote";
import { citiesData } from "@/lib/data/cities";
import { dbWithCatalog, quoteParts } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
const use = (name: string, input: unknown) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: name, name, input }], usage: { input_tokens: 1, output_tokens: 1 } });
let admin: string, hotel: string, ticket: string;
const as = <T,>(f: () => Promise<T>) => actAs(admin, f);
const newRequest = async (more = {}) => insertRow((await sql()).query, "request", { customerName: "Ms. Chain", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax: 4, days: 3, travelStart: "2028-05-08", customerNotes: "Hanoi only, budget 400 usd", ...more });
const runJobs = async () => { for (const j of bg.jobs.splice(0)) await j(); };
/** AI không thấy tour mẫu nào hợp → tự soạn 3 ngày Hà Nội */
const program = () => [
  () => ({ days: [{ from: "blank", tour: null, dayNo: null }, { from: "blank", tour: null, dayNo: null }, { from: "blank", tour: null, dayNo: null }], baseTour: null, note: null }),
  () => ({ days: [1, 2, 3].map((dayNo) => ({ dayNo, title: `Hanoi day ${dayNo}`, cityCode: dayNo < 3 ? "HANOI" : null, meals: dayNo > 1 ? "B" : "", content: "Walk the Old Quarter." })), programTitle: "3-Day Hanoi", intro: null }),
];
const pricing = () => [
  () => use("set_quote_services", { add: [{ ref: hotel, days: [1, 2] }, { ref: ticket, days: [2] }] }),
  () => use("finish", { assumptions: ["Ngày 1: phòng Deluxe"], questions: ["Quokka Hotel được không?"] }),
];

beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = "test";
  const q = (await sql()).query;
  await q("UPDATE app.setting SET value = jsonb_set(jsonb_set(jsonb_set(value, '{features,aiAssist}', 'true'), '{features,aiQuote}', 'true'), '{features,quotes}', 'true')");
  admin = (await dbWithCatalog()).users.find((u) => u.role === "ADMIN")!.id;
  const hn = (await citiesData()).find((x) => x.code === "HANOI")!;
  const add = async (name: string, category: string, unit: string, cost: number, quoteSort: number | null) => {
    const id = await insertRow(q, "product", { name, category, unit, region: hn.region, active: true, cityIds: [hn.id], quoteSort });
    await insertRow(q, "product_price", { productId: id, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost, currency: "VND" });
    return id;
  };
  hotel = await add("Quokka Hotel — Deluxe", "HOTEL", "ROOM_NIGHT", 1_000_000, null);
  ticket = await add("Vé Quokka", "TICKET", "TICKET", 50_000, 1);
}, 120_000);
beforeEach(() => { api.sent = []; api.parse = []; api.create = []; bg.jobs = []; });

describe("báo giá bằng AI trọn chuỗi", () => {
  it("chạy ngầm tới bản nháp có chương trình, giá và tin; gửi thì kèm link và khoá bản", async () => {
    const id = await newRequest();
    let price = 0;
    api.parse = [...program(), (p) => {
      const text = (p.messages as { content: string }[])[0].content;
      price = Number(/USD ([\d,]+) per adult/.exec(text)![1].replace(/,/g, ""));
      expect(text).toMatch(/Quokka Hotel — Deluxe.*, 2 night\(s\)/);
      return { reply: `Hi! USD ${price} per adult. Fits your 400 USD budget.` };
    }];
    api.create = pricing();
    expect(await as(() => startAiQuote(id, { childAges: [6, 2] }))).toEqual({ ok: true });
    expect((await as(() => aiQuoteStatus(id))).run).toMatchObject({ status: "RUNNING", step: 1 });
    // Bấm lần hai khi đang chạy không tạo thêm báo giá
    expect((await as(() => startAiQuote(id))).error).toMatch(/đang được báo giá/);
    await runJobs();
    const { run } = await as(() => aiQuoteStatus(id));
    expect(run).toMatchObject({ status: "DONE", step: 3, stale: false, assumptions: ["Ngày 1: phòng Deluxe"] });
    expect(run!.questions).toEqual(expect.arrayContaining(["Quokka Hotel được không?", expect.stringContaining("AI tự soạn")]));
    expect(run!.quote).toMatchObject({ revision: 1, draft: true, price: { currency: "USD", adult: price } });
    expect(run!.quote!.days.map((x) => x.title)).toEqual(["Hanoi day 1", "Hanoi day 2", "Hanoi day 3"]);
    const q = (await dbWithCatalog()).quotes.find((x) => x.requestId === id)!;
    expect(q).toMatchObject({ adults: 2, children: 1, infants: 1, status: "DRAFT" });
    const { quoteLines } = await quoteParts([q.id]);
    expect(quoteLines.filter((l) => l.productId === hotel).map((l) => [l.dayNo, l.times])).toEqual([[1, 2]]);
    const [note] = await (await sql()).query<{ text: string }>("SELECT text FROM app.notification WHERE request_id = $1 AND kind = 'SYSTEM'", [id]);
    expect(note.text).toContain("đã xong");

    // Chép tin: kèm link, khoá bản; tin vẫn giữ vì chưa chắc đã dán gửi
    const sent = await as(() => sendAiQuote(run!.id, run!.message!, { lock: true, via: "COPY" }));
    expect(sent.text).toMatch(/budget\.\n\nhttps:\/\/app\.test\/p\/\S+$/);
    expect((await as(() => aiQuoteStatus(id))).run).toMatchObject({ quote: { draft: false }, message: run!.message });
    expect((await dbWithCatalog()).requests.find((x) => x.id === id)!.status).toBe("QUOTED");
  });

  it("báo giá đổi giá sau đó thì báo tin không khớp, soạn lại theo giá mới", async () => {
    const id = await newRequest();
    const seen: string[] = [], say = (reply: string) => (p: Record<string, unknown>) => { seen.push((p.messages as { content: string }[])[0].content); return { reply }; };
    api.parse = [...program(), say("Hi"), say("Hi again"), say("Third")];
    api.create = pricing();
    await as(() => startAiQuote(id));
    await runJobs();
    const q = (await dbWithCatalog()).quotes.find((x) => x.requestId === id)!;
    await (await sql()).query("UPDATE app.quote SET margin_land = margin_land + 30 WHERE id = $1", [q.id]);
    const before = (await as(() => aiQuoteStatus(id))).run!;
    expect(before.stale).toBe(true);
    expect((await as(() => redraftAiQuote(before.id))).run).toMatchObject({ stale: false, message: "Hi again" });
    // Giá đổi: không đưa tin cũ; giá giữ nguyên mà soạn lại: muốn cách viết khác
    expect((await as(() => redraftAiQuote(before.id))).run).toMatchObject({ message: "Third" });
    expect(seen.map((x) => /<previous_draft>\n(.*)\n/.exec(x)?.[1])).toEqual([undefined, undefined, "Hi again"]);
  });

  it("cờ riêng: tắt thì không chạy được dù aiAssist còn bật; bật lại là dùng tiếp", async () => {
    const id = await newRequest({}), q = (await sql()).query, flag = (on: boolean) => q(`UPDATE app.setting SET value = jsonb_set(value, '{features,aiQuote}', '${on}')`);
    await flag(false);
    expect((await as(() => startAiQuote(id))).error).toMatch(/đang tắt/);
    await flag(true);
    expect((await as(() => startAiQuote(id))).error ?? "").not.toMatch(/đang tắt/);
  });
  it("thiếu thông tin thì không chạy; bấm Dừng thì không làm tiếp; dịch vụ chưa có giá thì tin không ghi số tiền", async () => {
    expect((await as(async () => startAiQuote(await newRequest({ travelStart: null, days: null })))).error).toBe("Chưa báo giá được, thiếu ngày đến, số ngày hoặc tour mẫu");
    expect((await as(async () => startAiQuote(await newRequest({ pax: 2 }), { childAges: [5, 3] }))).error).toMatch(/nhiều hơn số trẻ/);
    const stopped = await newRequest();
    api.parse = program();
    await as(() => startAiQuote(stopped));
    await as(async () => stopAiQuote((await aiQuoteStatus(stopped)).run!.id));
    await runJobs();
    expect((await as(() => aiQuoteStatus(stopped))).run).toMatchObject({ status: "STOPPED" });

    const free = await newRequest();
    api.parse = [...program(), (p) => { expect((p.messages as { content: string }[])[0].content).toContain("Price: not ready"); return { reply: "We are confirming the price." }; }];
    api.create = [() => use("set_quote_services", { add: [{ ref: hotel, days: [1, 2] }], custom: [{ name: "Show lạ", category: "TICKET", days: [2] }, { name: "Vé bay", category: "FLIGHT", days: [2] }] }), () => use("finish", { assumptions: [], questions: [] })];
    await as(() => startAiQuote(free));
    await runJobs();
    const { run } = await as(() => aiQuoteStatus(free));
    expect(run).toMatchObject({ status: "DONE", incomplete: true });
    expect(run!.questions.some((x) => x.includes("Show lạ"))).toBe(true);
    // Vé bay 0đ: bỏ khỏi báo giá, hỏi sales, không tính là thiếu giá
    expect(run!.questions[0]).toMatch(/Vé máy bay nội địa/);
    expect(run!.questions.some((x) => /CHƯA CÓ GIÁ.*Vé bay/.test(x))).toBe(false);
  });

  it("ngày chép từ tour mẫu: AI sửa câu chữ cho hợp khách, giữ nơi nghỉ; hỏng lượt sửa thì vẫn ra báo giá", async () => {
    const plan = () => ({ days: [{ from: "tour", tour: "T1", dayNo: 1 }, { from: "tour", tour: "T1", dayNo: 2 }, { from: "tour", tour: "T1", dayNo: 4 }], baseTour: "T1", note: "Xem ngày 2 của T1" });
    const run = async (days: () => unknown) => {
      const id = await newRequest();
      api.parse = [plan, days, () => ({ reply: "Hi" })];
      api.create = [() => use("finish", { assumptions: [], questions: [] })];
      await as(() => startAiQuote(id));
      await runJobs();
      return { run: (await as(() => aiQuoteStatus(id))).run!, parts: await quoteParts([(await dbWithCatalog()).quotes.find((x) => x.requestId === id)!.id]) };
    };
    const a = await run(() => ({ days: [{ dayNo: 2, title: "Private Day", cityCode: "SAPA", meals: "B", content: "Your own guide and car." }], programTitle: "3-Day Private Tour", intro: "Welcome." }));
    expect(a.run.status).toBe("DONE");
    expect(a.run.assumptions[0]).toMatch(/Ngày 2: AI sửa câu chữ/);
    expect(a.run.questions[0]).not.toMatch(/T1/);
    const days = a.parts.quoteDays.sort((x, y) => x.dayNo - y.dayNo);
    expect(days[1]).toMatchObject({ title: "Private Day", descriptionEn: "Your own guide and car." });
    expect((await dbWithCatalog()).quotes.some((q) => q.title === "3-Day Private Tour" && q.introEn === "Welcome.")).toBe(true);
    const b = await run(() => { throw new Error("overloaded"); });
    expect(b.run.status).toBe("DONE");
    expect(b.run.questions.some((x) => /chưa rà được câu chữ/.test(x))).toBe(true);
    expect(b.parts.quoteDays.find((x) => x.dayNo === 2)!.cityId).toBe(days[1].cityId);
  });

  it("hoạt động phụ chưa có giá, khách không yêu cầu: bỏ cả giá lẫn câu chữ và báo sales; không sửa được chữ thì giữ", async () => {
    const run = async (rewrite: () => unknown, customName = "Lớp làm bánh") => {
      const id = await newRequest();
      const last = { text: "" };
      api.parse = [...program(), rewrite, (p) => { last.text = (p.messages as { content: string }[])[0].content; return { reply: "Hi" }; }];
      api.create = [
        () => use("set_quote_services", { add: [{ ref: hotel, days: [1, 2] }, { ref: ticket, days: [2] }], custom: [{ name: customName, category: "TICKET", days: [2] }] }),
        () => use("finish", { assumptions: [], questions: [], extras: [customName] }),
      ];
      await as(() => startAiQuote(id));
      await runJobs();
      const q = (await dbWithCatalog()).quotes.find((x) => x.requestId === id)!;
      return { run: (await as(() => aiQuoteStatus(id))).run!, parts: await quoteParts([q.id]), text: last.text };
    };
    const a = await run(() => ({ days: [{ dayNo: 2, title: "Hanoi walk", cityCode: "HANOI", meals: "B", content: "Old Quarter only." }, { dayNo: 1, title: "Không được đổi", cityCode: "HANOI", meals: "", content: "x" }], programTitle: null, intro: null }));
    expect(a.run).toMatchObject({ status: "DONE", incomplete: false });
    expect(a.run.questions.some((x) => /Đã bỏ khỏi chương trình.*Lớp làm bánh \(ngày 2\)/.test(x))).toBe(true);
    expect(a.parts.quoteLines.some((l) => l.name === "Lớp làm bánh")).toBe(false);
    expect(a.parts.quoteDays.find((x) => x.dayNo === 2)).toMatchObject({ title: "Hanoi walk", descriptionEn: "Old Quarter only." });
    expect(a.parts.quoteDays.find((x) => x.dayNo === 1)!.title).toBe("Hanoi day 1");
    expect(a.text).toMatch(/Price: USD/);

    const b = await run(() => ({ days: [], programTitle: null, intro: null }));
    expect(b.run).toMatchObject({ status: "DONE", incomplete: true });
    expect(b.parts.quoteLines.some((l) => l.name === "Lớp làm bánh")).toBe(true);
  });
});
