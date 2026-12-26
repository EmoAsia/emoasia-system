import { describe, expect, it } from "vitest";
import { hasHidden, maskContacts } from "@/lib/mcp/mask";

/** Số trong ví dụ là số thử (dải dành cho phim ảnh / tài liệu) */
describe("che liên hệ và giấy tờ khách trong chữ gửi cho AI", () => {
  it.each([
    ["Call me +44 7700 900999 or a@b.com", "Call me [SĐT ẩn] or [email ẩn]"],
    ["ring 0901.234.567 on 15.04.2027, x@y.vn", "ring [SĐT ẩn] on 15.04.2027, [email ẩn]"],
    ["(555) 010-0199", "([SĐT ẩn]"],
    ["84.900.000.001", "[SĐT ẩn]"],
    ["0912345678 - 0987654321", "[SĐT ẩn] - [SĐT ẩn]"],
    ["0912345678 đã gọi", "[SĐT ẩn] đã gọi"],
    ["9123 4567", "[SĐT ẩn]"],
    ["passport N7654321", "passport [hộ chiếu ẩn]"],
    ["Passport No: 123456789, hộ chiếu C01X00T47", "Passport No: [hộ chiếu ẩn], hộ chiếu [hộ chiếu ẩn]"],
    ["B1234567 hết hạn 2030-01-05", "[hộ chiếu ẩn] hết hạn 2030-01-05"],
  ])("%s", (a, b) => expect(maskContacts(a)).toBe(b));

  it.each([
    "Đến 2027-04-15 2027-04-20, về 20/04/2027", "Cọc 33.480.000đ, còn 1.200.000", "EA26-0142-INV1", "VN123 HAN 08:30 - SGN 10:45", "passport expired", "5 khách, 7N6Đ, phòng 1203 - 1204",
    "Tour 1504S10SMITH8D2P", "", "VN257 25JAN HAN-DAD 0815 0935", "2027-01-16 - 2027-01-20", "Khách trả 12.500.000đ, cọc 12500000 VND, còn USD 15000000", "1.250.000 - 2.500.000",
  ])("giữ nguyên: %s", (t) => expect(maskContacts(t)).toBe(t));

  it("nhận ra chữ đã che trong dữ liệu AI gửi lại", () => {
    expect(hasHidden({ note: "gọi [SĐT ẩn]" })).toBe(true);
    expect(hasHidden({ days: [{ body: "x [email ẩn]" }], n: 1 })).toBe(true);
    expect(hasHidden({ note: "bình thường", x: null })).toBe(false);
  });
});
