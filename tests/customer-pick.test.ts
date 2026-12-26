import { describe, expect, it } from "vitest";
import { customerPatch, searchCustomers, contactConflictNotice, duplicateContacts, mergeCustomer, otherPerson, tripProfilePatch } from "@/lib/domain/customer";

describe("customerPatch", () => {
  const cur = { name: "Ms. Anna Lee", phone: "+61 400 000 111", email: "", nationality: "" };
  it("overwrite: ô có nhập mà khác hồ sơ → ghi đè, ô trống không xoá", () => {
    expect(customerPatch(cur, { name: "Ms. Anna Lee", phone: "+61 400 000 222", email: "a@x.com", nationality: "" }, "overwrite")).toEqual({
      phone: "+61 400 000 222",
      phoneKey: "0000222",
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
    expect(r.patch).toEqual({ phone: "+61 400 000 111", phoneKey: "0000111", nationality: "New Zealand" });
    expect(r.conflicts).toEqual([]);
    expect(tripProfilePatch({ ...me, name: "" }, { name: "Emma" }, [me]).patch).toEqual({ name: "Emma" });
  });
  it("SĐT / email đã thuộc khách khác → không ghi, báo lại", () => {
    const r = tripProfilePatch(me, { phone: "+84 912 345 678", email: "BOB@x.com" }, [me, other]);
    expect(r.patch).toEqual({});
    expect(r.conflicts).toEqual([{ field: "phone", owner: "Mr. Bob", ownerId: "c2" }, { field: "email", owner: "Mr. Bob", ownerId: "c2" }]);
    expect(contactConflictNotice(r.conflicts)).toMatch(/SĐT đã thuộc khách Mr\. Bob, email đã thuộc khách Mr\. Bob/);
    expect(contactConflictNotice([])).toBeUndefined();
  });
});

describe("gộp 2 hồ sơ khách", () => {
  it("ô một bên có thì lấy bên đó; cả hai có thì theo bên giữ, SĐT không dùng vào ghi chú", () => {
    const a = { name: "Emma", phone: "0911 111 111", nationality: "Australia", note: "ăn chay" }, b = { name: "Ms. Emma Carter", phone: "+84 922 222 222", email: "e@x.com", note: "ăn chay" };
    expect(mergeCustomer(a, b)).toEqual({ name: "Emma", phone: "0911 111 111", email: "e@x.com", nationality: "Australia", note: "ăn chay\nSĐT khác: +84 922 222 222" });
    expect(mergeCustomer(a, b, ["name", "phone"])).toMatchObject({ name: "Ms. Emma Carter", phone: "+84 922 222 222", note: "ăn chay\nSĐT khác: 0911 111 111" });
    // Cùng một số viết khác kiểu → không ghi thừa
    expect(mergeCustomer({ phone: "0911 111 111" }, { phone: "+84 911 111 111" }).note).toBeUndefined();
  });
  it("tìm hồ sơ trùng liên hệ", () => {
    const xs = [{ id: "1", name: "A", phone: "0911 111 111" }, { id: "2", name: "B", phone: "+84 911 111 111" }, { id: "3", name: "C", phone: "+61 911 111 111" }, { id: "4", name: "D", email: "d@x.com" }, { id: "5", name: "E", email: "D@x.com " }];
    // Số không ghi mã nước (1) có thể là cả hai; +84 (2) và +61 (3) thì chắc chắn khác nhau
    expect(Object.fromEntries(duplicateContacts(xs))).toEqual({ 1: ["2", "3"], 2: ["1"], 3: ["1"], 4: ["5"], 5: ["4"] });
  });
  it("tên khác hẳn thì không tự ghép", () => {
    expect([otherPerson("Mr. Test Bravo", "Mr. Noah Wilson"), otherPerson("Noah W", "Mr. Noah Wilson"), otherPerson("Trần Đạt", "Mr. Dat Tran")]).toEqual([true, false, false]);
  });
});
