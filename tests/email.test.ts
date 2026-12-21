import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { base64url, buildMime, emailFooter, encodeHeader, isEmail, parseEmailList, textToHtml, withFooter } from "@/lib/domain/email";
import { canSendFrom, emailConfig } from "@/lib/email/config";
import { emailSendEnabled } from "@/lib/features";

const decodeWord = (s: string) =>
  s.replace(/\r\n /g, "").replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b: string) => Buffer.from(b, "base64").toString("utf8"));

describe("địa chỉ email", () => {
  it("kiểm địa chỉ", () => {
    expect(isEmail("an.nguyen@example.com")).toBe(true);
    expect(isEmail("an@sub.example.co.uk")).toBe(true);
    expect(isEmail("an@example")).toBe(false);
    expect(isEmail("an example@x.com")).toBe(false);
    expect(isEmail("")).toBe(false);
  });
  it("tách danh sách: dấu phẩy / chấm phẩy / khoảng trắng, bỏ trùng, chữ thường", () => {
    expect(parseEmailList("A@x.com, b@y.com; a@X.com  <c@z.com>")).toEqual({ ok: ["a@x.com", "b@y.com", "c@z.com"], bad: [] });
    expect(parseEmailList("a@x.com, sai@, ").bad).toEqual(["sai@"]);
    expect(parseEmailList(undefined)).toEqual({ ok: [], bad: [] });
  });
});

describe("nội dung thư", () => {
  it("chữ → HTML: escape, đoạn, xuống dòng, link", () => {
    const h = textToHtml("Hi <b>Anna</b>,\nline 2\n\nSee https://app.example.com/p/abc.\n");
    expect(h).toContain("Hi &lt;b&gt;Anna&lt;/b&gt;,<br>line 2");
    expect(h).toContain('<a href="https://app.example.com/p/abc">https://app.example.com/p/abc</a>.');
    expect(h.match(/<p /g)).toHaveLength(2);
  });
  it("chân thư: tên, công ty, liên hệ; không thêm lần 2", () => {
    const f = emailFooter({ name: "Sales A", email: "a@x.com", whatsapp: "+84 900" }, { companyName: "EMO", companyWebsite: "www.x.com" });
    expect(f).toBe("--\nSales A\nEMO\nWhatsApp +84 900 · a@x.com\nwww.x.com");
    const once = withFooter("Hello", f);
    expect(withFooter(once, f)).toBe(once);
  });
});

describe("MIME", () => {
  it("tiêu đề có dấu → encoded-word, giải lại đúng", () => {
    expect(encodeHeader("Booking confirmation")).toBe("Booking confirmation");
    const s = "Yêu cầu đặt dịch vụ — Khách sạn Hội An Riverside Resort & Spa 4 sao";
    const e = encodeHeader(s);
    expect(e).toMatch(/^=\?UTF-8\?B\?/);
    expect(e.split("\r\n ").every((w) => w.length <= 75)).toBe(true);
    expect(decodeWord(e)).toBe(s);
  });
  it("dựng thư multipart: header, 2 phần base64", () => {
    const mime = buildMime(
      { from: { name: "Trần Thị B", email: "b@x.com" }, to: ["k@y.com"], cc: ["c@y.com"], subject: "Chào", text: "Xin chào\nhttps://e.com" },
      { boundary: "BB", date: new Date("2026-12-21T00:00:00Z") },
    );
    expect(mime).toContain("To: k@y.com\r\nCc: c@y.com\r\n");
    expect(mime).toMatch(/From: =\?UTF-8\?B\?[^?]+\?= <b@x\.com>/);
    expect(decodeWord(mime.match(/Subject: (.*)/)![1])).toBe("Chào");
    expect(mime).toContain('Content-Type: multipart/alternative; boundary="BB"');
    const parts = mime.split("--BB").slice(1, 3);
    const text = Buffer.from(parts[0].split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(text).toBe("Xin chào\nhttps://e.com");
    expect(parts[1]).toContain("text/html");
    expect(mime.trimEnd().endsWith("--BB--")).toBe(true);
  });
  it("base64url không có + / =", () => {
    expect(base64url("??>>~~")).not.toMatch(/[+/=]/);
  });
});

describe("chế độ gửi", () => {
  const full = { VERCEL_ENV: "production", GOOGLE_SERVICE_ACCOUNT_JSON: "{}", GMAIL_DOMAINS: "Example.com, b.vn" };
  it("chỉ gửi thật ở Production khi đủ cấu hình", () => {
    expect(emailConfig(full)).toMatchObject({ mode: "live", domains: ["example.com", "b.vn"] });
    expect(emailConfig({ ...full, VERCEL_ENV: "preview" }).mode).toBe("log");
    expect(emailConfig({ ...full, EMAIL_MODE: "log" }).mode).toBe("log");
    expect(emailConfig({ ...full, GOOGLE_SERVICE_ACCOUNT_JSON: "" }).reason).toMatch(/GOOGLE_SERVICE_ACCOUNT_JSON/);
    expect(emailConfig({ ...full, GMAIL_DOMAINS: "" }).reason).toMatch(/GMAIL_DOMAINS/);
    expect(emailConfig({}).mode).toBe("log");
  });
  it("gửi thật: chỉ địa chỉ thuộc tên miền Workspace; log: ai cũng thử được", () => {
    const live = emailConfig(full);
    expect(canSendFrom("a@example.com", live)).toBe(true);
    expect(canSendFrom("a@gmail.com", live)).toBe(false);
    expect(canSendFrom("a@gmail.com", emailConfig({}))).toBe(true);
  });
  it("cờ emailSend mặc định tắt", () => {
    expect(emailSendEnabled({ features: {} })).toBe(false);
    expect(emailSendEnabled({ features: { emailSend: true } })).toBe(true);
  });
});
