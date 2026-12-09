import { describe, expect, it } from "vitest";
import { customerPatch, searchCustomers } from "@/lib/domain/customer";

describe("customerPatch", () => {
  const cur = { name: "Ms. Anna Lee", phone: "+61 400 000 111", email: "", nationality: "" };
  it("overwrite: ô có nhập mà khác hồ sơ → ghi đè, ô trống không xoá", () => {
    expect(customerPatch(cur, { name: "Ms. Anna Lee", phone: "+61 400 000 222", email: "a@x.com", nationality: "" }, "overwrite")).toEqual({
      phone: "+61 400 000 222",
      phoneKey: "400000222",
      email: "a@x.com",
    });
  });
  it("fill: chỉ điền ô hồ sơ đang trống", () => {
    expect(customerPatch(cur, { name: "Anna", phone: "+61 400 000 222", email: "a@x.com", nationality: "Australia" }, "fill")).toEqual({
      email: "a@x.com",
      nationality: "Australia",
    });
  });
  it("không có gì khác → rỗng", () => {
    expect(customerPatch(cur, { name: " Ms. Anna Lee " }, "overwrite")).toEqual({});
  });
});

describe("searchCustomers", () => {
  const list = [
    { id: "1", name: "Ms. Emma Carter", phone: "+44 7700 900456", email: "emma@example.com", createdAt: "2026-01-01" },
    { id: "2", name: "Emily Carter", phone: "+61 400 555 210", createdAt: "2026-02-01" },
    { id: "3", name: "Nguyễn Văn Đức", email: "duc@example.com", createdAt: "2026-03-01" },
  ];
  it("tìm theo từ đầu tên, xếp khớp đầu trước", () => {
    expect(searchCustomers(list, "carter").map((c) => c.id)).toEqual(["2", "1"]);
    expect(searchCustomers(list, "emily").map((c) => c.id)).toEqual(["2"]);
  });
  it("gõ không dấu", () => {
    expect(searchCustomers(list, "duc").map((c) => c.id)).toEqual(["3"]);
  });
  it("theo SĐT / email", () => {
    expect(searchCustomers(list, "555 210").map((c) => c.id)).toEqual(["2"]);
    expect(searchCustomers(list, "emma@").map((c) => c.id)).toEqual(["1"]);
  });
  it("dưới 2 ký tự → không tìm", () => {
    expect(searchCustomers(list, "e")).toEqual([]);
  });
});
