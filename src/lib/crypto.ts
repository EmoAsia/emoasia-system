import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Mã hoá bí mật lưu trong database (token tích hợp…): AES-256-GCM.
 * Khoá: APP_ENCRYPTION_KEY (32 byte, base64) — chỉ đặt ở môi trường Production trên Vercel, nên bản preview / local
 * (dùng chung database) không giải mã được. Chạy local không có DATABASE_URL (dữ liệu tạm trong bộ nhớ) thì dùng khoá dev cố định.
 */
const PREFIX = "v1:";

function key(): Buffer | null {
  const raw = process.env.APP_ENCRYPTION_KEY?.trim();
  if (raw) {
    const k = Buffer.from(raw, "base64");
    if (k.length !== 32) throw new Error("APP_ENCRYPTION_KEY phải là 32 byte (base64)");
    return k;
  }
  if (!process.env.DATABASE_URL) return createHash("sha256").update("emoasia-local-dev-only").digest();
  return null;
}

/** Có khoá để mã hoá / giải mã ở môi trường này không */
export function encryptionAvailable(): boolean {
  try {
    return key() !== null;
  } catch {
    return false;
  }
}

export function encryptSecret(plain: string): string {
  const k = key();
  if (!k) throw new Error("Chưa cấu hình APP_ENCRYPTION_KEY — không lưu được bí mật");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decryptSecret(enc: string): string {
  const k = key();
  if (!k) throw new Error("Chưa cấu hình APP_ENCRYPTION_KEY — không giải mã được");
  if (!enc.startsWith(PREFIX)) throw new Error("Định dạng bí mật không hợp lệ");
  const buf = Buffer.from(enc.slice(PREFIX.length), "base64");
  const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

/** 4 ký tự cuối để nhận diện bí mật trên giao diện */
export const secretHint = (s: string) => (s.length > 8 ? s.slice(-4) : "");

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Mã bí mật ngẫu nhiên an toàn cho URL */
export const randomToken = (bytes = 24) => randomBytes(bytes).toString("base64url");

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}
