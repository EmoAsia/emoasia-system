import { describe, expect, it } from "vitest";
import { canManageChatLeads, canReplyChat, canViewChat } from "@/lib/rbac";
import type { Role, User } from "@/lib/domain/types";
import { buildReplyBody, clientIp, pancakeCheckUrl, pancakeMessagesUrl, parseMessagesResponse, parsePancakeEvent, redactToken, replyWindow, stripHtml } from "@/lib/integrations/pancake";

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

import { bestPhone, findEmails, findPhones, parseChatEvent, parseChatMessage, pancakeTime } from "@/lib/integrations/pancake";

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
    expect(findPhones("+44 (0)7700 900123")).toEqual(["+447700900123"]);
    expect(findEmails("A@B.co, a@b.co")).toEqual(["a@b.co"]);
    expect(pancakeTime("2026-12-03T05:13:24")).toBe("2026-12-03T05:13:24.000Z");
  });
});

describe("SĐT trong tin: không nhầm ngày đi / ngân sách", () => {
  it("khoảng ngày và số tiền không phải SĐT", () => {
    for (const t of [
      "25.12.2026 - 05.01.2027", "20-12-2026 - 28-12-2026", "from 2026-12-20 - 2026-12-28", "10/01/2027-17/01/2027", "10.01.27 - 17.01.27",
      "budget 150.000.000 VND", "budget 45.000.000 - 50.000.000", "around $3,500 - $4,000", "3500 USD - 4000 USD", "1.500.000đ - 2.000.000đ", "120200000000000001",
      "10-20 2027 5 pax", "15 - 25 12 2026 2 adults",
    ]) expect(findPhones(t), t).toEqual([]);
  });
  it("số thật cạnh ngày / tiền vẫn nhận, giữ nguyên cách viết phổ biến", () => {
    expect(findPhones("10.01.2027 - 17.01.2027, my whatsapp +44 7700 900999")).toEqual(["+447700900999"]);
    expect(findPhones("arrive 20/12/2026 call 0912.345.678, budget 45.000.000 VND")).toEqual(["0912345678"]);
    expect(findPhones("tel 415-555-0123")).toEqual(["4155550123"]);
    expect(findPhones("84 912 345 678")).toEqual(["84912345678"]);
    expect(findPhones("+45 12.34.56.78")).toEqual(["+4512345678"]);
  });
  it("số người, giờ, ngày đứng ngay sau SĐT không dính vào số; 2 số cạnh nhau tách riêng", () => {
    const au = ["+61412555018"];
    for (const t of ["+61 412 555 018\n2 adults 1 kid", "my whatsapp +61412555018 2 adults", "+61 412 555 018 (4 pax)", "+61 412 555 018. 2 people", "+61 412 555 018 10am", "+61 412 555 018 10:30", "+61 412 555 018 14 May 2027", "+61412555018 12/2027", "+61 412 555 018 2-3 người", "15 days +61 412 555 018"])
      expect(findPhones(t), t).toEqual(au);
    for (const t of ["0912345678 - 0987654321", "0912345678 0987654321", "0912 345 678 / 0987 654 321", "0912345678\n0987654321"]) expect(findPhones(t), t).toEqual(["0912345678", "0987654321"]);
    expect(findPhones("+33 6 12 34 56 78 whatsapp")).toEqual(["+33612345678"]);
    expect(findPhones("+1 (415) 555-0100")).toEqual(["+14155550100"]);
  });
  it("nhiều số: ưu tiên số có mã nước", () => {
    expect(bestPhone(["0912345678", "+447700900999"])).toBe("+447700900999");
    expect(bestPhone(["0912345678"])).toBe("0912345678");
  });
  it("tin trang không có nhân viên gửi = tin tự động", () => {
    const from = (f: Record<string, unknown>) => parseChatMessage({ id: "m", message: "x", from: f }, "P1").auto;
    expect([from({ id: "P1", name: "Trang" }), from({ id: "P1", admin_id: "a1", admin_name: "Sales" }), from({ id: "P1", uid: "u1" }), from({ id: "P1", uid: "u1", is_automated: true }), from({ id: "U1" }), from({ id: "P1", uid: null, admin_name: "Sales" })])
      .toEqual([true, false, false, true, false, false]);
  });
});

describe("quyền xử lý lead từ Pancake", () => {
  const u = (role: Role, active = true) => ({ id: "u", email: "u@x", name: "U", role, active, loginMethods: [] }) as unknown as User;
  it("Sales Manager / Quản lý / Quản trị được; Sales, Marketing, Điều hành, Kế toán, tài khoản khoá thì không", () => {
    for (const r of ["ADMIN", "MANAGER", "SALES_MANAGER"] as Role[]) expect(canManageChatLeads(u(r))).toBe(true);
    for (const r of ["SALES", "MARKETING", "OPERATOR", "OPS_MANAGER", "ACCOUNTANT"] as Role[]) expect(canManageChatLeads(u(r))).toBe(false);
    expect(canManageChatLeads(u("SALES_MANAGER", false))).toBe(false);
  });
});

