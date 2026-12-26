import { beforeAll, describe, expect, it, vi } from "vitest";

/** Import qua server action thật trên PGlite + dữ liệu mẫu: vòng xuất → nhập, nhập chồng, mã tuyến xe (rà 12/2026) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
import { previewTemplateImport, runTemplateImport } from "@/app/actions/catalog-template";
import { saveRoute } from "@/app/actions/transport";
import { previewTripImport, runTripImport } from "@/app/actions/trip-import";
import { db } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays } from "@/lib/domain/dates";
import { transportData, transportStd } from "@/lib/data/transport";
import { exportSimpleRows } from "@/lib/import/catalog-simple";
import { exportTemplateRows, type ExportCell } from "@/lib/import/catalog-template";
import { loadExisting } from "@/lib/import/catalog-template-write";
import { exportTripRows, planTripImport, rowsToBook, TRIP_TABS, type TripTab } from "@/lib/import/trip-template";
import { buildTripXlsx, loadTripExisting, writeTripPlan } from "@/lib/import/trip-write";
import { buildTemplateXlsx } from "@/lib/import/xlsx";
import { actAs } from "@/lib/session";

vi.setConfig({ testTimeout: 60_000 });
const TODAY = "2026-12-23";
let admin = "";
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
const as = <T,>(fn: () => Promise<T>) => actAs(admin, fn);
const form = (buf: Buffer) => { const f = new FormData(); f.set("file", new File([new Uint8Array(buf)], "a.xlsx")); f.set("confirm", "on"); return f; };
const trips = async (rows: Partial<Record<TripTab, Record<string, ExportCell>[]>>) => form(await buildTripXlsx(await loadTripExisting(), rows));

beforeAll(async () => { admin = (await db()).users.find((u) => u.role === "ADMIN")!.id; }, 120_000);

describe("xuất → nhập lại file không sửa = không đổi gì (dữ liệu mẫu, qua .xlsx)", () => {
  it("request / booking", async () => {
    const [r] = await q<{ id: string }>("SELECT id FROM app.request LIMIT 1");
    await insertRow((await sql()).query, "follow_up", { requestId: r.id, date: "2026-12-01", feedback: "dòng 1\r\ndòng 2 " });
    await q("UPDATE app.request SET customer_notes = E'a\\r\\nb' WHERE id = $1", [r.id]);
    const p = await as(async () => previewTripImport(await trips(exportTripRows(await loadTripExisting()))));
    if (!p.ok) throw new Error(p.error);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    for (const t of TRIP_TABS) expect(p.tabs[t], t).toMatchObject({ create: 0, update: 0, changes: [] });
  });
  it("danh mục", async () => {
    const p = await as(async () => {
      const ex = await loadExisting();
      const [td, std] = await Promise.all([transportData(), transportStd()]);
      const { PRODUCTS: _p, RATES: _r, SUPPLIER_PRODUCTS: _l, ...rest } = exportTemplateRows(ex);
      return previewTemplateImport(form(await buildTemplateXlsx(ex.cities, { ...rest, ...exportSimpleRows(ex, { routes: td.routes, vehicles: td.vehicles, ...std }, TODAY) })));
    });
    if (!p.ok) throw new Error(p.error);
    expect(p.issues.filter((i) => i.level === "error")).toEqual([]);
    for (const [k, t] of Object.entries(p.tabs)) expect(t, k).toMatchObject({ create: 0, update: 0, deactivate: 0, changes: [] });
  });
});

describe("ghi", () => {
  it("sửa ngày tour bằng file: dịch vụ, Booking form dời theo như Sửa booking", async () => {
    const d = await db();
    const b = d.bookings.find((x) => x.opsStatus === "IN_PROGRESS" && x.status === "ACTIVE" && x.startDate > TODAY && d.services.some((s) => s.bookingId === x.id && s.date === x.startDate && s.status === "BOOKED"))!;
    const s0 = d.services.find((s) => s.bookingId === b.id && s.date === b.startDate && s.status === "BOOKED")!;
    const r = await as(async () => runTripImport(await trips({ BOOKINGS: [{ booking_no: b.bookingNo, code: b.code, start_date: addDays(b.startDate, 3), end_date: addDays(b.endDate, 3) }] })));
    expect(r).toMatchObject({ ok: true });
    expect((await db()).bookings.find((x) => x.id === b.id)).toMatchObject({ startDate: addDays(b.startDate, 3) });
    expect((await db()).services.find((s) => s.id === s0.id)).toMatchObject({ date: addDays(s0.date!, 3), status: "PENDING" });
  });
  const rows = { PAYMENTS: [{ date: "2026-12-02", amount: 1234567, kind: "DEPOSIT" }] };
  it("nhập 2 lần chồng nhau: lần sau bị từ chối, tiền không ghi đôi; nhập lại sau đó = không đổi", async () => {
    const no = (await db()).bookings[0].bookingNo;
    const file = { PAYMENTS: rows.PAYMENTS.map((r) => ({ booking_no: no, ...r })) };
    const plan = async () => { const ex = await loadTripExisting(); return { p: planTripImport(rowsToBook(file), ex, TODAY), batches: ex.batches }; };
    const [a, b] = [await plan(), await plan()];
    await writeTripPlan(a.p, { userId: admin, batches: a.batches });
    await expect(writeTripPlan(b.p, { userId: admin, batches: b.batches })).rejects.toThrow(/lần nhập khác/);
    const n = async () => Number((await q<{ n: string }>("SELECT count(*) AS n FROM app.fin_txn WHERE amount = 1234567"))[0].n);
    expect(await n()).toBe(1);
    expect(await as(async () => runTripImport(await trips(file)))).toMatchObject({ ok: true, summary: { PAYMENTS: { create: 0, unchanged: 1 } } });
    expect(await n()).toBe(1);
  });
  it("tiền sales đã ghi còn chờ Kế toán xác nhận: file có cùng khoản → không ghi thêm", async () => {
    const b = (await db()).bookings[0];
    await insertRow((await sql()).query, "fin_txn", { date: "2026-12-03", kind: "CUSTOMER_IN", payKind: "BALANCE", bookingId: b.id, amount: 7_654_321, currency: "VND", needsConfirm: true });
    expect(await as(async () => runTripImport(await trips({ PAYMENTS: [{ booking_no: b.bookingNo, date: "2026-12-03", amount: 7_654_321, kind: "BALANCE" }] })))).toMatchObject({ ok: true, summary: { PAYMENTS: { create: 0 } } });
  });
  it("lỗi giữa chừng → không ghi gì", async () => {
    const ex = await loadTripExisting();
    const p = planTripImport(rowsToBook({ REQUESTS: [{ code: "ZZ-ATOMIC", received_at: "2026-12-01", customer_name: "Demo Atomic" }], PAYMENTS: [{ booking_no: ex.bookings[0].bookingNo, date: "2026-12-04", amount: 5, kind: "DEPOSIT" }] }), ex, TODAY);
    p.ops.payments[0].values.amount = 0;
    await expect(writeTripPlan(p, { userId: admin })).rejects.toThrow();
    expect(await q("SELECT 1 FROM app.request WHERE code = 'ZZ-ATOMIC' UNION ALL SELECT 1 FROM app.customer WHERE name = 'Demo Atomic'")).toEqual([]);
  });
});

describe("danh mục: 3 sheet gọn ghi vào database", () => {
  const data = async () => { const ex = await loadExisting(), [td, std] = await Promise.all([transportData(), transportStd()]); return { ex, rows: exportSimpleRows(ex, { routes: td.routes, vehicles: td.vehicles, ...std }, TODAY) }; };
  it("sửa giá 1 phòng, thêm dịch vụ mới: bảng kết quả đủ 3 sheet; dịch vụ mới hiện ở bảng tính giá; nhật ký có giá trước, sau", async () => {
    const { ex, rows } = await as(data);
    const i = rows.ROOMS.findIndex((r) => Number(r["thường"]) > 1_000_000), was = Number(rows.ROOMS[i]["thường"]);
    rows.ROOMS[i]["thường"] = was + 50_000;
    rows.SERVICES.push({ loại: "Vé thắng cảnh", tên: "ZZ vé một", "giá vốn": 90_000 }, { loại: "Vé thắng cảnh", tên: "ZZ vé hai", "giá vốn": 95_000 });
    const [f, g] = [await buildTemplateXlsx(ex.cities, rows), await buildTemplateXlsx(ex.cities, rows)];
    const p = await as(() => previewTemplateImport(form(f)));
    if (!p.ok) throw new Error(p.error);
    expect(p.issues.filter((x) => x.level === "error")).toEqual([]);
    expect(p.tabs.ROOMS).toMatchObject({ read: rows.ROOMS.length, create: 0, update: 1, unchanged: rows.ROOMS.length - 1, changes: [{ row: i + 2, fields: [{ from: was.toLocaleString("vi-VN"), to: (was + 50_000).toLocaleString("vi-VN") }] }] });
    expect(p.tabs.SERVICES).toMatchObject({ read: rows.SERVICES.length, create: 2, update: 0 });
    expect(p.tabs.ROUTES).toMatchObject({ read: rows.ROUTES.length, create: 0, update: 0 });
    expect(await as(() => runTemplateImport(form(g)))).toMatchObject({ ok: true, summary: { ROOMS: { update: 1 }, SERVICES: { create: 2 } } });
    const sorts = (await q<{ s: number }>("SELECT quote_sort AS s FROM app.product WHERE name LIKE 'ZZ vé %' ORDER BY name DESC")).map((x) => x.s);
    expect(sorts[1]).toBe(sorts[0] + 10);
    const [log] = await q<{ d: { changes: unknown[] } }>("SELECT detail AS d FROM app.audit_log WHERE action = 'price.import' AND detail->'changes'->0->>'from' = $1", [was.toLocaleString("vi-VN")]);
    expect(log.d.changes).toHaveLength(1);
  });
});

describe("mã tuyến xe", () => {
  const route = (code: string, name: string) => { const f = new FormData(); for (const [k, v] of Object.entries({ code, name, nameEn: "", region: "NORTH", kind: "DAY", days: "", km: "100", aliases: "", note: "", sort: "", active: "on" })) f.set(k, v); return f; };
  it("đổi mã tuyến rồi dùng lại mã cũ cho tuyến mới: lưu được, dịch vụ 2 tuyến khác mã", async () => {
    const [v] = await q<{ id: string }>("SELECT id FROM app.vehicle_type WHERE active LIMIT 1");
    await q("INSERT INTO app.transport_std_rate (region, vehicle_type_id, per_km) VALUES ('NORTH', $1, 9000) ON CONFLICT DO NOTHING", [v.id]);
    expect(await as(() => saveRoute(undefined, {}, route("ZZ-OLD", "Tuyến một")))).toEqual({ ok: true });
    const id = (await transportData()).routes.find((r) => r.code === "ZZ-OLD")!.id;
    expect(await as(() => saveRoute(id, {}, route("ZZ-NEW", "Tuyến một")))).toEqual({ ok: true });
    expect(await as(() => saveRoute(undefined, {}, route("ZZ-OLD", "Tuyến hai")))).toEqual({ ok: true });
    const codes = await q<{ code: string; name: string }>("SELECT code, name FROM app.product WHERE transport_route_id IN (SELECT id FROM app.transport_route WHERE code LIKE 'ZZ-%') ORDER BY code");
    expect(codes.filter((c) => c.name === "Tuyến hai").every((c) => c.code.startsWith("TRN-ZZ-OLD-"))).toBe(true);
    expect(codes.filter((c) => c.name === "Tuyến một").every((c) => c.code.startsWith("TRN-ZZ-NEW-"))).toBe(true);
    expect(new Set(codes.map((c) => c.name)).size).toBe(2);
  });
  it("mã trùng dịch vụ nhập tay: form báo ở ô mã; sheet Xe tự chọn mã khác", async () => {
    const [v] = await q<{ code: string }>("SELECT v.code FROM app.vehicle_type v JOIN app.transport_std_rate r ON r.vehicle_type_id = v.id AND r.region = 'NORTH' WHERE v.active LIMIT 1");
    for (const c of ["ZZ-TAY", "TUYEN-TAY"]) await insertRow((await sql()).query, "product", { code: `TRN-${c}-${v.code.toUpperCase()}`, category: "TRANSPORT", name: `Xe tay ${c}`, unit: "VEHICLE_TRIP" });
    expect(await as(() => saveRoute(undefined, {}, route("ZZ-TAY", "Tuyến ba")))).toEqual({ fieldErrors: { code: expect.stringContaining("Xe tay ZZ-TAY") } });
    const ex = await loadExisting();
    const r = await as(async () => runTemplateImport(form(await buildTemplateXlsx(ex.cities, { ROUTES: [{ tuyến: "Tuyến tay", vùng: "Miền Bắc", km: 50 }] }))));
    expect(r).toMatchObject({ ok: true });
    expect((await q("SELECT code FROM app.transport_route WHERE name = 'Tuyến tay'"))[0]).toEqual({ code: "TUYEN-TAY-2" });
  });
});
