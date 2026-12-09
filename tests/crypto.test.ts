import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("mã hoá bí mật (AES-256-GCM)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it("mã hoá → giải mã đúng; mỗi lần mã hoá ra chuỗi khác; sửa 1 ký tự thì báo lỗi", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    vi.stubEnv("DATABASE_URL", "postgres://x");
    const { encryptSecret, decryptSecret, encryptionAvailable, secretHint } = await import("@/lib/crypto");
    expect(encryptionAvailable()).toBe(true);
    const a = encryptSecret("page-token-123456");
    expect(a).not.toContain("page-token");
    expect(encryptSecret("page-token-123456")).not.toBe(a);
    expect(decryptSecret(a)).toBe("page-token-123456");
    // Đổi hẳn 1 bit của dữ liệu (không sửa ký tự base64 — có thể chỉ trúng bit đệm, dữ liệu không đổi → test chập chờn)
    const [prefix, b64] = [a.slice(0, a.indexOf(":") + 1), a.slice(a.indexOf(":") + 1)];
    for (const pos of [0, 12, -1]) { // IV, auth tag, ciphertext
      const buf = Buffer.from(b64, "base64");
      buf[pos < 0 ? buf.length + pos : pos] ^= 1;
      expect(() => decryptSecret(prefix + buf.toString("base64"))).toThrow();
    }
    expect(secretHint("page-token-123456")).toBe("3456");
  });

  it("có DATABASE_URL mà không có khoá (preview) → không mã hoá / giải mã được", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    vi.stubEnv("DATABASE_URL", "postgres://x");
    const { encryptSecret, encryptionAvailable } = await import("@/lib/crypto");
    expect(encryptionAvailable()).toBe(false);
    expect(() => encryptSecret("x")).toThrow(/APP_ENCRYPTION_KEY/);
  });

  it("khoá sai độ dài bị từ chối", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(16).toString("base64"));
    const { encryptionAvailable } = await import("@/lib/crypto");
    expect(encryptionAvailable()).toBe(false);
  });
});