describe("GĐ2–3: lịch sử tin, trả lời, quy tắc 24h", () => {
  it("đọc kết quả API Get messages: tách tin khách / trang, bỏ HTML", () => {
    const list = parseMessagesResponse(
      {
        success: true,
        messages: [
          { id: "m2", page_id: "P", from: { id: "P", name: "Trang" }, message: "<div>Hello<br>there</div>", inserted_at: "2026-12-01T10:00:00" },
          { id: "m1", from: { id: "U1", name: "Khách A" }, message: "Hi, call me +84 912 345 678", inserted_at: "2026-12-01T09:00:00" },
          { from: { id: "U1" }, message: "không có id" },
        ],
      },
      "P",
    );
    expect(list.map((m) => [m.externalId, m.fromCustomer])).toEqual([["m2", false], ["m1", true]]);
    expect(list[0].body).toBe("Hello\nthere");
    expect(list[1].phones).toEqual(["+84912345678"]);
    expect(list[1].sentAt).toBe("2026-12-01T09:00:00.000Z");
    expect(parseMessagesResponse({ success: false }, "P")).toEqual([]);
    expect(stripHtml("a <3 b")).toBe("a <3 b");
  });
  it("URL tin của hội thoại + phân trang", () => {
    expect(pancakeMessagesUrl("P 1", "c/1", "tok")).toBe("https://pages.fm/api/public_api/v1/pages/P%201/conversations/c%2F1/messages?page_access_token=tok");
    expect(pancakeMessagesUrl("P", "c", "tok", 30)).toContain("current_count=30");
  });
  it("nội dung trả lời: inbox / comment", () => {
    expect(buildReplyBody("INBOX", "hi")).toEqual({ action: "reply_inbox", message: "hi" });
    expect(buildReplyBody("COMMENT", "hi", "cm1")).toEqual({ action: "reply_comment", message_id: "cm1", message: "hi" });
    expect(() => buildReplyBody("COMMENT", "hi")).toThrow();
  });
  it("cảnh báo quá 24h chỉ cho inbox", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(replyWindow("INBOX", "2026-12-03T00:00:00Z", now)).toEqual({ hours: 12, outside24h: false });
    expect(replyWindow("INBOX", "2026-12-01T12:00:00Z", now).outside24h).toBe(true);
    expect(replyWindow("COMMENT", "2026-11-01T12:00:00Z", now).outside24h).toBe(false);
    expect(replyWindow("INBOX", undefined, now).outside24h).toBe(false);
  });
});

describe("quyền xem / trả lời chat", () => {
  const u = (role: Role, id = "u") => ({ id, email: "u@x", name: "U", role, active: true, loginMethods: [] }) as unknown as User;
  const r = { id: "r", salesId: "s1", status: "NEW" } as never;
  const b = { id: "b", salesId: "s1", supportSalesId: "s2" } as never;
  it("trả lời: quản trị / quản lý / sales manager; sales phụ trách hoặc hỗ trợ; điều hành, kế toán, marketing thì không", () => {
    for (const role of ["ADMIN", "MANAGER", "SALES_MANAGER"] as Role[]) expect(canReplyChat(u(role))).toBe(true);
    expect(canReplyChat(u("SALES", "s1"), r)).toBe(true);
    expect(canReplyChat(u("SALES", "s2"), r, b)).toBe(true);
    expect(canReplyChat(u("SALES", "s3"), r, b)).toBe(false);
    expect(canReplyChat(u("SALES", "s1"))).toBe(false);
    for (const role of ["OPS_MANAGER", "OPERATOR", "ACCOUNTANT", "MARKETING"] as Role[]) expect(canReplyChat(u(role), r, b)).toBe(false);
  });
  it("xem: ai xem được chuyến đi (điều hành chỉ xem), trừ Marketing", () => {
    expect(canViewChat(u("OPERATOR"), r, b)).toBe(true);
    expect(canViewChat(u("MARKETING"), r, b)).toBe(false);
  });
});

describe("email giả của Facebook / Instagram", () => {
  it("bỏ qua <số>@facebook.com ở hội thoại và trong tin", async () => {
    const { parseChatEvent, isPlaceholderEmail, realEmail, findEmails } = await import("@/lib/integrations/pancake");
    expect(isPlaceholderEmail("40511269441854403@facebook.com")).toBe(true);
    expect(isPlaceholderEmail("123@instagram.com")).toBe(true);
    expect(isPlaceholderEmail("anna@facebook.com")).toBe(false);
    expect(realEmail("40511269441854403@facebook.com")).toBeUndefined();
    expect(realEmail(" Anna@Example.com ")).toBe("anna@example.com");
    expect(findEmails("mail tôi 40511269441854403@facebook.com hoặc anna@example.com")).toEqual(["anna@example.com"]);
    const r = parseChatEvent({
      page_id: "P1", event_type: "messaging",
      data: { conversation: { id: "C9", type: "INBOX", from: { id: "U9", name: "Ben", email: "40511269441854403@facebook.com" } } },
    });
    expect(r?.conversation.email).toBeUndefined();
  });
});

