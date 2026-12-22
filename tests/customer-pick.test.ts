import { describe, expect, it } from "vitest";
import { customerPatch, searchCustomers, contactConflictNotice, tripProfilePatch } from "@/lib/domain/customer";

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

describe("sửa request / booking → hồ sơ khách", () => {
  const me = { id: "c1", name: "Ms. Emma Carter", phone: "+61 412 555 018", email: "emma@x.com", nationality: "Australia" };
  const other = { id: "c2", name: "Mr. Bob", phone: "0912 345 678", email: "bob@x.com" };
  it("SĐT / email / quốc tịch ghi đè, tên không đổi (chỉ điền khi trống), ô trống không xoá", () => {
    const r = tripProfilePatch(me, { name: "Carter family", phone: "+61 400 000 111", email: "", nationality: "New Zealand" }, [me, other]);
    expect(r.patch).toEqual({ phone: "+61 400 000 111", phoneKey: "400000111", nationality: "New Zealand" });
    expect(r.conflicts).toEqual([]);
    expect(tripProfilePatch({ ...me, name: "" }, { name: "Emma" }, [me]).patch).toEqual({ name: "Emma" });
  });
  it("SĐT / email đã thuộc khách khác → không ghi, báo lại", () => {
    const r = tripProfilePatch(me, { phone: "+84 912 345 678", email: "BOB@x.com" }, [me, other]);
    expect(r.patch).toEqual({});
    expect(r.conflicts).toEqual([{ field: "phone", owner: "Mr. Bob" }, { field: "email", owner: "Mr. Bob" }]);
    expect(contactConflictNotice(r.conflicts)).toMatch(/SĐT đã thuộc khách Mr\. Bob, email đã thuộc khách Mr\. Bob/);
    expect(contactConflictNotice([])).toBeUndefined();
  });
});
