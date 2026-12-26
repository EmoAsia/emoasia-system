import { describe, expect, it } from "vitest";
import { customerKind, customerKindOf, findCustomer, samePhone } from "@/lib/domain/customer";

describe("Lead hay Khách hàng", () => {
  it("có booking không huỷ → khách hàng; chỉ request / booking huỷ → lead", () => {
    expect(customerKind([])).toBe("LEAD");
    expect(customerKind([{ status: "CANCELLED" }])).toBe("LEAD");
    expect(customerKind([{ status: "CANCELLED" }, { status: "PENDING" }])).toBe("CUSTOMER");
  });
  it("tính theo các request của khách", () => {
    const bk = new Map([["b1", { status: "DONE" }], ["b2", { status: "CANCELLED" }]]);
    const reqs = [
      { customerId: "c1", bookingId: "b1" },
      { customerId: "c2", bookingId: "b2" },
      { customerId: "c2" },
      { customerId: "c3" },
    ];
    expect(customerKindOf("c1", reqs, bk)).toBe("CUSTOMER");
    expect(customerKindOf("c2", reqs, bk)).toBe("LEAD");
    expect(customerKindOf("c3", reqs, bk)).toBe("LEAD");
    expect(customerKindOf(undefined, reqs, bk)).toBe("LEAD");
  });
});

describe("so SĐT", () => {
  it("các cách viết của cùng một số", () => {
    for (const [a, b] of [
      ["0912 345 678", "+84 912 345 678"], ["0912345678", "0084912345678"], ["84912345678", "+84 (0)912.345.678"], ["912345678", "0912345678"],
      ["(415) 555-0123", "+1 415 555 0123"], ["020 7946 0958", "+44 20 7946 0958"], ["+65 9123 4567", "006591234567"],
      // Số trong nước 8 chữ số, "(0)" sau mã nước, viết liền mã nước quên dấu +, ô ghi nhiều số
      ["+65 9123 4567", "9123 4567"], ["+45 12 34 56 78", "12345678"], ["+44 (0)7700 900123", "+44 7700 900123"], ["+49 (0)151 2345 6789", "0151 2345 6789"],
      ["840912345678", "+84 912 345 678"], ["84912345678", "0912 345 678"], ["0987 654 321 / 0912 345 678", "+84 912 345 678"], ["+354 123 4567", "123 4567"],
    ]) expect(samePhone(a, b), `${a} = ${b}`).toBe(true);
  });
  it("trùng 9 số cuối nhưng khác mã nước → người khác, không gộp vào hồ sơ cũ", () => {
    expect(samePhone("+84 912 345 678", "+61 912 345 678")).toBe(false);
    expect(samePhone("+1 391 234 5678", "84912345678")).toBe(false);
    expect(samePhone("12345", "12345")).toBe(false);
    expect(samePhone("+65 9123 4567", "+852 9123 4567")).toBe(false);
    expect(samePhone("0912 345 678", "0812 345 678")).toBe(false);
    expect(samePhone("+45 12 34 56 78", "0912 345 678")).toBe(false);
    expect(samePhone("12 34 56 78", "0912 345 678")).toBe(false);
    const old = [{ id: "c1", name: "A", phone: "+84 912 345 678", phoneKey: "2345678" }];
    expect(findCustomer(old, { phone: "+61 912 345 678" })).toBeUndefined();
    expect(findCustomer(old, { phone: "0912345678" })?.id).toBe("c1");
    expect(findCustomer([{ id: "c2", name: "B", phoneKey: "2345678" }], { phone: "0912345678" })?.id).toBe("c2");
  });
});