describe("Pancake — người được gán / nhân viên", async () => {
  const { parseChatEvent, parsePageUsers, pancakeUsersUrl, matchStaffByName, nameKey } = await import("@/lib/integrations/pancake");
  it("đọc assignee_ids của hội thoại; không có trường → undefined (giữ giá trị cũ)", () => {
    const base = { page_id: "P1", event_type: "conversation" };
    expect(parseChatEvent({ ...base, data: { conversation: { id: "C1", assignee_ids: ["u-1", "u-2", "u-1"] } } })!.conversation.assigneeIds).toEqual(["u-1", "u-2"]);
    expect(parseChatEvent({ ...base, data: { conversation: { id: "C1", assignee_ids: [] } } })!.conversation.assigneeIds).toEqual([]);
    expect(parseChatEvent({ ...base, data: { conversation: { id: "C1" } } })!.conversation.assigneeIds).toBeUndefined();
  });
  it("đọc danh sách nhân viên (đang dùng + đã tắt)", () => {
    const r = parsePageUsers({
      success: true,
      users: [{ id: "u-1", name: "Sales A", fb_id: "111" }, { name: "không id" }],
      disabled_users: [{ id: "u-2", name: "Sales B" }, { id: "u-1", name: "trùng" }],
    });
    expect(r).toEqual([
      { id: "u-1", name: "Sales A", fbId: "111", disabled: false },
      { id: "u-2", name: "Sales B", fbId: undefined, disabled: true },
    ]);
    expect(parsePageUsers(null)).toEqual([]);
    expect(pancakeUsersUrl("P 1", "tok")).toBe("https://pages.fm/api/public_api/v1/pages/P%201/users?page_access_token=tok");
  });
  it("ghép theo tên bỏ dấu, chỉ khi đúng 1 người khớp", () => {
    expect(nameKey("  Đỗ  Thị Hằng ")).toBe("do thi hang");
    const m = matchStaffByName(
      [{ id: "s1", name: "do thi hang" }, { id: "s2", name: "Minh" }, { id: "s3", name: "Lan" }],
      [{ id: "a", name: "Đỗ Thị Hằng" }, { id: "b", name: "Minh" }, { id: "c", name: "minh" }],
    );
    expect([...m]).toEqual([["s1", "a"]]);
  });
});

describe("Pancake — quảng cáo", async () => {
  const { parseChatMessage, adIdOf, pancakeAdsUrl, parseAdsResponse, adsSource } = await import("@/lib/integrations/pancake");
  it("lấy ad_id từ đính kèm ad_click (cái cuối)", () => {
    expect(adIdOf([{ type: "photo", url: "https://x" }, { type: "ad_click", ad_id: "111", click_from: "facebook" }, { type: "ad_click", ad_id: "222" }])).toBe("222");
    expect(adIdOf([{ type: "photo" }])).toBeUndefined();
    expect(adIdOf(undefined)).toBeUndefined();
    const m = parseChatMessage({ id: "m1", from: { id: "P1" }, message: "", attachments: [{ type: "ad_click", ad_id: "333" }], inserted_at: "2026-12-01T00:00:00" }, "P1");
    expect(m.adId).toBe("333");
  });
  it("URL + đọc kết quả tra quảng cáo", () => {
    expect(pancakeAdsUrl("P1", "tok", ["1", "2"])).toBe("https://pages.fm/api/public_api/v1/pages/P1/ads?page_access_token=tok&ad_ids=1%2C2");
    expect(parseAdsResponse({ success: true, data: [{ id: "1", name: "Ad A", campaign_name: "C", image_url: "http://insecure" }, { id: "2" }, { name: "x" }] })).toEqual([
      { id: "1", name: "Ad A", campaignId: undefined, campaignName: "C", accountId: undefined, imageUrl: undefined },
      { id: "2", name: undefined, campaignId: undefined, campaignName: undefined, accountId: undefined, imageUrl: undefined },
    ]);
  });
  it("nguồn mặc định FB Ads", () => {
    expect(adsSource(["Fanpage", "FB Ads", "Website"])).toBe("FB Ads");
    expect(adsSource(["Fanpage", "Facebook Ads"])).toBe("Facebook Ads");
    expect(adsSource(["Fanpage", "Website"])).toBeUndefined();
  });
});
