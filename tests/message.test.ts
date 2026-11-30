import { describe, expect, it } from "vitest";
import { firstName, mailtoLink, messageVars, renderTemplate, whatsappLink } from "@/lib/domain/message";

describe("mẫu tin", () => {
  it("tên gọi bỏ danh xưng", () => {
    expect(firstName("Ms. Alice Walker")).toBe("Alice");
    expect(firstName("Mr Kevin Tran")).toBe("Kevin");
    expect(firstName("Diana Walker (2 pax)")).toBe("Diana");
  });
  it("thay biến; thiếu dữ liệu thì để [biến]", () => {
    const v = messageVars({ customer: "Ms. Alice Walker", sales: "Trang", code: "X1", startDate: "2027-01-20", total: 45_000_000, paid: 15_000_000 });
    expect(renderTemplate("Hi {{first_name}}, tour {{code}} on {{start_date}}. Balance {{balance}}. {{next_due_date}}", v)).toBe(
      "Hi Alice, tour X1 on 20 Jan 2027. Balance 30,000,000 VND. [next_due_date]",
    );
  });
  it("link WhatsApp / email", () => {
    expect(whatsappLink("+63 917 123 4567", "Hi there")).toBe("https://wa.me/639171234567?text=Hi%20there");
    expect(mailtoLink("a@b.com", "S", "B\nC")).toBe("mailto:a@b.com?subject=S&body=B%0AC");
  });
});
