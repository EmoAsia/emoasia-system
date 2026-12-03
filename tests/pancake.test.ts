import { describe, expect, it } from "vitest";
import { canManageChatLeads } from "@/lib/rbac";
import type { Role, User } from "@/lib/domain/types";
import { clientIp, pancakeCheckUrl, parsePancakeEvent, redactToken } from "@/lib/integrations/pancake";

describe("webhook Pancake", () => {
  it("đọc sự kiện tin nhắn (theo ví dụ trong tài liệu)", () => {
    const e = parsePancakeEvent({
      page_id: "123", event_type: "messaging",
      data: { conversation: { id: "c1" }, message: { id: "m1", inserted_at: "2026-12-03T10:00:00" } },
    })!;
    expect(e.pageId).toBe("123");
    expect(e.eventType).toBe("messaging");
    expect(e.dedupeKey).toBe("messaging:msg:m1:2026-12-03T10:00:00");
  });
  it("ưu tiên request_id để chống trùng", () => {
    expect(parsePancakeEvent({ page_id: "1", event_type: "conversation", request_id: "r-9", data: { conversation: { id: "c" } } })!.dedupeKey).toBe("conversation:r-9");
  });
  it("bỏ dữ liệu không đúng dạng", () => {
    expect(parsePancakeEvent(null)).toBeNull();
    expect(parsePancakeEvent({ data: {} })).toBeNull();
    expect(parsePancakeEvent({ event_type: "messaging", data: {} })).toBeNull();
  });
  it("IP người gọi + URL kiểm tra + che token", () => {
    expect(clientIp("203.171.22.6, 10.0.0.1", null)).toBe("203.171.22.6");
    expect(clientIp(null, "1.2.3.4")).toBe("1.2.3.4");
    const u = pancakeCheckUrl("p1", "TOK", 1_000_000);
    expect(u).toContain("/public_api/v2/pages/p1/conversations?page_access_token=TOK&since=999940&until=1000000");
    expect(redactToken("bad TOK here", "TOK")).toBe("bad ••• here");
  });
});

import { findEmails, findPhones, parseChatEvent, pancakeTime } from "@/lib/integrations/pancake";

describe("dựng hội thoại từ webhook Pancake", () => {
  const ev = (from: Record<string, unknown>, message = "Hi") => ({
    page_id: "P1", event_type: "messaging",
    data: { conversation: { id: "C1", type: "INBOX", from: { id: "U1", name: "Anna Lee", email: "" }, customer_id: "pc-1", snippet: message },
      message: { id: "M1", conversation_id: "C1", message, type: "INBOX", inserted_at: "2026-12-03T05:13:24.000000", from, phone_info: [] } },
  });
  it("tin của khách: lấy SĐT / email trong tin", () => {
    const r = parseChatEvent(ev({ id: "U1", name: "Anna Lee" }, "Hi, 2 adults in March. WhatsApp +84 912 345 678, mail Anna@Example.com"))!;
    expect(r.conversation).toMatchObject({ externalId: "C1", type: "INBOX", customerName: "Anna Lee", customerExtId: "U1", pancakeCustomerId: "pc-1" });
    expect(r.message).toMatchObject({ fromCustomer: true, phones: ["+84912345678"], emails: ["anna@example.com"], sentAt: "2026-12-03T05:13:24.000Z" });
  });
  it("tin của trang / nhân viên không tính là khách", () => {
    expect(parseChatEvent(ev({ id: "P1", name: "EmoAsia" }))!.message!.fromCustomer).toBe(false);
    expect(parseChatEvent(ev({ id: "U9", admin_id: "a-1", admin_name: "Sales A" }))!.message!.fromCustomer).toBe(false);
  });
  it("sự kiện conversation không có tin nhắn; thiếu id hội thoại thì bỏ", () => {
    const r = parseChatEvent({ page_id: "P1", event_type: "conversation", data: { conversation: { id: "C2", from: { id: "U2", name: "B" } } } })!;
    expect(r.message).toBeUndefined();
    expect(r.conversation.customerName).toBe("B");
    expect(parseChatEvent({ page_id: "P1", data: {} })).toBeNull();
  });
  it("tìm SĐT: bỏ ngày tháng, chuẩn hoá", () => {
    expect(findPhones("call 0912.345.678 or 0912 345 678 on 12/03/2027")).toEqual(["0912345678"]);
    expect(findPhones("+61 412 555 018")).toEqual(["+61412555018"]);
    expect(findPhones("2 pax 5 days")).toEqual([]);
    expect(findEmails("A@B.co, a@b.co")).toEqual(["a@b.co"]);
    expect(pancakeTime("2026-12-03T05:13:24")).toBe("2026-12-03T05:13:24.000Z");
  });
});

describe("quyền xử lý lead từ Pancake", () => {
  const u = (role: Role, active = true) => ({ id: "u", email: "u@x", name: "U", role, active, loginMethods: [] }) as unknown as User;
  it("Sales Manager / Quản lý / Quản trị được; Sales, Marketing, Điều hành, Kế toán, tài khoản khoá thì không", () => {
    for (const r of ["ADMIN", "MANAGER", "OPS_MANAGER", "SALES_MANAGER"] as Role[]) expect(canManageChatLeads(u(r))).toBe(true);
    for (const r of ["SALES", "MARKETING", "OPERATOR", "ACCOUNTANT"] as Role[]) expect(canManageChatLeads(u(r))).toBe(false);
    expect(canManageChatLeads(u("SALES_MANAGER", false))).toBe(false);
  });
});
