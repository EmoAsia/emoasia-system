import "server-only";
import { createSign } from "node:crypto";
import { base64url } from "../domain/email";

/** Đăng nhập Google bằng service account (GOOGLE_SERVICE_ACCOUNT_JSON): dùng chung cho Gmail (`sub` = người gửi) và Drive (chính service account) */
const TOKEN_URL = "https://oauth2.googleapis.com/token";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export const hasServiceAccount = () => !!process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();

function serviceAccount(): ServiceAccount {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? "";
  // Nhận JSON thẳng hoặc base64 của JSON
  const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const sa = JSON.parse(json) as Partial<ServiceAccount>;
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON thiếu client_email / private_key");
  return { client_email: sa.client_email, private_key: sa.private_key };
}

/** Địa chỉ để chia sẻ thư mục Drive cho app; khoá thiếu / hỏng → undefined */
export function serviceAccountEmail(): string | undefined {
  if (!hasServiceAccount()) return undefined;
  try { return serviceAccount().client_email; } catch { return undefined; }
}

const b64urlBuf = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Token theo quyền + người được thay mặt, giữ trong bộ nhớ tới gần hết hạn */
const tokens = new Map<string, { token: string; exp: number }>();

export async function googleToken(scope: string, sub?: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const key = `${scope} ${sub ?? ""}`;
  const hit = tokens.get(key);
  if (hit && hit.exp - 60 > now) return hit.token;
  const sa = serviceAccount();
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iss: sa.client_email, ...(sub ? { sub } : {}), scope, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${b64urlBuf(signer.sign(sa.private_key))}`;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google từ chối cấp quyền${sub ? ` gửi cho ${sub}` : ""}: ${j.error_description ?? j.error ?? res.status}`);
  tokens.set(key, { token: j.access_token, exp: now + (j.expires_in ?? 3600) });
  return j.access_token;
}
