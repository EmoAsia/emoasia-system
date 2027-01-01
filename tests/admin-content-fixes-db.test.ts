import { beforeAll, describe, expect, it, vi } from "vitest";

/** Lỗi ở tour mẫu, email, người dùng, thông số, tìm nhanh, ghi chú tìm được khi rà 12/2026 */
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "localhost:3000"]]), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import * as B from "@/app/actions/bookings";
import { sendTripEmail } from "@/app/actions/email";
import { logMessage } from "@/app/actions/messages";
import { addInternalNote } from "@/app/actions/notes";
import { searchIndex } from "@/app/actions/search";
import * as S from "@/app/actions/settings";
import * as T from "@/app/actions/tours";
import { db } from "@/lib/data/repo";
import { tourDetail, toursData } from "@/lib/data/tours";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { Role, User } from "@/lib/domain/types";
import { actAs } from "@/lib/session";
import { dbq } from "./db-quotes";

const q = async <R = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<R>(t, p);
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const user = async (role: Role) => (await db()).users.find((u) => u.role === role && u.active)!;
const as = async <R,>(role: Role, fn: () => Promise<R>) => actAs((await user(role)).id, fn);
const setting = async () => (await q<{ value: Record<string, unknown> & { features?: Record<string, boolean> } }>("SELECT value FROM app.setting WHERE id = 1"))[0].value;
const redirected = async (p: Promise<unknown>) => p.then((r) => { throw new Error(`không chuyển trang: ${JSON.stringify(r)}`); }, (e: Error) => e.message.match(/REDIRECT \/tours\/(.+)$/)?.[1] ?? Promise.reject(e));

beforeAll(async () => {
  await db();
  await q(`UPDATE app.setting SET value = value || '{"features":{"quotes":true,"emailSend":true}}'::jsonb`);
}, 120_000);
vi.setConfig({ testTimeout: 30_000 });

describe("Thông số kinh doanh", () => {
  it("hai người lưu hai phần cùng lúc: không đè mất phần của nhau", async () => {
    await as("ADMIN", () => Promise.all([
      S.saveSettings({}, fd({ companyName: "CTY A" })),
      S.saveSettings({}, fd({ usdRate: "25900" })),
      S.saveFeatures({}, fd({ featureQuotes: "on", featureEmailSend: "on", featureFinance: "on" })),
      S.saveVehicleRules({}, fd({ vehicleRules: JSON.stringify([{ maxPax: null, seats: 16, count: 1 }]) })),
    ]));
    expect(await setting()).toMatchObject({ companyName: "CTY A", usdRate: 25900, vehicleRules: [{ seats: 16 }], features: { quotes: true, finance: true } });
  });
  it("tỷ giá có dấu nghìn, % dấu phẩy đọc đúng; ô trống / chữ báo lỗi, không thành 0", async () => {
    expect(await as("ADMIN", () => S.saveSettings({}, fd({ usdRate: "26.000", minMarginB2C: "17,5", minMarginGroup10: "12.345" })))).toMatchObject({ ok: true });
    expect(await setting()).toMatchObject({ usdRate: 26000, minMarginB2C: 17.5 });
    const r = await as("ADMIN", () => S.saveSettings({}, fd({ usdRate: "26", minMarginB2C: "", depositPercent: "ba mươi" })));
    expect(Object.keys(r.fieldErrors ?? {}).sort()).toEqual(["depositPercent", "minMarginB2C", "usdRate"]);
    expect(await setting()).toMatchObject({ usdRate: 26000, minMarginB2C: 17.5 });
  });
});

