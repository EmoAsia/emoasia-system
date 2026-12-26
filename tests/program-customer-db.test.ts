import { beforeAll, describe, expect, it, vi } from "vitest";

/** Chương trình gửi khách: khách nhắn / xác nhận từ link, kiểm trước khi gửi, tour mẫu tạo – đưa vào dùng – xoá, mẫu tin */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { askProgramChange, confirmProgram } from "@/app/actions/program";
import { saveTemplate } from "@/app/actions/messages";
import { createQuote, createQuoteFrom, saveQuote, sendQuote, shareQuote } from "@/app/actions/quotes";
import { createTour, deleteTour, duplicateTour, saveQuoteAsTour, saveTour } from "@/app/actions/tours";
import { db, dbWithCatalog } from "@/lib/data/repo";
import { DEMO_TOKENS } from "@/lib/data/seed";
import { sql } from "@/lib/data/sql";
import { tourDetail, toursData } from "@/lib/data/tours";
import { addDays, todayISO } from "@/lib/domain/dates";
import { programStatus } from "@/lib/domain/program-state";
import { quoteTrip } from "@/lib/domain/quote-owner";
import { quoteForEdit, tourForEdit } from "@/lib/mcp/edit-data";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

vi.setConfig({ testTimeout: 60_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
let admin = "", req = "", quote = "", token = "";
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const redirected = async (fn: () => Promise<unknown>): Promise<string> => { try { return JSON.stringify(await as(fn)); } catch (e) { return String((e as Error).message).replace("REDIRECT ", ""); } };
const get = async () => (await db()).quotes.find((x) => x.id === quote)!;
const editInput = async (id: string) => { const d = await dbWithCatalog(); return (await quoteForEdit({ d, user: d.users.find((u) => u.id === admin)!, baseUrl: "" } as never, id)).input; };
const notes = async () => q<{ body: string; author_id: string | null; request_id: string | null; booking_id: string | null }>("SELECT body, author_id, request_id, booking_id FROM app.internal_note WHERE author_id IS NULL ORDER BY created_at");

beforeAll(async () => {
  await q(`UPDATE app.setting SET value = jsonb_set(value, '{features}', coalesce(value->'features', '{}'::jsonb) || '{"quotes": true}') WHERE id = 1`);
  const d = await dbq();
  admin = d.users.find((u) => u.role === "ADMIN")!.id;
  const src = d.quotes.find((x) => x.requestId && !x.bookingId && d.quoteLines.some((l) => l.quoteId === x.id && l.category === "HOTEL"))!;
  req = d.requests.find((r) => !r.bookingId && r.salesId && r.id !== src.requestId && !d.quotes.some((x) => x.requestId === r.id))!.id;
  await q("UPDATE app.request SET status = 'CONTACTED', travel_start = '2027-03-10', pax = 2, next_follow_up_at = '2099-01-01' WHERE id = $1", [req]);
  await redirected(() => createQuote({ requestId: req }, undefined, "CATALOG", undefined, { otherId: src.id }));
  quote = (await db()).quotes.find((x) => x.requestId === req)!.id;
  await q("DELETE FROM app.internal_note WHERE author_id IS NULL").catch(() => undefined);
}, 120_000);

describe("lưu và gửi", () => {
  it("mục Bao gồm chỉ có tiêu đề, phần sửa / ẩn dòng tự sinh lưu được; chính sách thiếu nội dung thì báo", async () => {
    const input = await editInput(quote);
    const blocks = [
      { kind: "INCLUDED", title: "Airport pick-up with name board", bodyEn: "", sort: 0 },
      { kind: "INCLUDED", title: "Water", bodyEn: "", sort: 1, autoKey: "WATER", hidden: true },
      { kind: "POLICY", title: "Cancellation", bodyEn: "Free until 30 days before arrival", sort: 2 },
    ];
    expect(await as(() => saveQuote(quote, { ...input, blocks: [...blocks, { kind: "POLICY", title: "Children", bodyEn: "", sort: 3 }] } as never))).toHaveProperty("error");
    expect(await as(() => saveQuote(quote, { ...input, blocks } as never))).toMatchObject({ ok: true });
    const rows = (await dbq()).quoteBlocks.filter((b) => b.quoteId === quote);
    expect(rows.map((b) => [b.kind, b.title, b.bodyEn, b.autoKey ?? null, !!b.hidden]).sort()).toEqual([
      ["INCLUDED", "Airport pick-up with name board", "", null, false], ["INCLUDED", "Water", "", "WATER", true], ["POLICY", "Cancellation", "Free until 30 days before arrival", null, false],
    ]);
  });
  it("ngày cuối: giữ thành phố, bỏ chữ nơi nghỉ đêm (trừ khi có khách sạn phủ đêm đó)", async () => {
    const input = await editInput(quote);
    const last = Math.max(...input.days.map((x) => x.dayNo));
    const city = input.days.find((x) => x.cityId)!.cityId;
    expect(await as(() => saveQuote(quote, { ...input, days: input.days.map((x) => ({ ...x, cityId: city })) } as never))).toMatchObject({ ok: true });
    const d = (await dbq()).quoteDays.filter((x) => x.quoteId === quote).sort((a, b) => a.dayNo - b.dayNo);
    expect(d.at(-1)).toMatchObject({ dayNo: last, cityId: city });
    expect([d.at(-1)!.overnight ?? null, !!d[0].overnight]).toEqual([null, true]);
  });
  it("người khác vừa lưu: trả về stale để màn soạn dừng tự lưu", async () => {
    expect(await as(async () => saveQuote(quote, { ...(await editInput(quote)), updatedAt: "2020-01-01T00:00:00.000Z" } as never))).toMatchObject({ stale: true });
  });
  it("hạn hiệu lực đã qua thì không gửi được", async () => {
    await q("UPDATE app.quote SET valid_until = $2 WHERE id = $1", [quote, addDays(todayISO(), -1)]);
    expect((await as(() => sendQuote(quote))).error).toMatch(/Hiệu lực đến .* đã qua/);
    await q("UPDATE app.quote SET valid_until = NULL WHERE id = $1", [quote]);
    expect(await as(() => sendQuote(quote))).toEqual({ ok: true });
    token = ((await as(() => shareQuote(quote))) as { token: string }).token;
  });
});

describe("khách nhắn từ link chương trình", () => {
  const state = async () => programStatus(await db(), await get(), todayISO()).state;
  it("Request changes: Internal note không có tác giả, báo sales, follow-up về hôm nay", async () => {
    await q("UPDATE app.request SET next_follow_up_at = '2099-01-01' WHERE id = $1", [req]);
    expect(await askProgramChange({ token, message: "Could we stay one more night in Hanoi?" })).toEqual({ ok: true });
    expect((await notes()).at(-1)).toMatchObject({ author_id: null, request_id: req, body: "Khách xin sửa RV1: Could we stay one more night in Hanoi?" });
    const r = (await db()).requests.find((x) => x.id === req)!;
    expect(r.nextFollowUpAt).toBe(todayISO());
    const [n] = await q<{ user_id: string; text: string }>("SELECT user_id, text FROM app.notification WHERE kind = 'QUOTE_MESSAGE' AND quote_id = $1", [quote]);
    expect(n).toMatchObject({ user_id: r.salesId, text: "Khách xin sửa chương trình RV1" });
  });
  it("hết hạn: không xác nhận được nhưng xin báo lại giá được", async () => {
    await q("UPDATE app.quote SET valid_until = $2 WHERE id = $1", [quote, addDays(todayISO(), -1)]);
    expect(await state()).toBe("EXPIRED");
    expect((await confirmProgram({ token, name: "Emma" })).error).toMatch(/expired/);
    expect(await askProgramChange({ token, message: "Please update the price" })).toEqual({ ok: true });
    expect((await notes()).at(-1)!.body).toBe("Khách xin báo lại giá RV1: Please update the price");
    await q("UPDATE app.quote SET valid_until = NULL WHERE id = $1", [quote]);
  });
  it("xác nhận kèm lời nhắn: ghi Internal note, trạng thái Đã xác nhận (chưa cọc)", async () => {
    expect(await state()).toBe("OPEN");
    expect(await confirmProgram({ token, name: "Emma", note: "1 twin room, vegetarian" })).toEqual({ ok: true });
    expect((await notes()).at(-1)!.body).toBe("Khách xác nhận RV1: 1 twin room, vegetarian");
    // Sales đọc được lời nhắn ngay ở thông báo
    expect(await q("SELECT i.body FROM app.notification n JOIN app.internal_note i ON i.id = n.note_id WHERE n.kind = 'QUOTE_CONFIRMED' AND n.quote_id = $1", [quote])).toEqual([{ body: "Khách xác nhận RV1: 1 twin room, vegetarian" }]);
    expect(await state()).toBe("CONFIRMED");
  });
  it("chặn gửi liên tục: quá 10 tin trong 24 giờ", async () => {
    const rs = [];
    for (let i = 0; i < 9; i++) rs.push(await askProgramChange({ token, message: `msg ${i}` }));
    expect(rs.filter((x) => x.ok)).toHaveLength(7); // 3 tin ở các ca trên
    expect(rs.at(-1)!.error).toMatch(/several messages/);
  });
  it("có booking: cọc sales báo chưa xác nhận = CONFIRMED, tiền đã về = BOOKED; dời ngày thì hỏi xác nhận lại", async () => {
    let d = await db();
    const y = d.quotes.find((x) => x.shareToken === DEMO_TOKENS.confirmedTrip)!;
    const b = quoteTrip(d, y).b!;
    const st = (x = d, rv = y) => programStatus(x, rv, todayISO()).state;
    await q("UPDATE app.fin_txn SET needs_confirm = true WHERE kind = 'CUSTOMER_IN' AND booking_id = $1", [b.id]);
    d = await db();
    expect(st()).toBe("CONFIRMED");
    await q("UPDATE app.fin_txn SET needs_confirm = false WHERE kind = 'CUSTOMER_IN' AND booking_id = $1", [b.id]);
    d = await db();
    expect(st()).toBe("BOOKED");
    expect(st({ ...d, bookings: d.bookings.map((x) => (x.id === b.id ? { ...x, status: "CANCELLED" as const } : x)) })).toBe("CANCELLED");
    expect(st(d, { ...y, customerConfirmedAt: undefined, datesChangedAt: "2026-12-01T00:00:00.000Z", validUntil: "2020-01-01" })).toBe("RECONFIRM");
    expect(st({ ...d, quotes: [...d.quotes, { ...y, id: "newer", revision: y.revision + 1, status: "SENT" as const }] })).toBe("REPLACED");
    // Link chào giá cũ của request (đã bỏ) dẫn khách sang bản của booking
    const old = d.quotes.find((x) => x.shareToken === DEMO_TOKENS.quoteRv1)!;
    expect(programStatus(d, old, todayISO())).toMatchObject({ state: "REPLACED", newer: { id: y.id } });
  });
});

describe("tour mẫu", () => {
  const input = async (id: string) => { const d = await dbWithCatalog(); return tourForEdit({ d, user: d.users.find((u) => u.id === admin)!, baseUrl: "" } as never, (await tourDetail(id)) as never, id).input; };
  it("tạo mới chưa đưa vào dùng; thiếu tên / ngày / dịch vụ thì chưa dùng được; tên trống giữ tên cũ; xoá được khi chưa ai dùng", async () => {
    const id = (await redirected(() => createTour())).split("/").at(-1)!;
    expect((await toursData()).tours.find((t) => t.id === id)).toMatchObject({ name: "Tour mới", active: false });
    const v = await input(id);
    expect((await as(() => saveTour(id, { ...v, active: true } as never))).error).toMatch(/tên tour, tiêu đề ít nhất 1 ngày, dịch vụ/);
    const ok = await as(() => saveTour(id, { ...v, name: "Sapa Trek", active: true, days: [{ dayNo: 1, title: "Sapa" }], lines: [{ sort: 0, category: "GUIDE", name: "Guide", unit: "DAY", unitCost: 1 }] } as never));
    expect(ok).toMatchObject({ ok: true });
    expect(await as(() => saveTour(id, { ...v, name: "  ", active: true, updatedAt: ok.updatedAt! } as never))).toMatchObject({ ok: true });
    expect((await toursData()).tours.find((t) => t.id === id)).toMatchObject({ name: "Sapa Trek", active: true });
    const copy = (await redirected(() => duplicateTour(id))).split("/").at(-1)!;
    expect((await toursData()).tours.find((t) => t.id === copy)?.active).toBe(false);
    expect(await redirected(() => deleteTour(copy))).toBe("/tours");
    await q("UPDATE app.request SET tour_product_id = $2 WHERE id = $1", [req, id]);
    expect(await redirected(() => deleteTour(id))).toMatch(/1 request, 0 báo giá/);
    expect((await toursData()).tours.some((t) => t.id === id)).toBe(true);
    expect((await toursData()).tours.some((t) => t.id === copy)).toBe(false);
  });
});

describe("chép giữa các chuyến", () => {
  it("Lưu làm tour mẫu: bỏ lời chào và tên khách, ngày còn nhắc tên thì ghi vào ghi chú nội bộ của tour", async () => {
    const [{ name }] = await q<{ name: string }>("SELECT customer_name AS name FROM app.request WHERE id = $1", [req]);
    await q("UPDATE app.request SET customer_name = 'Mr. Bob Zane' WHERE id = $1", [req]);
    await q("UPDATE app.quote SET intro_en = 'Dear Mr. Bob, your honeymoon is ready.' WHERE id = $1", [quote]);
    await q("UPDATE app.quote_day SET description_en = 'Bob and family land in Hanoi' WHERE quote_id = $1 AND day_no = 1", [quote]);
    const id = (await redirected(() => saveQuoteAsTour(quote, "Northern loop"))).split("/").at(-1)!;
    expect((await toursData()).tours.find((t) => t.id === id)).toMatchObject({ name: "Northern loop", active: false, introEn: "Your honeymoon is ready.", note: expect.stringContaining("ngày 1") });
    await q("UPDATE app.request SET customer_name = $2 WHERE id = $1", [req, name]);
  });
  it("RV mới từ bản giá tay của booking giữ cách tính và giá", async () => {
    const m = (await db()).quotes.find((x) => x.bookingId && x.pricingMode === "MANUAL" && x.pricePerPaxUsd > 0)!;
    await redirected(() => createQuoteFrom({ bookingId: m.bookingId! }, { kind: "rev", id: m.id, keepTrip: true }));
    const n = (await db()).quotes.filter((x) => x.bookingId === m.bookingId).sort((a, b) => b.revision - a.revision)[0];
    expect([n.id === m.id, n.pricingMode, n.pricePerPaxUsd]).toEqual([false, "MANUAL", m.pricePerPaxUsd]);
  });
});

describe("mẫu tin", () => {
  it("mẫu có sẵn không còn code tour nội bộ, mẫu báo giá có link; biến gõ sai không lưu được", async () => {
    const d = await db();
    expect(d.messageTemplates.filter((t) => /\{\{\s*code\s*\}\}/.test(`${t.subject} ${t.body}`))).toEqual([]);
    const sent = d.messageTemplates.find((t) => t.name === "Quotation sent")!;
    expect(sent.subject).toBe("Your itinerary & quotation");
    expect(sent.body).toContain("{{program_link}}");
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: "X", stage: "QUOTE", subject: "Hi", body: "Dear {{firstname}}", sort: "1", active: "on" })) f.set(k, v);
    expect(await as(() => saveTemplate(undefined, {}, f))).toEqual({ fieldErrors: { body: "Không có biến {{firstname}}" } });
  });
});
