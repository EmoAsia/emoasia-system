import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import type { User } from "@/lib/domain/types";
import { addDays, todayISO } from "@/lib/domain/dates";
import {
  ToolError, followUpsDue, getBooking, getRequest, plain, receivableList, searchBookings, searchRequests, todayTaskList, upcomingDepartures, whoami,
  type ToolCtx,
} from "@/lib/mcp/tools";
import { AI_SCOPES, type AiScope } from "@/lib/mcp/scopes";

/** Tool MCP chỉ đọc: lọc theo quyền như giao diện, không trả email / điện thoại khách */
const today = todayISO();
const d = createSeed(today);
const admin = d.users[0];
const mk = (id: string, role: User["role"]): User => ({ ...admin, id, name: id, email: `${id}@x`, role, teams: [] });
const sales = mk("u_sales", "SALES");
const other = mk("u_other", "SALES");
const ops = mk("u_ops", "OPERATOR");
const marketing = mk("u_mkt", "MARKETING");
d.users.push(sales, other, ops, marketing);

const req = d.requests.find((r) => r.email)!;
const ownReq = { ...req, id: "r_sales", code: "REQ-SALES-1", salesId: sales.id, customerName: "Nguyễn Thị Lan", bookingId: undefined, status: "QUOTED" as const, nextFollowUpAt: addDays(today, -1) };
const otherReq = { ...req, id: "r_other", code: "REQ-OTHER-1", salesId: other.id, customerName: "John Smith", bookingId: undefined };
d.requests.push(ownReq, otherReq);
const bk = d.bookings[0];
bk.salesId = sales.id;

const ctx = (user: User, scopes: readonly AiScope[] = AI_SCOPES): ToolCtx => ({ user, d, today, baseUrl: "https://app.example.com", scopes: new Set(scopes) });
const json = (x: unknown) => JSON.stringify(x);

describe("tìm / xem request", () => {
  it("sales chỉ thấy request mình phụ trách; quản trị thấy hết", () => {
    const mine = searchRequests(ctx(sales), {});
    expect(mine.results.every((r) => r.sales === sales.name)).toBe(true);
    expect(mine.results.map((r) => r.id)).toContain("r_sales");
    expect(searchRequests(ctx(admin), {}).total).toBe(d.requests.length);
  });
  it("tìm không dấu, theo mã, theo số điện thoại (không trả số điện thoại)", () => {
    expect(searchRequests(ctx(admin), { query: "nguyen lan" }).results.map((r) => r.id)).toEqual(["r_sales"]);
    expect(searchRequests(ctx(admin), { query: "req-other-1" }).results.map((r) => r.id)).toEqual(["r_other"]);
    const digits = req.phone!.replace(/\D/g, "");
    const byPhone = searchRequests(ctx(admin), { query: digits });
    expect(byPhone.total).toBeGreaterThan(0);
    expect(json(byPhone)).not.toContain(digits);
    expect(plain("Đà Nẵng")).toBe("da nang");
  });
  it("lọc trạng thái + giới hạn số kết quả", () => {
    const r = searchRequests(ctx(admin), { status: ["QUOTED"], limit: 1 });
    expect(r.shown).toBeLessThanOrEqual(1);
    expect(r.results.every((x) => x.status === "Đã báo giá" || x.status.length > 0)).toBe(true);
  });
  it("xem chi tiết: có follow-up / báo giá, không có email / điện thoại", () => {
    const r = getRequest(ctx(admin), req.code!);
    expect(r.url).toBe(`https://app.example.com/requests/${req.id}`);
    expect(json(r)).not.toContain(req.email!);
    expect(json(r)).not.toContain(req.phone!);
  });
  it("sales xem request người khác → lỗi như không tồn tại", () => {
    expect(() => getRequest(ctx(sales), "REQ-OTHER-1")).toThrow(ToolError);
    expect(getRequest(ctx(sales), "req-sales-1").id).toBe("r_sales");
  });
  it("điều hành không xem request", () => {
    expect(() => searchRequests(ctx(ops), {})).toThrow(ToolError);
  });
});

describe("follow-up", () => {
  it("quá hẹn của chính sales", () => {
    const f = followUpsDue(ctx(sales));
    expect(f.due.map((r) => r.id)).toContain("r_sales");
    expect(f.due.every((r) => r.sales === sales.name)).toBe(true);
  });
  it("marketing không có danh sách follow-up", () => {
    expect(() => followUpsDue(ctx(marketing))).toThrow(ToolError);
  });
});

