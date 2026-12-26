import { beforeAll, describe, expect, it, vi } from "vitest";

/** run_action của AI chạy server action thật trên PGlite: chỉ gửi ô bắt buộc / ô cần đổi thì kết quả phải như form giao diện (rà 12/2026) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
import { dbWithCatalog } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { runAction } from "@/lib/mcp/actions";

vi.setConfig({ testTimeout: 30_000 });
const q = async <T = Record<string, unknown>,>(t: string, p?: unknown[]) => (await sql()).query<T>(t, p);
let admin: User;
let sales: User;
let bookingId = "";
let chan = "";
const run = async (action: string, args: Record<string, unknown> = {}, fields: Record<string, unknown> = {}, u = admin) =>
  runAction(u.id, (await dbWithCatalog()) as never, "https://x", { action, args, fields });
const request = async (v: Record<string, unknown> = {}) => insertRow((await sql()).query, "request", { customerName: "Ms. Test", receivedAt: "2026-12-01", status: "CONTACTED", legacySource: "2026", ...v });

beforeAll(async () => {
  const d = await dbWithCatalog();
  admin = d.users.find((u) => u.role === "ADMIN")!;
  sales = d.users.find((u) => u.role === "SALES" && u.active && (u.teams ?? []).includes("SALES"))!;
  bookingId = d.bookings.find((b) => b.opsStatus === "IN_PROGRESS" && b.status !== "CANCELLED")!.id;
  chan = (await q<{ id: string }>("INSERT INTO app.integration_channel (page_id, name, platform) VALUES ('mcp-page', 'Trang thử', 'facebook') RETURNING id"))[0].id;
}, 120_000);

describe("request", () => {
  it("update_request chỉ đổi số khách → quốc tịch ở hồ sơ khách giữ nguyên", async () => {
    const cus = await insertRow((await sql()).query, "customer", { name: "Ms. Test", nationality: "Australia" });
    const id = await request({ customerId: cus, salesId: sales.id, adId: "123456" });
    await run("update_request", { requestId: id }, { pax: 5 });
    expect(await q("SELECT nationality FROM app.customer WHERE id = $1", [cus])).toEqual([{ nationality: "Australia" }]);
    expect(await q("SELECT pax, ad_id FROM app.request WHERE id = $1", [id])).toEqual([{ pax: 5, ad_id: "123456" }]);
  });
  it("set_request_status → Đã báo giá: hẹn follow-up đã qua được dời như giao diện (+3 ngày), không giữ ngày quá khứ", async () => {
    const today = todayISO();
    const id = await request({ salesId: sales.id, nextFollowUpAt: addDays(today, -5) });
    await run("set_request_status", { requestId: id }, { status: "QUOTED" });
    expect(await q("SELECT next_follow_up_at::text AS n FROM app.request WHERE id = $1", [id])).toEqual([{ n: addDays(today, 3) }]);
  });
  it("convert_to_booking: request chưa chia sales → gửi được salesId; bỏ trống tiền tệ = VND", async () => {
    const id = await request();
    await run("convert_to_booking", { requestId: id }, { code: "MCP-CONV-1", customerName: "Ms. Test", startDate: "2027-03-01", endDate: "2027-03-05", closedAt: "2026-12-20", adults: 2, landTourVN: 1000000, salesId: sales.id });
    expect(await q("SELECT sales_id, currency FROM app.booking WHERE request_id = $1", [id])).toEqual([{ sales_id: sales.id, currency: "VND" }]);
  });
});

describe("tạo từ hội thoại Pancake", () => {
  it("AI không thấy SĐT / email → app tự lấy từ hội thoại như form (gắn khách cũ, nguồn, Ads ID, ngày nhận)", async () => {
    const cus = await insertRow((await sql()).query, "customer", { name: "Khách Cũ", phone: "+84 912 000 111", phoneKey: "912000111" });
    const [c] = await q<{ id: string }>(
      `INSERT INTO app.chat_conversation (channel_id, external_id, customer_name, phone, email, customer_message_count, ad_id) VALUES ($1, 'mcp-c1', 'Khách Cũ', '0912000111', 'guest@example.com', 1, '99887766') RETURNING id`, [chan]);
    await q("INSERT INTO app.chat_message (conversation_id, external_id, from_customer, body, sent_at) VALUES ($1, 'm1', true, 'Tour Hanoi?', '2026-12-10T18:00:00Z')", [c.id]);
    const out = await run("create_lead_from_chat", { conversationId: c.id }, { customerName: "Khách Cũ", salesId: sales.id, pax: 2, refPackage: "7D6N" }) as unknown as { requestId: string };
    expect(await q("SELECT customer_id, phone, email, ad_id, received_at::text AS r, customer_notes, ref_package FROM app.request WHERE id = $1", [out.requestId])).toEqual([
      { customer_id: cus, phone: "0912000111", email: "guest@example.com", ad_id: "99887766", r: "2026-12-11", customer_notes: "Tour Hanoi?", ref_package: "7D6N" },
    ]);
  });
});

describe("dịch vụ phiếu điều tour", () => {
  const sv = async (d: string) => (await q<{ id: string; quantity: number; region: string | null; self_booked: boolean; unit_price: number }>("SELECT id, quantity, region, self_booked, unit_price FROM app.ops_service WHERE booking_id = $1 AND description = $2", [bookingId, d]))[0];
  it("thêm dịch vụ không gửi số lượng → 1, không phải 0", async () => {
    await run("save_service", { bookingId }, { category: "OTHER", description: "MCP nước suối", status: "PENDING", unitPrice: 50000 });
    expect((await sv("MCP nước suối")).quantity).toBe(1);
  });
  it("khách sạn đổi check-out → giữ số phòng, tính lại số đêm", async () => {
    await run("save_service", { bookingId }, { category: "HOTEL", description: "MCP Hotel", status: "PENDING", date: "2027-01-01", checkOut: "2027-01-03", units: 2 });
    const x = await sv("MCP Hotel");
    expect(x.quantity).toBe(4);
    await run("save_service", { bookingId, serviceId: x.id }, { checkOut: "2027-01-04" });
    expect((await sv("MCP Hotel")).quantity).toBe(6);
    await run("save_service", { bookingId, serviceId: x.id }, { quantity: 9 });
    expect((await sv("MCP Hotel")).quantity).toBe(9);
  });
  it("bỏ cờ khách tự đặt được", async () => {
    await run("save_service", { bookingId }, { category: "OTHER", description: "MCP vé", status: "PENDING", selfBooked: true });
    const x = await sv("MCP vé");
    expect(x.self_booked).toBe(true);
    await run("save_service", { bookingId, serviceId: x.id }, { note: "a" });
    expect((await sv("MCP vé")).self_booked).toBe(true);
    await run("save_service", { bookingId, serviceId: x.id }, { selfBooked: false, status: "PENDING", unitPrice: 1000 });
    expect(await sv("MCP vé")).toMatchObject({ self_booked: false, unit_price: 1000 });
  });
});

describe("tạo mới chỉ gửi ô bắt buộc", () => {
  it("NCC, hợp đồng, liên hệ, giá: ô chọn bỏ trống lấy mặc định của form", async () => {
    const out = await run("save_supplier", {}, { name: "MCP NCC Thử", types: ["HOTEL"] }) as unknown as { id: string };
    expect(await q("SELECT status, currency FROM app.supplier WHERE id = $1", [out.id])).toEqual([{ status: "ACTIVE", currency: "VND" }]);
    await run("create_supplier_contact", { supplierId: out.id }, { name: "Lễ tân", role: "RESERVATION" });
    await run("create_supplier_contract", { supplierId: out.id }, { validFrom: "2027-01-01", validTo: "2027-12-31" });
    const p = (await dbWithCatalog()).products.find((x) => x.category === "TICKET")!;
    await run("save_price", { productId: p.id }, { season: "NORMAL", validFrom: "2029-01-01", validTo: "2029-12-31", dayType: "ALL", cost: 100000 });
    expect(await q("SELECT currency, pax_type FROM app.product_price WHERE product_id = $1 AND valid_from = '2029-01-01'", [p.id])).toEqual([{ currency: "VND", pax_type: "ALL" }]);
  });
  it("mục mới mặc định Đang dùng (form tick sẵn); gửi active=false thì tắt", async () => {
    const city = (await q<{ id: string }>("SELECT id FROM app.city LIMIT 1"))[0].id;
    await run("save_product", {}, { category: "TICKET", name: "MCP vé tham quan", unit: "TICKET", cityIds: [city] });
    expect(await q("SELECT active, city_ids FROM app.product WHERE name = 'MCP vé tham quan'")).toEqual([{ active: true, city_ids: [city] }]);
    await run("create_city", {}, { code: "MCPC", nameEn: "Mcp", nameVi: "Mcp" });
    await run("save_resource", {}, { kind: "GUIDE", name: "Guide Thử" });
    await run("save_content_block", {}, { kind: "INCLUDED", title: "MCP khối", bodyEn: "x", sort: 1 });
    await run("save_template", {}, { name: "MCP mẫu", body: "x", sort: 1 });
    await run("save_template", {}, { name: "MCP mẫu tắt", body: "x", sort: 1, active: false });
    expect(await q(`SELECT (SELECT active FROM app.city WHERE code = 'MCPC') AS city, (SELECT active FROM app.resource WHERE name = 'Guide Thử') AS guide,
      (SELECT active FROM app.content_block WHERE title = 'MCP khối') AS block, (SELECT is_default FROM app.content_block WHERE title = 'MCP khối') AS def,
      (SELECT active FROM app.message_template WHERE name = 'MCP mẫu') AS tpl, (SELECT active FROM app.message_template WHERE name = 'MCP mẫu tắt') AS off`))
      .toEqual([{ city: true, guide: true, block: true, def: false, tpl: true, off: false }]);
  });
  it("khách trong đoàn, chuyến bay, dòng Booking form", async () => {
    const b = (await dbWithCatalog()).bookings.find((x) => x.id === bookingId)!;
    await run("add_traveller", { bookingId }, { name: "Test Guest" });
    await run("save_flight", { bookingId }, { direction: "ARRIVAL", flightNo: "VN123", depAirport: "SIN", arrAirport: "HAN", depDate: b.startDate, depTime: "08:00", arrDate: b.startDate, arrTime: "10:00" });
    await run("save_service_request", { bookingId }, { category: "HOTEL", description: "MCP form hotel" });
    expect(await q("SELECT quantity FROM app.booking_form_item WHERE booking_id = $1 AND description = 'MCP form hotel'", [bookingId])).toEqual([{ quantity: 1 }]);
    await run("update_booking", { bookingId }, { note: "ghi chú AI" });
  });
  it("create_direct_booking chỉ ô bắt buộc", async () => {
    await run("create_direct_booking", {}, { code: "MCP-DIRECT-1", customerName: "Mr. Direct", startDate: "2027-04-01", endDate: "2027-04-04", closedAt: "2026-12-20", adults: 2, landTourVN: 12_000_000, source: "Website", salesId: sales.id });
    expect(await q("SELECT currency FROM app.booking WHERE code = 'MCP-DIRECT-1'")).toEqual([{ currency: "VND" }]);
  });
});

describe("không báo xong khi chưa ghi gì", () => {
  it("tài khoản còn mật khẩu tạm: thao tác bị chuyển trang → báo lỗi, không ghi", async () => {
    const id = await request({ salesId: sales.id });
    await q("UPDATE app.app_user SET must_change_password = true WHERE id = $1", [sales.id]);
    await expect(run("add_document", { requestId: id }, { kind: "PROGRAM", url: "https://example.com/a" }, sales)).rejects.toThrow("đăng nhập lại");
    await q("UPDATE app.app_user SET must_change_password = false WHERE id = $1", [sales.id]);
    expect(await q("SELECT 1 FROM app.document_link WHERE request_id = $1", [id])).toEqual([]);
    expect(await run("create_quote", { requestId: id }, {}, sales)).toMatchObject({ ok: true, url: expect.stringContaining(`/requests/${id}/quotes`) });
  });
  it("AI gửi lại chữ đã bị che → từ chối, số thật của khách không mất", async () => {
    const id = await request({ salesId: sales.id, customerNotes: "+44 7700 900999" });
    await expect(run("update_request", { requestId: id }, { customerNotes: "Gọi [SĐT ẩn] buổi sáng" }, sales)).rejects.toThrow("đã ẩn");
    expect(await q("SELECT customer_notes AS n FROM app.request WHERE id = $1", [id])).toEqual([{ n: "+44 7700 900999" }]);
  });
});
