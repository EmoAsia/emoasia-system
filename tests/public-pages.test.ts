import { describe, expect, it } from "vitest";
import { firstName, renderTemplate, whatsappLink } from "@/lib/domain/message";
import { textToHtml } from "@/lib/domain/email";
import { includedFromLines } from "@/lib/domain/included";
import { depositText, plainText, quoteValidUntil, richInline } from "@/lib/domain/program";
import { readFileSync, readdirSync } from "node:fs";
import { programChanges } from "@/lib/domain/program-diff";
import { isLinkPreviewBot } from "@/lib/domain/preview-bot";
import { programPriceTable } from "@/lib/domain/quote-tiers";

/** Lỗi trên các trang / tin khách, NCC, guide đọc — tìm được khi rà 12/2026 */
describe("trang và tin gửi khách", () => {
  it("hạn báo giá tính từ ngày gửi theo giờ Việt Nam (gửi 0h–7h sáng không mất 1 ngày)", () => {
    // 01:30 ngày 10/12 giờ VN = 18:30 ngày 09/12 UTC
    expect(quoteValidUntil(undefined, "2026-12-09T18:30:00.000Z", 14)).toBe("2026-12-24");
    expect(quoteValidUntil(undefined, "2026-12-10", 14)).toBe("2026-12-24");
  });
  it("ngày của mốc thời gian lấy theo giờ Việt Nam (vnDay), không cắt chuỗi UTC", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const cut = /\b\w*(sentAt|SentAt|confirmedAt|ConfirmedAt|iewedAt|createdAt|updatedAt|checkedAt|CheckedAt)[!?]?\.slice\(0, ?10\)/g;
    // quoteSentAt của request là cột kiểu ngày
    const bad = files.flatMap((f) => [...readFileSync(`src/${f}`, "utf8").matchAll(cut)].filter((m) => !m[0].startsWith("quoteSentAt")).map((m) => `${f}: ${m[0]}`));
    expect(bad).toEqual([]);
  });
  it("câu cọc: 100% là trả đủ, 0% là trả khi đến", () => {
    expect([depositText(30, false), depositText(30, true), depositText(100, true), depositText(0, false), depositText(0, true)]).toEqual([
      "Deposit 30% to confirm · balance on arrival", "Deposit 30% of land tour + 100% of airfare to confirm · balance on arrival", "Full payment to confirm", "Payment on arrival", "100% of airfare to confirm · balance on arrival",
    ]);
  });
  it("hạng sao 4* / 5* không bị hiểu là chữ nghiêng", () => {
    const s = "Choose a 4* hotel or a 5* resort";
    expect(richInline(s)).toEqual([{ text: s }]);
    expect(plainText(s)).toBe(s);
    expect(richInline("a *nice* **day**, 5* hotel").filter((x) => x.i || x.b).map((x) => x.text)).toEqual(["nice", "day"]);
  });
  it("Bao gồm: 2 hạng phòng cùng đêm chỉ tính số đêm 1 lần", () => {
    const h = (dayNo: number, name: string, times: number) => ({ dayNo, category: "HOTEL" as const, name, unit: "ROOM_NIGHT" as const, times, quantity: 1 });
    expect(includedFromLines([h(1, "Lotus Hotel – Deluxe", 2), h(1, "Lotus Hotel – Family", 2), h(3, "River Lodge – Deluxe", 1)], [])[0].bodyEn).toBe("2 nights at Lotus Hotel, 1 night at River Lodge");
  });
  it("tên gọi của cặp vợ chồng không ra “&” / “and”", () => {
    expect(firstName("Mr & Mrs Smith")).toBe("Smith");
    expect(firstName("Mr. and Mrs. Smith")).toBe("Smith");
    expect(firstName("Mr. John & Mrs. Jane Smith")).toBe("John");
    expect(firstName("Drew Barton")).toBe("Drew");
  });
  it("biến viết hoa / có khoảng trắng vẫn được thay", () => {
    expect(renderTemplate("Hi {{ First_Name }}", { first_name: "Emma" })).toBe("Hi Emma");
  });
  it("link WhatsApp: bỏ 00 / +84 (0); số trong nước của NCC, nhân viên thêm mã 84", () => {
    expect(whatsappLink("0061 412 555 018", "x")).toContain("wa.me/61412555018?");
    expect(whatsappLink("(+84) 089 621 2988", "x")).toContain("wa.me/84896212988?");
    expect(whatsappLink("0900 000 123", "x", "VN")).toContain("wa.me/84900000123?");
    // Số khách không rõ nước: không đoán (có thể mở nhầm chat của người khác)
    expect(whatsappLink("0412 555 018", "x")).toContain("wa.me/0412555018?");
  });
  it("email: link trong ngoặc kép / ngoặc nhọn không dính ký tự thừa", () => {
    expect(textToHtml('See "https://a.com/x?a=1&b=2" or <https://b.com/y>.')).toContain(
      'See &quot;<a href="https://a.com/x?a=1&amp;b=2">https://a.com/x?a=1&amp;b=2</a>&quot; or &lt;<a href="https://b.com/y">https://b.com/y</a>&gt;.',
    );
  });
  it("tên khách sạn mới chứa tên cũ: nội dung đã sửa thì không nhắc thay nữa", () => {
    const day = (descriptionEn: string) => [{ dayNo: 1, descriptionEn }];
    const line = (name: string) => [{ dayNo: 1, category: "HOTEL" as const, name, unit: "ROOM_NIGHT" as const, times: 1 }];
    const h = (text: string) => programChanges({ days: day("Stay at Lotus"), lines: line("Lotus") }, { days: day(text), lines: line("Lotus Grand") })[0].hotel;
    expect(h("Stay at Lotus")?.inText).toBe(true);
    expect(h("Stay at Lotus Grand")?.inText).toBe(false);
  });
  it("bảng giá nhiều cỡ nhóm: vé tính theo đoàn × số lượng ghi rõ số lượng", () => {
    const q = {
      adults: 4, children: 0, rooms: 2, marginLand: 0, marginFlight: 0, marginOverseas: 0, usdRate: 25_000, pricePerPaxUsd: 0, pricingMode: "MANUAL" as const, currency: "USD" as const,
      paxTiers: [{ pax: 6, price: 90 }],
      priceLines: [{ category: "LAND_VN" as const, price: 100, per: "PAX" as const, quantity: 4 }, { category: "FLIGHT" as const, price: 200, per: "GROUP" as const, quantity: 2 }],
    };
    expect(programPriceTable(q, []).find((r) => r.value === "200 USD / group")?.sub).toBe("× 2");
  });
  it("bot xem trước link không tính là khách mở; trình duyệt trong app chat thì có", () => {
    for (const ua of ["WhatsApp/2.23.20.0", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Mozilla/5.0 (compatible; Googlebot/2.1)", "Slackbot-LinkExpanding 1.0", "TelegramBot (like TwitterBot)"])
      expect(isLinkPreviewBot(ua), ua).toBe(true);
    for (const ua of ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/440.0]", "Mozilla/5.0 (Linux; Android 12; CUBOT NOTE 30) Chrome/120 Mobile", "Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Zalo android/12100", null])
      expect(isLinkPreviewBot(ua), String(ua)).toBe(false);
  });
});
