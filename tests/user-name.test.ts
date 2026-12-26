import { describe, expect, it } from "vitest";
import { clientName, greetingName } from "@/lib/domain/user-name";

describe("tên gửi khách", () => {
  it("dùng nick name khi có", () => {
    expect(clientName({ name: "Phạm Ngọc Anh", nickname: " Annie " })).toBe("Annie");
    expect(greetingName({ name: "Phạm Ngọc Anh", nickname: "Annie Pham" })).toBe("Annie Pham");
  });
  it("trống thì dùng họ tên, bỏ ghi chú trong ngoặc", () => {
    expect(clientName({ name: "Phạm Ngọc Anh (S2)", nickname: "  " })).toBe("Phạm Ngọc Anh");
    expect(greetingName({ name: "Phạm Ngọc Anh (S2)" })).toBe("Anh");
  });
});
