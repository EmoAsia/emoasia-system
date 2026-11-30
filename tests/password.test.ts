import { describe, expect, it } from "vitest";
import { generateTempPassword, hashPassword, passwordPolicyError, verifyPassword } from "@/lib/auth/password";

describe("mật khẩu", () => {
  it("băm và kiểm tra đúng/sai", async () => {
    const h = await hashPassword("Emo2026secure");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(h).not.toContain("Emo2026secure");
    expect(await verifyPassword("Emo2026secure", h)).toBe(true);
    expect(await verifyPassword("emo2026secure", h)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
  it("mỗi lần băm có salt khác nhau", async () => {
    expect(await hashPassword("abc123def4")).not.toBe(await hashPassword("abc123def4"));
  });
  it("chính sách mật khẩu", () => {
    expect(passwordPolicyError("short1")).toBeTruthy();
    expect(passwordPolicyError("onlyletterss")).toBeTruthy();
    expect(passwordPolicyError("1234567890")).toBeTruthy();
    expect(passwordPolicyError("goodpass123")).toBeNull();
  });
  it("mật khẩu tạm đạt chính sách", () => {
    for (let i = 0; i < 50; i++) expect(passwordPolicyError(generateTempPassword())).toBeNull();
  });
});
