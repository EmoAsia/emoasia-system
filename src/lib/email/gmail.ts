import "server-only";
import { createSign } from "node:crypto";
import { base64url } from "../domain/email";

/**
 * Gửi qua Gmail API bằng service account có domain-wide delegation (chỉ quyền gmail.send):
 * ký JWT với sub = địa chỉ người gửi → access token → users.messages.send. Thư nằm trong Sent của người gửi,
 * khách trả lời về thẳng Gmail của họ. App không đọc hộp thư.
 */
const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

function serviceAccount(): ServiceAccount {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? "";
  // Nhận JSON thẳng hoặc base64 của JSON
  const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const sa = JSON.parse(json) as Partial<ServiceAccount>;
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON thiếu client_email / private_key");
  return { client_email: sa.client_email, private_key: sa.private_key };
}

const b64urlBuf = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Token theo người gửi, giữ trong bộ nhớ tới gần hết hạn */
const tokens = new Map<string, { token: string; exp: number }>();

async function accessToken(sender: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const hit = tokens.get(sender);
  if (hit && hit.exp - 60 > now) return hit.token;
  const sa = serviceAccount();
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iss: sa.client_email, sub: sender, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${b64urlBuf(signer.sign(sa.private_key))}`;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google từ chối cấp quyền gửi cho ${sender}: ${j.error_description ?? j.error ?? res.status}`);
  tokens.set(sender, { token: j.access_token, exp: now + (j.expires_in ?? 3600) });
  return j.access_token;
}

/** Gửi thư MIME đã dựng, trả về id thư của Gmail */
export async function gmailSend(sender: string, mime: string): Promise<string> {
  const token = await accessToken(sender);
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(mime) }),
  });
  const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok || !j.id) throw new Error(`Gmail không gửi được: ${j.error?.message ?? res.status}`);
  return j.id;
}
