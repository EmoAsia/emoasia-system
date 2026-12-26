import { describe, expect, it } from "vitest";
import { firstName, mailtoLink, messageVars, renderTemplate, whatsappLink } from "@/lib/domain/message";

describe("mẫu tin", () => {
  it("tên gọi bỏ danh xưng", () => {
    expect(firstName("Ms. Alice Walker")).toBe("Alice");
    expect(firstName("Mr Kevin Tran")).toBe("Kevin");
    expect(firstName("Diana Walker (2 pax)")).toBe("Diana");
  });
  it("thay biến; thiếu dữ liệu thì để [biến]", () => {
    const v = messageVars({ customer: "Ms. Alice Walker", sales: "Trang", bookingNo: "X1", startDate: "2027-01-20", total: 45_000_000, paid: 15_000_000 });
    expect(renderTemplate("Hi {{first_name}}, tour {{code}} on {{start_date}}. Balance {{balance}}. {{next_due_date}}", v)).toBe(
      "Hi Alice, tour X1 on 20 Jan 2027. Balance 30,000,000 VND. [next_due_date]",
    );
  });
  it("link WhatsApp / email", () => {
    expect(whatsappLink("+63 917 123 4567", "Hi there")).toBe("https://wa.me/639171234567?text=Hi%20there");
    expect(mailtoLink("a@b.com", "S", "B\nC")).toBe("mailto:a@b.com?subject=S&body=B%0AC");
  });
});

import { describe as d2, expect as e2, it as i2 } from "vitest";
d2("biến tiền theo tiền tệ booking (db/0150)", () => {
  i2("booking USD: tổng / còn lại hiện USD theo tỷ giá booking", () => {
    const v = messageVars({ customer: "Ms. Alice Walker", total: 38_250_000, paid: 12_750_000, currency: "USD", fxRate: 25_500 });
    e2(v.total).toBe("$1,500");
    e2(v.balance).toBe("$1,000");
    e2(messageVars({ customer: "A", total: 45_000_000 }).total).toBe("45,000,000 VND");
  });
  i2("có invoice: dùng nguyên số ghi trên invoice, kèm link", () => {
    const v = messageVars({ customer: "A", total: "$844", paid: "$253", balance: "$591", nextDue: { amount: "$591", dueDate: "2027-01-05" }, invoiceLink: "https://x/i/abc", currency: "VND" });
    e2(renderTemplate("{{next_due_amount}} due {{next_due_date}} · {{paid}} of {{total}} · {{balance}} · {{invoice_link}}", v)).toBe("$591 due 5 Jan 2027 · $253 of $844 · $591 · https://x/i/abc");
  });
});
