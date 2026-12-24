import { beforeAll, describe, expect, it, vi } from "vitest";

/** Quyền ở server action / dữ liệu gửi xuống, không dựa vào nút bị ẩn trên giao diện (rà 12/2026) */
const S = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => S.user, currentUser: async () => S.user, impersonation: async () => undefined, actingUserId: () => undefined }));
import { loadDayTours } from "@/app/actions/day-tours";
import { sendTripEmail } from "@/app/actions/email";
import { logMessage } from "@/app/actions/messages";
import { peekEntity, peekTrip } from "@/app/actions/quick";
import { addDocument } from "@/app/actions/requests";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import type { Role } from "@/lib/domain/types";
import { getRequest } from "@/lib/mcp/tools";

const as = async (role: Role) => (S.user = (await db()).users.find((u) => u.role === role && u.active)!);
const count = async (t: string) => Number((await (await sql()).query<{ n: number }>(`SELECT count(*) n FROM app.${t}`))[0].n);
const doc = (url = "https://example.com/a") => { const f = new FormData(); f.set("kind", "OTHER"); f.set("url", url); return f; };

beforeAll(async () => { await db(); }, 120_000);

vi.setConfig({ testTimeout: 30_000 }); // mỗi bước là 1 server action thật trên PGlite

describe("addDocument", () => {
  it("không có booking / request, hoặc object lạ từ client → từ chối, không ghi", async () => {
    const before = await count("document_link");
    await as("USER");
    expect((await addDocument({}, {}, doc())).error).toBeTruthy();
    const d = await db();
    expect((await addDocument({ requestId: d.requests[0].id }, {}, doc())).error).toBeTruthy();
    await as("ADMIN");
    // khoá lạ bị bỏ, không thành tên cột
    expect(await addDocument({ requestId: d.requests[0].id, ['url") SELECT 1 --']: "x" } as never, {}, doc())).toMatchObject({ ok: true });
    expect((await addDocument({ requestId: d.requests[0].id }, {}, doc("javascript:alert(1)"))).fieldErrors?.url).toBeTruthy();
    expect(await count("document_link")).toBe(before + 1);
  });
  it("tên cột không hợp lệ thì insertRow ném lỗi", async () => {
    await expect(insertRow((await sql()).query, "document_link", { 'a" b': 1 })).rejects.toThrow("Tên cột");
  });
});

describe("Marketing không xem tiền", () => {
  it("thẻ rê chuột booking / khách, tour mẫu có giá vốn, báo giá qua MCP", async () => {
    const d = await db();
    const r = d.requests.find((x) => x.bookingId && x.customerId && d.quotes.some((q) => q.requestId === x.id))!;
    const user = await as("MARKETING");
    expect(await peekTrip(`/bookings/${r.bookingId}`)).toBeNull();
    expect(await peekEntity(`/customers/${r.customerId}`)).toBeNull();
    expect(await peekTrip(`/requests/${r.id}`)).not.toBeNull();
    expect(await loadDayTours()).toEqual([]);
    const ctx = (u: unknown) => ({ user: u, d: { ...d, settings: { ...d.settings, features: { ...d.settings.features, quotes: true } } }, today: "2026-12-20", baseUrl: "https://x", origin: "https://x" }) as never;
    expect(getRequest(ctx(user), r.id).quotes).toEqual([]);
    expect(getRequest(ctx(await as("ADMIN")), r.id).quotes.length).toBeGreaterThan(0);
    await as("SALES_MANAGER");
    expect((await peekTrip(`/bookings/${r.bookingId}`))?.facts.some((f) => f.label === "Giá bán")).toBe(true);
    expect((await loadDayTours()).length).toBeGreaterThan(0);
  });
});

describe("điều hành không liên hệ khách (D20)", () => {
  it("server chặn soạn tin / gửi email, không chỉ ẩn nút", async () => {
    const b = (await db()).bookings[0];
    const before = [await count("message_log"), await count("email_log")];
    for (const role of ["OPERATOR", "OPS_MANAGER", "MARKETING"] as const) {
      await as(role);
      expect(await logMessage({ bookingId: b.id, channel: "COPY", body: "hi" })).toMatchObject({ error: "Bạn không có quyền" });
      expect(await sendTripEmail({ bookingId: b.id, to: "a@example.com", subject: "s", body: "b" })).toMatchObject({ error: "Bạn không có quyền" });
    }
    expect([await count("message_log"), await count("email_log")]).toEqual(before);
    await as("SALES_MANAGER");
    expect(await logMessage({ bookingId: b.id, channel: "COPY", body: "hi" })).toMatchObject({ ok: true });
  });
});
