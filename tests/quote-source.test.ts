import { describe, expect, it } from "vitest";
import type { QuoteLine } from "@/lib/domain/quote";
import { mentionsName, retripLines, stripGreeting, tripDiffers, tripPeople } from "@/lib/domain/quote-source";

const line = (o: Partial<QuoteLine>): QuoteLine => ({ sort: 0, dayNo: 1, productId: "p", category: "TICKET", name: "Vé", unit: "TICKET", unitCost: 100, quantity: 4, times: 1, ...o });
const from = { adults: 4, children: 0, rooms: 2 }, to = { adults: 2, children: 0, rooms: 1 };
// Giá danh mục cho chuyến mới
const o = { costOf: (l: { productId?: string | null }) => (l.productId ? 150 : undefined), groupOf: () => undefined };

describe("retripLines — báo giá khách khác sang chuyến mới", () => {
  it("số lượng tự tính và giá danh mục tính lại theo chuyến mới", () => {
    const r = retripLines([line({}), line({ category: "HOTEL", unit: "ROOM_NIGHT", quantity: 2, times: 3 })], 4, from, to, o);
    expect(r.lines.map((l) => [l.quantity, l.times, l.unitCost])).toEqual([[2, 1, 150], [1, 3, 150]]);
    expect(r.kept).toEqual([]);
  });
  it("giá sửa tay, dòng tự nhập: giữ giá cũ và báo để kiểm lại; số lượng sửa tay giữ nguyên", () => {
    const r = retripLines([line({ unitCost: 80, costManual: true, name: "Giá thương lượng" }), line({ productId: null, name: "FOC", unitCost: 500, quantity: 1 }), line({ quantity: 7 })], 4, from, to, o);
    expect(r.lines.map((l) => [l.quantity, l.unitCost])).toEqual([[2, 80], [1, 500], [7, 150]]);
    expect(r.kept.map((l) => l.name)).toEqual(["Giá thương lượng", "FOC"]);
  });
  it("chuyến mới chưa có ngày đến: giữ giá cũ", () => {
    const r = retripLines([line({})], 4, from, to, { ...o, costOf: () => undefined });
    expect(r.lines[0].unitCost).toBe(100);
    expect(r.kept).toHaveLength(1);
  });
});

describe("bản báo giá so với chuyến hiện tại", () => {
  const q = { adults: 4, children: 1, startDate: "2027-03-10" };
  it("request ghi khoảng khách: bản nằm trong khoảng thì không phải đã đổi, ngoài khoảng thì lấy số ít nhất", () => {
    expect(tripDiffers(q, { pax: 4, paxMax: 6 })).toBe(false);
    expect(tripPeople(q, { pax: 4, paxMax: 6 })).toEqual({ adults: 4, children: 1, infants: 0 });
    expect(tripDiffers(q, { pax: 6, paxMax: 8 })).toBe(true);
    expect(tripPeople(q, { pax: 6, paxMax: 8 })).toEqual({ adults: 6, children: 0, infants: 0 });
  });
  it("booking ghi rõ người lớn / trẻ em; chỗ chưa ghi thì không tính là khác", () => {
    expect(tripDiffers(q, { pax: 5, adults: 5, children: 0 })).toBe(true);
    expect(tripDiffers(q, {})).toBe(false);
    expect(tripDiffers(q, { startDate: "2027-03-11", pax: 5 })).toBe(true);
  });
});

describe("mentionsName", () => {
  it("đúng cả chữ, bỏ danh xưng và chữ ngắn", () => {
    expect(mentionsName("Welcome Hannah to Hanoi!", "Ms. Hannah Schmidt")).toBe(true);
    expect(mentionsName("Hannahville", "Ms. Hannah Schmidt")).toBe(false);
    expect(mentionsName("Miss the bus to Ha Long", "Miss Ha Le")).toBe(false);
  });
  it("tên ngắn cũng nhận ra khi viết hoa; chữ thường gặp chỉ tính sau lời chào hoặc cạnh phần tên khác", () => {
    expect(mentionsName("Our family tour with Lee and Kim", "Ms. Kim Lee")).toBe(true);
    expect(mentionsName("Dear Bob", "Mr. Bob Lee")).toBe(true);
    expect(mentionsName("bob the boat", "Mr. Bob Lee")).toBe(false);
    expect(mentionsName("Cruise on Ha Long Bay in May", "Mr. Long May")).toBe(false);
    expect(mentionsName("Dear Long, welcome", "Mr. Long Tran")).toBe(true);
    expect(mentionsName("Trip of Long Tran", "Mr. Long Tran")).toBe(true);
  });
  it("bỏ câu chào đầu lời mở đầu, giữ câu chào bằng biến", () => {
    expect(stripGreeting("Dear Ms. Emma Carter, thank you for choosing us.")).toBe("Thank you for choosing us.");
    expect(stripGreeting("Hi Kim!\nHere is your trip.")).toBe("Here is your trip.");
    expect(stripGreeting("Dear {{first_name}}, welcome")).toBe("Dear {{first_name}}, welcome");
    expect(stripGreeting("Four easy days in Hanoi")).toBe("Four easy days in Hanoi");
  });
});

describe("tripDiffers — bản báo giá so với request / booking", () => {
  const q = { adults: 2, children: 1, startDate: "2027-02-14" };
  it("chỗ chuyến chưa ghi thì không tính là khác; request so tổng số khách, booking so từng loại", () => {
    expect(tripDiffers(q, {})).toBe(false);
    expect(tripDiffers(q, { startDate: "2027-02-14", pax: 3 })).toBe(false);
    expect(tripDiffers(q, { pax: 4 })).toBe(true);
    expect(tripDiffers(q, { startDate: "2027-05-10", pax: 3 })).toBe(true);
    expect(tripDiffers(q, { pax: 3, adults: 3, children: 0 })).toBe(true);
  });
});
