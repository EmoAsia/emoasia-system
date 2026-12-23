import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Trang công khai: khách xác nhận chương trình, xác nhận cuối, NCC trả lời — rà 12/2026 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("404"); } }));
import { confirmProgram } from "@/app/actions/program";
import { supplierRespond } from "@/app/actions/ops";
import { bookingDocData } from "@/lib/booking-docs";
import { db } from "@/lib/data/repo";
import { DEMO_TOKENS } from "@/lib/data/seed";
import { sql } from "@/lib/data/sql";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const token = DEMO_TOKENS.confirmedTrip;
let qid = "", bid = "";
const count = async () => (await q<{ n: number }>("SELECT count(*)::int n FROM app.notification WHERE kind = 'QUOTE_CONFIRMED' AND quote_id = $1", [qid]))[0].n;

beforeAll(async () => {
  const d = await db();
  const x = d.quotes.find((y) => y.shareToken === token)!;
  qid = x.id;
  bid = d.requests.find((r) => r.id === x.requestId)!.bookingId!;
}, 120_000);
beforeEach(async () => {
  await q("UPDATE app.quote SET customer_confirmed_at = NULL, status = 'SENT', valid_until = '2099-01-01' WHERE id = $1", [qid]);
  await q("UPDATE app.booking SET status = 'RECEIVED' WHERE id = $1", [bid]);
  await q("DELETE FROM app.notification WHERE quote_id = $1", [qid]);
});

describe("khách bấm Confirm", () => {
  it("bấm 2 lần cùng lúc chỉ ghi 1 lần, báo sales 1 lần", async () => {
    const r = await Promise.all([confirmProgram({ token, name: "Emma" }), confirmProgram({ token, name: "Emma" })]);
    expect(r).toEqual([{ ok: true }, { ok: true }]);
    expect(await count()).toBe(1);
  });
  it("booking đã huỷ thì không xác nhận được", async () => {
    await q("UPDATE app.booking SET status = 'CANCELLED' WHERE id = $1", [bid]);
    expect((await confirmProgram({ token, name: "Emma" })).error).toMatch(/cancelled/i);
    expect(await count()).toBe(0);
  });
  it("lỗi hiện cho khách luôn bằng tiếng Anh", async () => {
    await q("UPDATE app.setting SET value = jsonb_set(value, '{features,quotes}', 'false')");
    const r = await confirmProgram({ token, name: "Emma" });
    await q("UPDATE app.setting SET value = jsonb_set(value, '{features,quotes}', 'true')");
    expect(r.error).toMatch(/^This link is no longer available/);
  });
});

describe("xác nhận cuối / phiếu guide", () => {
  it("không đưa phí huỷ NCC lên lịch; đêm ở 2 khách sạn thì đủ cả 2", async () => {
    const add = (cat: string, name: string) => q("INSERT INTO app.ops_service (booking_id, category, description, supplier_name, date, check_out, unit_price, quantity, status) SELECT id, $2, $3, $3, start_date, CASE WHEN $2 = 'HOTEL' THEN start_date + 1 END, 1, 1, 'BOOKED' FROM app.booking WHERE id = $1", [bid, cat, name]);
    await add("CANCELLATION", "Phi huy");
    await add("HOTEL", "Second Hotel");
    const d = await db();
    const day1 = bookingDocData(d, d.bookings.find((b) => b.id === bid)!).days[0];
    expect(day1.entry?.services.map((s) => s.category)).not.toContain("CANCELLATION");
    expect(day1.stays.map((s) => s.supplierName)).toContain("Second Hotel");
    expect(day1.stays).toHaveLength(2);
  });
});

describe("NCC trả lời", () => {
  it("từ chối thì nhật ký không ghi mã đặt chỗ", async () => {
    const d = await db();
    const r = d.supplierRequests.find((x) => d.services.some((s) => s.supplierRequestId === x.id && s.bookingId === x.bookingId && (!x.supplierId || x.supplierId === s.supplierId)))!;
    const sv = d.services.find((s) => s.supplierRequestId === r.id)!;
    expect(await supplierRespond({ token: r.token, serviceId: sv.id, reply: "DECLINE", bookingRef: "OLD-REF" })).toEqual({ ok: true });
    const [log] = await q<{ content: string }>("SELECT content FROM app.ops_log WHERE booking_id = $1 AND content LIKE '%từ chối%' ORDER BY created_at DESC LIMIT 1", [r.bookingId]);
    expect(log.content).not.toContain("OLD-REF");
  });
});