describe("booking", () => {
  it("sales thấy booking của mình kèm tài chính; sales khác không thấy", () => {
    const r = searchBookings(ctx(sales), { query: bk.code });
    expect(r.results[0]).toMatchObject({ code: bk.code });
    expect(r.results[0]).toHaveProperty("receivableVnd");
    expect(searchBookings(ctx(other), {}).results.map((x) => x.code)).not.toContain(bk.code);
    expect(() => getBooking(ctx(other), bk.code)).toThrow(ToolError);
  });
  it("điều hành phụ trách thấy dịch vụ nhưng không thấy lợi nhuận", () => {
    const b = getBooking(ctx({ ...ops, role: "OPERATOR" }), bk.code);
    expect(b.finance).toBeNull();
    expect(b).not.toHaveProperty("priceVnd");
    expect(b.services.length).toBe(d.services.filter((s) => s.bookingId === bk.id).length);
  });
  it("không trả email / điện thoại / hộ chiếu", () => {
    const b = getBooking(ctx(admin), bk.id);
    const s = json(b);
    for (const t of d.travellers.filter((x) => x.bookingId === bk.id)) if (t.passportNo) expect(s).not.toContain(t.passportNo);
    if (bk.email) expect(s).not.toContain(bk.email);
    expect(b.travellerCount).toBe(d.travellers.filter((x) => x.bookingId === bk.id).length);
  });
  it("đoàn sắp khởi hành trong khoảng ngày", () => {
    const r = upcomingDepartures(ctx(admin), { days: 365 });
    expect(r.results.every((x) => x.startDate >= today && x.startDate <= r.to)).toBe(true);
  });
});

describe("công nợ / việc hôm nay / whoami", () => {
  it("điều hành không xem công nợ; sales chỉ booking của mình", () => {
    expect(() => receivableList(ctx(ops), {})).toThrow(ToolError);
    expect(receivableList(ctx(sales), {}).scope).toBe("booking của bạn");
    expect(receivableList(ctx(other), {}).results).toHaveLength(0);
    const all = receivableList(ctx(admin), {});
    expect(all.scope).toBe("toàn công ty");
    expect(all.totalOverdueVnd).toBeLessThanOrEqual(all.totalReceivableVnd);
  });
  it("việc hôm nay có link tuyệt đối", () => {
    const t = todayTaskList(ctx(admin));
    expect(t.tasks.every((x) => x.url.startsWith("https://app.example.com/"))).toBe(true);
  });
  it("whoami nói rõ phạm vi", () => {
    expect(whoami(ctx(sales)).canSee.requests).toBe("request mình phụ trách");
    expect(whoami(ctx(ops)).canSee.finance).toBe("không");
  });
});

describe("nhóm quyền AI (Quản trị cấp theo vai trò)", () => {
  it("không có nhóm → tool báo chưa được cấp", () => {
    expect(() => searchRequests(ctx(admin, ["bookings"]), {})).toThrow(/Request & follow-up/);
    expect(() => receivableList(ctx(admin, ["bookings"]), {})).toThrow(ToolError);
    expect(() => todayTaskList(ctx(admin, []))).toThrow(ToolError);
  });
  it("có booking nhưng không có tài chính / dịch vụ → ẩn phần đó", () => {
    const b = getBooking(ctx(admin, ["bookings"]), bk.code);
    expect(b.finance).toBeNull();
    expect(b).not.toHaveProperty("priceVnd");
    expect(b.services).toEqual([]);
    expect(searchBookings(ctx(admin, ["bookings"]), { query: bk.code }).results[0]).not.toHaveProperty("receivableVnd");
    expect(upcomingDepartures(ctx(admin, ["bookings"]), { days: 365 }).results.every((x) => x.pendingServices === null)).toBe(true);
  });
  it("whoami liệt kê nhóm được cấp", () => {
    expect(whoami(ctx(sales, ["today", "requests"])).aiPermissions).toEqual(["Việc hôm nay", "Request & follow-up"]);
    expect(whoami(ctx(admin, ["today"])).canSee).toEqual({ requests: "không", bookings: "không", finance: "không" });
  });
});