describe("Người dùng", () => {
  const form = (u: User, o: Record<string, string> = {}) => fd({
    name: u.name, email: u.email, role: u.role, rateSolo: "8", ratePairMain: "5", ratePairSub: "3", kpiTarget: "120.000.000", google: "on", active: "on", ...o,
  });
  it("hoa hồng / KPI: nhận dấu phẩy + dấu nghìn, ô trống báo lỗi (không ghi 0%)", async () => {
    const s = await user("SALES");
    expect(await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { rateSolo: "7,5", team_SALES: "on" })))).toMatchObject({ ok: true });
    expect((await q("SELECT rate_solo::float r, kpi_target::float k FROM app.app_user WHERE id = $1", [s.id]))[0]).toEqual({ r: 0.075, k: 120_000_000 });
    const bad = await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { rateSolo: "", kpiTarget: "abc" })));
    expect(bad.fieldErrors).toEqual({ rateSolo: "Nhập số từ 0 đến 100", kpiTarget: "Nhập số không âm" });
  });
  it("đổi tỷ lệ hoa hồng: mặc định áp cho tour về từ ngày mai, chọn được ngày; không đổi tỷ lệ thì không ghi mốc", async () => {
    const s = await user("SALES"), hist = async () => (await q<{ h: unknown }>("SELECT rate_history AS h FROM app.app_user WHERE id = $1", [s.id]))[0].h;
    await q("UPDATE app.app_user SET rate_solo = 0.08, rate_pair_main = 0.05, rate_pair_sub = 0.03, rate_history = '[]' WHERE id = $1", [s.id]);
    await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { team_SALES: "on" })));
    expect(await hist()).toEqual([]);
    await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { team_SALES: "on", rateSolo: "10" })));
    expect(await hist()).toEqual([{ before: addDays(todayISO(), 1), solo: 0.08, main: 0.05, support: 0.03 }]);
    await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { team_SALES: "on", rateSolo: "9", ratesFrom: "2026-01-01" })));
    expect(await hist()).toEqual([{ before: "2026-01-01", solo: 0.08, main: 0.05, support: 0.03 }]);
    expect((await as("ADMIN", () => S.saveUser(s.id, {}, form(s, { rateSolo: "7", ratesFrom: "mai" })))).fieldErrors?.ratesFrom).toBeTruthy();
    expect((await db()).users.find((u) => u.id === s.id)?.rateHistory).toHaveLength(1);
  });
  it("mẫu phụ lục hoa hồng nói đúng mốc app tính: ngày tour kết thúc (db/0222)", async () => {
    const [x] = await q<{ s: string }>("SELECT sections::text AS s FROM app.hr_contract_template WHERE kind = 'COMMISSION'");
    expect(x.s).toContain("chỉ áp dụng cho tour kết thúc từ ngày ghi trong phụ lục mới.");
    expect(x.s).not.toContain("booking đã chốt trước đó");
  });
  it("Quản trị cuối cùng không tự bỏ quyền Quản trị; còn người khác thì được", async () => {
    const me = await user("ADMIN");
    await q("UPDATE app.app_user SET active = false WHERE role = 'ADMIN' AND id <> $1", [me.id]);
    expect((await actAs(me.id, () => S.saveUser(me.id, {}, form(me, { role: "MANAGER" })))).error).toBeTruthy();
    expect((await q<{ role: string }>("SELECT role FROM app.app_user WHERE id = $1", [me.id]))[0].role).toBe("ADMIN");
    const [o] = await q<{ id: string }>("INSERT INTO app.app_user (email, name, role) VALUES ('admin2@example.com', 'Admin Hai', 'ADMIN') RETURNING id");
    expect(await actAs(me.id, () => S.saveUser(me.id, {}, form(me, { role: "MANAGER" })))).toMatchObject({ ok: true });
    await q("UPDATE app.app_user SET role = 'ADMIN' WHERE id = $1", [me.id]);
    await q("UPDATE app.app_user SET active = false WHERE id = $1", [o.id]);
  });
});

describe("Tour mẫu", () => {
  const input = async (id: string) => {
    const t = (await tourDetail(id))!;
    return { updatedAt: t.tour.updatedAt!, name: t.tour.name, durationDays: t.tour.durationDays, active: t.tour.active, days: t.days.map((d) => ({ dayNo: d.dayNo, title: d.title })), lines: [], blocks: [] };
  };
  it("hai người lưu cùng lúc từ cùng một bản: chỉ một người lưu được", async () => {
    const id = await redirected(as("ADMIN", () => T.createTour()));
    const v = await input(id);
    const rs = await as("ADMIN", () => Promise.all([T.saveTour(id, { ...v, name: "Bản A" }), T.saveTour(id, { ...v, name: "Bản B" })]));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => r.error?.includes("người khác lưu"))).toHaveLength(1);
  });
  it("chép tour giữ đủ ngày / dịch vụ / nội dung, bỏ mã", async () => {
    const all = await toursData();
    const src = all.tours.find((t) => all.lines.some((l) => l.tourProductId === t.id))!;
    const a = (await tourDetail(src.id))!;
    const b = (await tourDetail(await redirected(as("ADMIN", () => T.duplicateTour(src.id)))))!;
    expect(b.tour.code).toBeUndefined();
    expect([b.days.length, b.lines.length, b.blocks.length]).toEqual([a.days.length, a.lines.length, a.blocks.length]);
    expect(b.lines.map((l) => [l.dayNo, l.quantity, l.times, l.unitCost])).toEqual(a.lines.map((l) => [l.dayNo, l.quantity, l.times, l.unitCost]));
    expect(b.days.map((l) => [l.cityId, l.destCityIds])).toEqual(a.days.map((l) => [l.cityId, l.destCityIds]));
  });
  it("lưu báo giá thành tour; bản không có ngày (itinerary link ngoài) vẫn có ngày 1", async () => {
    const d = await dbq();
    const qt = d.quotes.find((x) => x.requestId && d.quoteDays.some((y) => y.quoteId === x.id) && d.quoteLines.some((y) => y.quoteId === x.id))!;
    const t = (await tourDetail(await redirected(as("ADMIN", () => T.saveQuoteAsTour(qt.id, "Từ báo giá")))))!;
    expect(t.days).toHaveLength(d.quoteDays.filter((x) => x.quoteId === qt.id).length);
    expect(t.lines).toHaveLength(d.quoteLines.filter((x) => x.quoteId === qt.id).length);
    await q("DELETE FROM app.quote_day WHERE quote_id = $1", [qt.id]);
    const e = (await tourDetail(await redirected(as("ADMIN", () => T.saveQuoteAsTour(qt.id, "Không ngày")))))!;
    expect(e.days.map((x) => x.dayNo)).toEqual([1]);
  });
});

describe("Tìm nhanh (Ctrl K)", () => {
  it("chỉ dẫn tới trang người dùng mở được", async () => {
    const d = await db();
    const r = d.requests.find((x) => x.bookingId)!;
    const hrefs = async (role: Role) => (await as(role, searchIndex)).trips.find((x) => x.id === r.id)?.href;
    expect(await hrefs("ADMIN")).toBe(`/bookings/${r.bookingId}`);
    expect(await hrefs("MARKETING")).toBe(`/requests/${r.id}`);
  });
});

describe("Ghi chú, tin nhắn, email theo chuyến", () => {
  const pair = async () => {
    const d = await db();
    const b = d.bookings.find((x) => x.requestId && d.requests.some((r) => r.id === x.requestId && r.bookingId === x.id))!;
    return { d, b, r: d.requests.find((r) => r.id === b.requestId)!, other: d.requests.find((r) => r.id !== b.requestId)! };
  };
  const last = async () => (await q<{ id: string; n: number }>("SELECT i.id, (SELECT count(*)::int FROM app.notification x WHERE x.note_id = i.id) n FROM app.internal_note i ORDER BY created_at DESC LIMIT 1"))[0];
  it("ghi chú ở booking: người không mở được booking không ghi, không được báo", async () => {
    const { b } = await pair();
    expect((await as("MARKETING", () => addInternalNote({ bookingId: b.id }, {}, fd({ body: "x" })))).error).toBeTruthy();
    const mk = await user("MARKETING");
    expect(await as("ADMIN", () => addInternalNote({ bookingId: b.id }, {}, fd({ body: `@${mk.name} xem giúp` })))).toMatchObject({ ok: true, mentioned: 0 });
    expect((await last()).n).toBe(0);
  });
  it("ghi chú ở request đã chốt: điều hành (mở được trang) ghi và được nhắc", async () => {
    const { r } = await pair();
    expect(await as("OPERATOR", () => addInternalNote({ requestId: r.id }, {}, fd({ body: "đã xem" })))).toMatchObject({ ok: true });
    const op = await user("OPERATOR");
    expect(await as("ADMIN", () => addInternalNote({ requestId: r.id }, {}, fd({ body: `@${op.name} nhé` })))).toMatchObject({ ok: true, mentioned: 1 });
  });
  it("request và booking không cùng chuyến → từ chối", async () => {
    const { b, other } = await pair();
    const t = { requestId: other.id, bookingId: b.id };
    expect(await as("ADMIN", () => logMessage({ ...t, channel: "COPY", body: "x" }))).toHaveProperty("error");
    expect(await as("ADMIN", () => sendTripEmail({ ...t, to: "a@example.com", subject: "x", body: "x" }))).toHaveProperty("error");
    expect((await as("ADMIN", () => addInternalNote(t, {}, fd({ body: "x" })))).error).toBeTruthy();
  });
  it("email đã đi mà ghi nhật ký lỗi: vẫn báo đã gửi (không để người dùng gửi lần hai)", async () => {
    const { b } = await pair();
    await q("ALTER TABLE app.email_log ADD CONSTRAINT t_boom CHECK (subject <> 'BOOM')");
    const r = await as("ADMIN", () => sendTripEmail({ bookingId: b.id, to: "a@example.com", subject: "BOOM", body: "x" }));
    expect(r).toMatchObject({ ok: true, status: "LOGGED" });
    expect(r.notice).toBeTruthy();
    await q("ALTER TABLE app.email_log DROP CONSTRAINT t_boom");
  });
  it("ngày sinh sai dạng: báo lỗi ở ô, không vỡ trang", async () => {
    const { b } = await pair();
    expect((await as("ADMIN", () => B.addTraveller(b.id, {}, fd({ name: "KHACH THU", dob: "31/12/1990" })))).fieldErrors?.dob).toBeTruthy();
  });
});
